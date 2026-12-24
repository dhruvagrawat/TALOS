/* global L */
/**
 * TALOS Drive — the in-car app.
 *  - OpenStreetMap map with live vehicle position, planned route and perceived objects
 *  - destination search (Nominatim) or tap-to-route; routing happens on TALOS Core
 *  - engage / disengage, live camera thumbnails, sensor health
 *  - one-tap hazard reports that flow to the fleet server and improve future rides
 */
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const servedByCore = location.port === '8080' || location.port === '8443' || params.has('same-origin');
const defaultCore = params.get('core') ?? (servedByCore ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/viewer` : 'ws://localhost:8080/ws/viewer');

const map = L.map('map', { zoomControl: false, attributionControl: true }).setView([37.7749, -122.4194], 16);
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

const vehIcon = L.divIcon({ className: 'veh', html: '<svg viewBox="0 0 34 34"><path d="M17 3 L28 30 L17 24 L6 30 Z" fill="#2ee6d6" stroke="#fff" stroke-width="1.5"/></svg>', iconSize: [34, 34], iconAnchor: [17, 17] });
let vehicle = null;
let follow = true;
const routeLine = L.polyline([], { color: '#2ee6d6', weight: 6, opacity: 0.85 }).addTo(map);
const trackLayer = L.layerGroup().addTo(map);
const hazardLayer = L.layerGroup().addTo(map);
let destMarker = null;
map.on('dragstart', () => (follow = false));

let ws = null;
let last = null;
let httpBase = '';
let httpToken = ''; // TALOS_TOKEN, when Core asks for one: pass it as ws://host:8080/ws/viewer?token=…
const thumbs = new Map();

function connect(url) {
  localStorage.setItem('talos.app.core', url);
  try {
    const u = new URL(url);
    httpToken = u.searchParams.get('token') ?? '';
    httpBase = `${u.protocol === 'wss:' ? 'https:' : 'http:'}//${u.host}`;
  } catch {
    httpBase = '';
  }
  ws?.close();
  ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  setConn('connecting', 'warn');
  ws.onopen = () => {
    setConn('live', 'on');
    $('connect').classList.remove('open');
    loadHazards();
  };
  ws.onclose = () => {
    setConn('offline', 'off');
    $('engage').disabled = true;
    explainRefusal();
    setTimeout(() => ws?.url === url && connect(url), 3000);
  };
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') return onFrame(new Uint8Array(e.data));
    const m = JSON.parse(e.data);
    if (m.type === 'status') onStatus(m);
    else if (m.type === 'event') logEvent(m.event);
    else if (m.type === 'route' && m.geometry) drawRoute(m.geometry, true);
    else if (m.type === 'reply' && m.ok === false) logEvent({ t: Date.now(), type: 'warn', message: `${m.for}: ${m.reason}` });
  };
}

// A refused WebSocket looks like any other drop; ask Core why.
async function explainRefusal() {
  if (!httpBase) return;
  try {
    const h = await (await fetch(`${httpBase}/api/health`)).json();
    if (h.tokenRequired && !httpToken) setConn('token required', 'off');
  } catch {
    /* Core is not reachable at all: "offline" is right */
  }
}

function setConn(text, cls) {
  $('conn').textContent = text;
  $('conn').className = `pill ${cls}`;
}

function send(obj) {
  if (ws?.readyState === 1) ws.send(JSON.stringify(obj));
  else $('connect').classList.add('open');
}

// ------------------------------------------------------------------ status
const MODE = { IDLE: 'Waiting for route', CRUISE: 'Cruising', FOLLOW: 'Following traffic', YIELD: 'Yielding to pedestrian', STOP_SIGNAL: 'Stopping for signal', CAUTION: 'Approaching signal', AEB: 'Emergency braking', ARRIVING: 'Arriving', ARRIVED: 'Arrived' };
function onStatus(s) {
  last = s;
  const loc = s.localization;
  $('speed').textContent = loc?.speed !== undefined && loc.source ? Math.round(loc.speed * 3.6) : '—';
  $('state').textContent = s.safety.state;
  $('state').className = `pill ${s.safety.state}`;
  $('mode').textContent = s.plan ? MODE[s.plan.mode] ?? s.plan.mode : loc?.source ? 'Ready' : 'Waiting for position (GPS or simulator)';
  $('route').textContent = s.route ? `${(s.plan?.remaining ?? s.route.lengthM) > 1000 ? ((s.plan?.remaining ?? s.route.lengthM) / 1000).toFixed(2) + ' km' : Math.round(s.plan?.remaining ?? s.route.lengthM) + ' m'} to go · ${s.vehicle.adapter} vehicle` : `No route · ${s.vehicle.adapter} vehicle ${s.vehicle.connected ? 'connected' : 'offline'}`;
  const active = ['ENGAGED', 'DEGRADED', 'MRM'].includes(s.safety.state);
  const eng = $('engage');
  eng.disabled = !s.route && !active;
  eng.textContent = active ? 'Disengage (take over)' : s.safety.state === 'FAULT' ? 'Fault — take over' : 'Engage autopilot';
  eng.classList.toggle('active', active);
  $('loc').textContent = loc?.source ? `${loc.source}${loc.ageMs !== null ? ` · ${loc.ageMs} ms` : ''}` : '';

  if (loc?.latLon) {
    const ll = [loc.latLon.lat, loc.latLon.lon];
    if (!vehicle) {
      vehicle = L.marker(ll, { icon: vehIcon, zIndexOffset: 1000 }).addTo(map);
      map.setView(ll, 17);
    } else vehicle.setLatLng(ll);
    const svg = vehicle.getElement()?.querySelector('svg');
    if (svg && loc.heading !== null) svg.style.transform = `rotate(${loc.heading}deg)`;
    if (follow) map.panTo(ll, { animate: false });
  }
  if (s.route?.geometry && routeLine.getLatLngs().length !== s.route.geometry.length) drawRoute(s.route.geometry);
  if (!s.route && routeLine.getLatLngs().length) routeLine.setLatLngs([]);

  trackLayer.clearLayers();
  for (const t of s.tracks ?? []) {
    if (t.lat === undefined) continue;
    L.circleMarker([t.lat, t.lon], { radius: t.cls === 'person' ? 4 : 6, color: t.cls === 'person' ? '#ffcc33' : '#ff7a45', weight: 2, fillOpacity: 0.25 }).addTo(trackLayer);
  }
  renderSensors(s.sensors);
}

function drawRoute(geometry, fit = false) {
  routeLine.setLatLngs(geometry);
  if (fit && geometry.length) map.fitBounds(routeLine.getBounds(), { padding: [60, 60] });
}

function renderSensors(list) {
  const el = $('sensors');
  if (!list.length) return;
  const ids = list.map((s) => s.id).join();
  if (el.dataset.ids !== ids) {
    el.dataset.ids = ids;
    el.innerHTML = list
      .map((s) => `<div class="sensor" data-id="${escapeHtml(s.id)}"><div class="img">${s.kinds.includes('camera') ? 'waiting for video…' : escapeHtml(s.kinds.join(' · '))}</div><div class="meta"><b>${escapeHtml(s.name)}</b><span class="m"></span></div></div>`)
      .join('');
  }
  for (const s of list) {
    const card = el.querySelector(`[data-id="${CSS.escape(s.id)}"]`);
    if (!card) continue;
    card.querySelector('.m').textContent = `${s.position} · ${s.stats.fps} fps · ${s.stats.kbps} kbps${s.stats.ageMs !== null && s.stats.ageMs > 1000 ? ' · STALE' : ''}`;
    const url = thumbs.get(s.id);
    if (url) card.querySelector('.img').style.backgroundImage = `url(${url})`;
    if (url) card.querySelector('.img').textContent = '';
  }
}

function onFrame(bytes) {
  const hlen = (bytes[0] << 8) | bytes[1];
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(2, 2 + hlen)));
  const jpeg = bytes.subarray(2 + hlen + 24); // skip the TALOS binary frame header
  const url = URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' }));
  const old = thumbs.get(header.sensor);
  thumbs.set(header.sensor, url);
  if (old) setTimeout(() => URL.revokeObjectURL(old), 1000);
}

function logEvent(ev) {
  if (!ev) return;
  const li = document.createElement('li');
  li.innerHTML = `<time>${new Date(ev.t).toLocaleTimeString()}</time>${escapeHtml(ev.message)}`;
  $('events').prepend(li);
  while ($('events').children.length > 10) $('events').lastChild.remove();
}

// ------------------------------------------------------------------ destination
function setDestination(lat, lon, label) {
  if (destMarker) destMarker.remove();
  destMarker = L.marker([lat, lon]).addTo(map).bindPopup(escapeHtml(label ?? 'Destination')); // place names come from OpenStreetMap, which anyone can edit
  send({ type: 'destination', lat, lon });
  follow = true;
}
map.on('click', (e) => setDestination(e.latlng.lat, e.latlng.lng));

let searchTimer;
$('q').addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = $('q').value.trim();
  if (q.length < 3) return $('results').classList.remove('open');
  searchTimer = setTimeout(async () => {
    const c = map.getCenter();
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=6&q=${encodeURIComponent(q)}&viewbox=${c.lng - 0.3},${c.lat + 0.3},${c.lng + 0.3},${c.lat - 0.3}`;
    try {
      const res = await (await fetch(url, { headers: { 'accept-language': navigator.language } })).json();
      $('results').innerHTML = res.map((r) => `<li data-lat="${escapeHtml(r.lat)}" data-lon="${escapeHtml(r.lon)}">${escapeHtml(r.display_name)}</li>`).join('') || '<li>No results</li>';
      $('results').classList.add('open');
    } catch {
      /* offline */
    }
  }, 450);
});
$('results').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-lat]');
  if (!li) return;
  $('results').classList.remove('open');
  $('q').value = li.textContent;
  setDestination(Number(li.dataset.lat), Number(li.dataset.lon), li.textContent);
});
$('search').addEventListener('submit', (e) => e.preventDefault());

// ------------------------------------------------------------------ actions
$('engage').onclick = () => {
  const active = last && ['ENGAGED', 'DEGRADED', 'MRM'].includes(last.safety.state);
  send({ type: 'engage', on: !active });
};
for (const b of document.querySelectorAll('.hazards button')) {
  b.onclick = () => {
    const at = last?.localization?.latLon ?? (() => {
      const c = map.getCenter();
      return { lat: c.lat, lon: c.lng };
    })();
    send({ type: 'event', hazard: b.dataset.h, at });
    setTimeout(loadHazards, 1500);
  };
}

const HZ_ICON = { pothole: '🕳️', construction: '🚧', accident: '💥', debris: '🪨', flooding: '🌊', 'hard-brake': '🛑', disengagement: '✋', other: '⚠️' };
async function loadHazards() {
  if (!httpBase) return;
  try {
    const { hazards } = await (await fetch(`${httpBase}/api/hazards`, { headers: httpToken ? { authorization: `Bearer ${httpToken}` } : {} })).json();
    hazardLayer.clearLayers();
    for (const h of hazards) {
      L.marker([h.lat, h.lon], { icon: L.divIcon({ className: 'hz', html: HZ_ICON[h.type] ?? '⚠️', iconSize: [24, 24] }) })
        .bindPopup(`<b>${escapeHtml(h.type)}</b><br>${Number(h.count)} report(s) from ${Number(h.vehicles)} vehicle(s)<br>confidence ${Math.round(Number(h.confidence) * 100)}%`)
        .addTo(hazardLayer);
    }
  } catch {
    /* fleet offline */
  }
}
setInterval(loadHazards, 30000);

$('connect').querySelector('form').addEventListener('submit', (e) => {
  e.preventDefault();
  connect($('core').value.trim());
});
$('core').value = localStorage.getItem('talos.app.core') ?? defaultCore;
if (servedByCore || params.has('core')) connect($('core').value);
else $('connect').classList.add('open');

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}
