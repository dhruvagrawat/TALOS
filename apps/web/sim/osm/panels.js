/**
 * Left/right telemetry rails, minimap and drive-log sheet for the real-map
 * simulator. Pure DOM + 2D canvas; updated ~15 times a second.
 */
const MODE_TEXT = {
  IDLE: 'Idle',
  CRUISE: 'Cruise',
  FOLLOW: 'Follow',
  YIELD: 'Yield',
  STOP_SIGNAL: 'Stop · signal',
  CAUTION: 'Caution',
  AEB: 'AEB',
  ARRIVING: 'Arriving',
  ARRIVED: 'Arrived',
};
const STATE_TEXT = {
  DISENGAGED: ['MANUAL', ''],
  ENGAGED: ['TALOS DRIVING', 'engaged'],
  DEGRADED: ['DEGRADED', 'warn'],
  MRM: ['SAFE STOP', 'danger'],
  FAULT: ['FAULT · TAKE OVER', 'danger'],
};
const CLS_COLOR = { car: '#2ee6d6', truck: '#4aa3ff', bus: '#4aa3ff', motorcycle: '#c58bff', person: '#ffcc33', bicycle: '#ffcc33', traffic_light: '#ffffff' };
const LIGHT_COLOR = { red: '#ff4d3d', yellow: '#ffb020', amber: '#ffb020', green: '#2bd97c', unknown: '#999' };
const MAN_ARROW = { left: '↰', 'slight-left': '↖', right: '↱', 'slight-right': '↗', straight: '↑', uturn: '↶' };
const CLASS_LABEL = { motorway: 'Expressway', trunk: 'Arterial', primary: 'Primary', secondary: 'Secondary', tertiary: 'Tertiary', residential: 'Residential', unclassified: 'Local', service: 'Service', living_street: 'Living street', motorway_link: 'Expressway ramp', trunk_link: 'Ramp', primary_link: 'Slip road', secondary_link: 'Slip road', tertiary_link: 'Slip road', road: 'Road' };

/** well-known places (WGS84); only those inside the loaded region are offered */
export const POIS = [
  ['Connaught Place', 28.6315, 77.2167],
  ['India Gate', 28.6129, 77.2295],
  ['Rashtrapati Bhavan', 28.6143, 77.1994],
  ['Red Fort', 28.6562, 77.241],
  ['Chandni Chowk', 28.6506, 77.2303],
  ['New Delhi Railway Station', 28.643, 77.2194],
  ['ITO', 28.628, 77.241],
  ["Humayun's Tomb", 28.5933, 77.2507],
  ['Lodhi Garden', 28.5931, 77.2197],
  ['Khan Market', 28.6003, 77.2270],
  ['AIIMS', 28.5672, 77.21],
  ['Hauz Khas Village', 28.5535, 77.194],
  ['Saket', 28.5286, 77.2193],
  ['Qutub Minar', 28.5245, 77.1855],
  ['Lotus Temple', 28.5535, 77.2588],
  ['Nehru Place', 28.5494, 77.2519],
  ['Akshardham', 28.6127, 77.2773],
  ['Karol Bagh', 28.6519, 77.1909],
  ['Dhaula Kuan', 28.5918, 77.1615],
  ['Kashmere Gate ISBT', 28.6675, 77.2282],
  ['IGI Airport T3', 28.5562, 77.0889],
  ['Rajouri Garden', 28.6492, 77.1226],
  ['Dwarka Sector 21', 28.5523, 77.0583],
  ['Noida Sector 18', 28.5708, 77.3261],
  ['Cyber City, Gurugram', 28.495, 77.0895],
];

export class Panels {
  constructor({ world }) {
    this.world = world;
    this.$ = (id) => document.getElementById(id);
    this.events = [];
    this.map = this.$('map');
    this.mapCtx = this.map.getContext('2d');
    this.gg = this.$('gg');
    this.ggCtx = this.gg.getContext('2d');
    this.ggTrail = [];
    this.zoom = 0.9; // px per metre (CSS px)
    this.headingUp = true;
    this.onMapClick = null;
    this.onContribute = null;
    this.feeds = [...document.querySelectorAll('.feed')].map((el) => ({ el, id: el.dataset.cam, overlay: el.querySelector('canvas') }));
    this.$('map-zoom-in').onclick = () => (this.zoom = Math.min(8, this.zoom * 1.5));
    this.$('map-zoom-out').onclick = () => (this.zoom = Math.max(0.08, this.zoom / 1.5));
    this.$('map-orient').onclick = () => {
      this.headingUp = !this.headingUp;
      this.$('map-orient').textContent = this.headingUp ? '⇧' : 'N';
    };
    this.$('map-big').onclick = () => document.body.classList.toggle('bigmap');
    this.map.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom = Math.max(0.08, Math.min(8, this.zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2)));
    }, { passive: false });
    this.map.addEventListener('click', (e) => {
      if (!this._xf || !this.onMapClick) return;
      const r = this.map.getBoundingClientRect();
      this.onMapClick(this._xf.toWorld(e.clientX - r.left, e.clientY - r.top));
    });
    this.#indexBase();
  }

  feedRects() {
    return this.feeds.map((f) => ({ id: f.id, rect: f.el.getBoundingClientRect(), visible: f.el.offsetParent !== null }));
  }

  log(type, message, t) {
    this.events.unshift({ type, message, t });
    this.events.length = Math.min(this.events.length, 6);
    this.$('events').innerHTML = this.events.map((e) => `<li class="${e.type}"><time>${fmtT(e.t)}</time><span>${esc(e.message)}</span></li>`).join('');
  }

  fillPois(select, onPick) {
    const bb = this.world.meta.bbox.latlon; // s, w, n, e
    const list = POIS.filter(([, la, lo]) => la >= bb[0] && la <= bb[2] && lo >= bb[1] && lo <= bb[3]);
    for (const [name] of list) {
      const o = document.createElement('option');
      o.value = name;
      o.textContent = name;
      select.appendChild(o);
    }
    select.onchange = () => {
      const p = list.find(([n]) => n === select.value);
      if (p) onPick({ name: p[0], lat: p[1], lon: p[2] });
      select.value = '';
      select.blur();
    };
  }

  // ---------------------------------------------------------------- rails
  update(c) {
    const $ = this.$;
    const tm = c.tele;
    const kmh = Math.round(Math.abs(c.ego.v) * 3.6);
    $('spd').textContent = kmh;
    const lim = c.road?.limitKmh;
    $('limit').textContent = lim ?? '—';
    $('limit').parentElement.classList.toggle('over', lim != null && kmh > lim + 5);
    const rpmFrac = Math.min(1, tm.rpm / c.dyn.p.redline);
    $('rpm-bar').setAttribute('width', String(Math.round(rpmFrac * 200)));
    $('rpm').textContent = Math.round(tm.rpm / 10) * 10;
    $('gear').textContent = tm.gear === 'R' ? 'R' : tm.gear;
    const sel = tm.gear === 'R' ? 'R' : kmh < 1 && tm.brake > 0.3 && !c.active ? 'P' : 'D';
    for (const s of document.querySelectorAll('.prnd span')) s.classList.toggle('on', s.dataset.g === sel);
    $('t-abs').classList.toggle('on', tm.abs);
    $('t-tcs').classList.toggle('on', tm.tcs);
    $('t-hl').classList.toggle('on', c.headlights);
    $('thr').style.height = `${Math.round(tm.throttle * 100)}%`;
    $('brk').style.height = `${Math.round(tm.brake * 100)}%`;
    $('wheel').style.transform = `rotate(${tm.wheelDeg.toFixed(1)}deg)`;
    $('wheel-deg').textContent = Math.round(tm.wheelDeg);
    this.#drawGG(tm);
    $('v-ax').textContent = `${fmtSigned(tm.axG, 2)} g`;
    $('v-ay').textContent = `${fmtSigned(tm.ayG, 2)} g`;
    $('v-yaw').textContent = `${fmtSigned(tm.yawRateDps, 1)} °/s`;
    $('v-slip').textContent = `${tm.slipDeg.toFixed(1)}°`;
    $('v-pw').textContent = `${tm.powerKw.toFixed(0)} kW`;
    $('v-fuel').textContent = tm.instantLper100 != null ? `${Math.min(99, tm.instantLper100).toFixed(1)} L/100` : `${tm.fuelRate.toFixed(1)} L/h`;
    $('v-grade').textContent = `${fmtSigned(tm.gradePct, 1)} %`;
    $('v-level').textContent = c.ego.z > 2 ? `flyover +${c.ego.z.toFixed(1)} m` : c.ego.z < -1 ? `underpass ${c.ego.z.toFixed(1)} m` : 'ground';
    $('v-odo').textContent = `${tm.odometerKm.toFixed(2)} km`;
    const hdg = ((Math.atan2(Math.cos(c.ego.yaw), -Math.sin(c.ego.yaw)) * 180) / Math.PI + 360) % 360;
    $('v-hdg').textContent = `${Math.round(hdg)}° ${compass(hdg)}`;
    $('v-pos').textContent = `${c.latlon.lat.toFixed(5)}, ${c.latlon.lon.toFixed(5)}`;
    $('v-grip').textContent = `${Math.round(tm.gripFront * 100)}% / ${Math.round(tm.gripRear * 100)}%`;

    // road
    $('road-name').textContent = c.road?.name ?? (c.road ? CLASS_LABEL[c.road.cls] ?? 'Unnamed road' : 'Off road');
    $('road-meta').textContent = c.road ? `${CLASS_LABEL[c.road.cls] ?? c.road.cls} · ${c.road.lanes} lane${c.road.lanes === 1 ? '' : 's'}${c.road.oneway ? ' · one-way' : ''}${c.road.bridge ? ' · flyover' : c.road.tunnel ? ' · underpass' : ''} · ${lim ?? '—'} km/h` : '—';

    // autonomy
    const [label, cls] = STATE_TEXT[c.safety.state] ?? ['—', ''];
    const pill = $('ap-pill');
    pill.textContent = label;
    pill.className = `pill ${cls}`;
    $('ap-reason').textContent = c.safety.state === 'DISENGAGED' ? (c.route ? 'Press E to engage' : 'Pick a destination') : c.safety.reason ?? '';
    $('btn-engage').firstChild.textContent = c.active ? 'Disengage ' : 'Engage ';
    const plan = c.plan;
    $('ap-mode').textContent = plan ? MODE_TEXT[plan.mode] ?? plan.mode : '—';
    $('ap-mode').style.color = plan?.mode === 'AEB' ? '#ff4d3d' : '';
    $('ap-target').textContent = plan?.targetSpeed != null && c.active ? `${Math.round(plan.targetSpeed * 3.6)} km/h` : '—';
    const lead = plan?.lead;
    $('ap-lead').textContent = lead ? `${lead.gap.toFixed(0)} m${lead.ttc && lead.ttc < 20 ? ` · ${lead.ttc.toFixed(1)}s` : ''}` : 'clear';
    const sig = c.progress?.signal;
    const lamp = $('sig-lamp');
    lamp.className = `lamp ${sig && sig.dist < 400 ? sig.state : ''}`;
    $('sig-txt').textContent = sig && sig.dist < 400 ? `${Math.max(0, sig.dist).toFixed(0)} m · ${sig.state} ${Number.isFinite(sig.change) ? Math.ceil(sig.change) + 's' : ''}` : 'none ahead';
    const man = c.progress?.maneuver;
    $('man-arrow').textContent = man ? MAN_ARROW[man.type] ?? '↑' : '↑';
    $('man-dist').textContent = man ? `in ${fmtDist(man.dist)}` : c.route ? 'continue' : '—';
    $('man-name').textContent = man ? man.name ?? man.type.replace('-', ' ') : c.route ? 'to destination' : '—';
    if (c.route && c.progress) {
      $('route-txt').textContent = `${c.route.label ? c.route.label + ' · ' : ''}${fmtDist(c.progress.remaining)} · ~${Math.max(1, Math.round(c.progress.etaMin))} min`;
      $('route-bar').style.width = `${Math.min(100, c.progress.frac * 100).toFixed(1)}%`;
    }
    // perception
    $('det-count').textContent = `${c.detCount} detections · ${c.tracks.length} tracks`;
    const counts = {};
    for (const list of Object.values(c.detections ?? {})) for (const d of list) counts[d.cls] = (counts[d.cls] ?? 0) + 1;
    $('classes').innerHTML = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span><b>${n}</b> ${k.replace('_', ' ')}</span>`).join('') || '<span>nothing in view</span>';
    const rows = [...c.tracks]
      .map((t) => {
        const range = Math.hypot(t.x - c.ego.x, t.y - c.ego.y);
        const relV = (t.vx ?? 0) * Math.cos(c.ego.yaw) + (t.vy ?? 0) * Math.sin(c.ego.yaw) - c.ego.v;
        const ttc = relV < -0.3 ? range / -relV : Infinity;
        return { t, range, relV, ttc };
      })
      .sort((a, b) => a.range - b.range)
      .slice(0, 7);
    this.$('tracks').tBodies[0].innerHTML = rows.map(({ t, range, relV, ttc }) => `<tr class="${ttc < 2.5 ? 'danger' : ttc < 5 ? 'warn' : ''}"><td>${esc(t.cls ?? '?')} ${String(t.id ?? '').slice(-3)}</td><td>${range.toFixed(1)} m</td><td>${fmtSigned(relV * 3.6, 0)}</td><td>${Number.isFinite(ttc) ? ttc.toFixed(1) + ' s' : '—'}</td></tr>`).join('');
    $('b-tick').textContent = `${c.tickMs.toFixed(2)} ms · 20 Hz · ${c.fps} fps${c.timeScale !== 1 ? ` · ×${c.timeScale}` : ''}`;
    const total = Math.max(1, c.stats.distance);
    $('b-session').textContent = `${fmtDist(c.stats.distance)} · ${Math.round((c.stats.engaged / total) * 100)}% auto · ${c.stats.disengagements} TO · ${c.stats.collisions} hit`;
    const rec = $('btn-rec').querySelector('span');
    rec.textContent = c.recording ? `${(c.recBytes / 1e6).toFixed(1)} MB` : 'REC';
  }

  #drawGG(tm) {
    const cv = this.gg;
    const ctx = this.ggCtx;
    const W = cv.width;
    const R = W / 2 - 10;
    const cx = W / 2;
    const cy = W / 2;
    ctx.clearRect(0, 0, W, W);
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 2;
    for (const f of [0.33, 0.66, 1]) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * f, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - R, cy);
    ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R);
    ctx.lineTo(cx, cy + R);
    ctx.stroke();
    const G = 1.1; // full scale
    const px = cx + (tm.ayG / G) * R;
    const py = cy - (tm.axG / G) * R;
    this.ggTrail.push([px, py]);
    if (this.ggTrail.length > 60) this.ggTrail.shift();
    ctx.strokeStyle = 'rgba(46,230,214,0.35)';
    ctx.beginPath();
    this.ggTrail.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    const mag = Math.hypot(tm.axG, tm.ayG);
    ctx.fillStyle = mag > 0.8 ? '#ff4d3d' : mag > 0.45 ? '#ffb020' : '#2ee6d6';
    ctx.beginPath();
    ctx.arc(px, py, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = '600 18px ui-monospace, monospace';
    ctx.fillText(`${mag.toFixed(2)} g`, 8, W - 10);
  }

  drawFeeds(rig) {
    for (const f of this.feeds) {
      const cam = rig.cams.find((c) => c.id === f.id);
      const cv = f.overlay;
      const r = f.el.getBoundingClientRect();
      if (!r.width) continue;
      const dpr = Math.min(2, devicePixelRatio || 1);
      if (cv.width !== Math.round(r.width * dpr)) {
        cv.width = Math.round(r.width * dpr);
        cv.height = Math.round(r.height * dpr);
      }
      const ctx = cv.getContext('2d');
      ctx.clearRect(0, 0, cv.width, cv.height);
      const sx = cv.width / cam.width;
      const sy = cv.height / cam.height;
      ctx.lineWidth = 1.4 * dpr;
      ctx.font = `${9 * dpr}px ui-monospace, monospace`;
      for (const d of cam.detections) {
        const [x, y, w, h] = d.bbox;
        const col = d.cls === 'traffic_light' ? LIGHT_COLOR[d.state] ?? '#fff' : CLS_COLOR[d.cls] ?? '#fff';
        ctx.strokeStyle = col;
        ctx.strokeRect(x * sx, y * sy, w * sx, h * sy);
        if (f.id === 'front' && w * sx > 18) {
          const loc = cam.model.locate?.(d);
          const label = d.cls === 'traffic_light' ? d.state : `${d.cls} ${loc ? loc.range.toFixed(0) + 'm' : ''}`;
          const tw = ctx.measureText(label).width + 6 * dpr;
          ctx.fillStyle = 'rgba(5,10,14,0.72)';
          ctx.fillRect(x * sx, y * sy - 12 * dpr, tw, 12 * dpr);
          ctx.fillStyle = col;
          ctx.fillText(label, x * sx + 3 * dpr, y * sy - 3 * dpr);
        }
      }
      f.el.querySelector('.count').textContent = cam.detections.length;
    }
  }

  // ---------------------------------------------------------------- minimap
  #indexBase() {
    // bucket base roads/rails into 1 km cells for culling
    const C = 1000;
    this.cellSize = C;
    this.baseCells = new Map();
    const put = (item, pts) => {
      const seen = new Set();
      for (const p of pts) {
        const k = `${Math.floor(p.x / C)},${Math.floor(p.y / C)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        (this.baseCells.get(k) ?? this.baseCells.set(k, []).get(k)).push(item);
      }
    };
    for (const r of this.world.baseRoads ?? []) put({ type: 'road', ...r }, r.pts);
    for (const r of this.world.baseRails ?? []) put({ type: 'rail', ...r }, r.pts);
  }

  drawMap(c) {
    const cv = this.map;
    const r = cv.getBoundingClientRect();
    if (!r.width) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (cv.width !== Math.round(r.width * dpr) || cv.height !== Math.round(r.height * dpr)) {
      cv.width = Math.round(r.width * dpr);
      cv.height = Math.round(r.height * dpr);
    }
    const ctx = this.mapCtx;
    const W = r.width;
    const H = r.height;
    const z = this.zoom;
    const rot = this.headingUp ? -c.ego.yaw - Math.PI / 2 : 0;
    const ox = c.ego.x;
    const oy = c.ego.y;
    const cx = W / 2;
    const cy = this.headingUp ? H * 0.62 : H / 2;
    const cr = Math.cos(rot);
    const sr = Math.sin(rot);
    const toScreen = (x, y) => {
      const dx = (x - ox) * z;
      const dy = (y - oy) * z;
      return [cx + dx * cr - dy * sr, cy + dx * sr + dy * cr];
    };
    this._xf = {
      toWorld: (px, py) => {
        const dx = px - cx;
        const dy = py - cy;
        return { x: ox + (dx * cr + dy * sr) / z, y: oy + (-dx * sr + dy * cr) / z };
      },
    };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0b1014';
    ctx.fillRect(0, 0, W, H);
    const reach = Math.hypot(W, H) / z;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // detailed roads from loaded tiles (when zoomed in), base roads otherwise
    if (z > 0.5) {
      for (const t of this.world.tiles.values()) {
        if (t.state !== 'ready') continue;
        const T = this.world.T;
        if (Math.abs((t.i + 0.5) * T - ox) > reach / 2 + T || Math.abs((t.j + 0.5) * T - oy) > reach / 2 + T) continue;
        for (const s of t.built.roadSegs) {
          const [ax, ay] = toScreen(s.ax, s.ay);
          const [bx, by] = toScreen(s.bx, s.by);
          if ((ax < -20 && bx < -20) || (ax > W + 20 && bx > W + 20) || (ay < -20 && by < -20) || (ay > H + 20 && by > H + 20)) continue;
          ctx.strokeStyle = s.b === 1 ? '#5a6a78' : s.c <= 2 || (s.c >= 9 && s.c <= 11) ? '#3d4a55' : '#26313a';
          ctx.lineWidth = Math.max(1, s.hw * 2 * z * 0.85);
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
      }
    }
    const C = this.cellSize;
    const items = new Set();
    for (let i = Math.floor((ox - reach / 2) / C); i <= Math.floor((ox + reach / 2) / C); i++)
      for (let j = Math.floor((oy - reach / 2) / C); j <= Math.floor((oy + reach / 2) / C); j++) for (const it of this.baseCells.get(`${i},${j}`) ?? []) items.add(it);
    for (const it of items) {
      if (it.type === 'road' && z > 0.5) continue;
      ctx.beginPath();
      it.pts.forEach((p, k) => {
        const [x, y] = toScreen(p.x, p.y);
        if (k) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      if (it.type === 'road') {
        ctx.strokeStyle = it.rank <= 1 ? '#566573' : '#36424c';
        ctx.lineWidth = it.rank <= 1 ? 2.2 : 1.3;
      } else {
        const line = it.ln >= 0 ? this.world.meta.lines[it.ln] : null;
        ctx.strokeStyle = it.k === 2 ? 'rgba(170,170,170,0.45)' : line?.colour ?? '#b05cff';
        ctx.globalAlpha = it.b === 2 ? 0.45 : 0.9;
        ctx.setLineDash(it.b === 2 ? [4, 4] : []);
        ctx.lineWidth = 2;
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
    }
    // stations
    for (const s of this.world.baseStations ?? []) {
      if (Math.abs(s.x - ox) > reach / 2 || Math.abs(s.y - oy) > reach / 2) continue;
      const [x, y] = toScreen(s.x, s.y);
      ctx.fillStyle = s.metro ? '#fff' : '#bbb';
      ctx.strokeStyle = '#0b1014';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (z > 0.6 && s.name) {
        ctx.fillStyle = 'rgba(230,236,240,0.75)';
        ctx.font = '10px Inter, system-ui, sans-serif';
        ctx.fillText(s.name, x + 6, y + 3);
      }
    }
    // signals near the ego
    for (const h of this.world.headsNear(ox, oy, Math.min(400, reach / 2))) {
      const [x, y] = toScreen(h.x, h.y);
      ctx.fillStyle = LIGHT_COLOR[h.state] ?? '#555';
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    // route
    if (c.route) {
      ctx.strokeStyle = 'rgba(46,230,214,0.9)';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      const p = c.route.path;
      const step = Math.max(2, 3 / z);
      for (let s = c.progress?.s ?? 0, k = 0; s <= p.length; s += step, k++) {
        const q = p.pointAt(s);
        const [x, y] = toScreen(q.x, q.y);
        if (k) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    if (c.destination) {
      const [x, y] = toScreen(c.destination.x, c.destination.y);
      ctx.fillStyle = '#ff4d3d';
      ctx.beginPath();
      ctx.arc(x, y - 9, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - 4, y - 6);
      ctx.lineTo(x, y);
      ctx.lineTo(x + 4, y - 6);
      ctx.fill();
    }
    // traffic, pedestrians, tracks
    for (const v of c.npcs) {
      const [x, y] = toScreen(v.x, v.y);
      ctx.fillStyle = Math.abs((v.z ?? 0) - c.ego.z) > 3 ? 'rgba(150,160,170,0.35)' : '#9fb0bd';
      ctx.fillRect(x - 2, y - 2, 4, 4);
    }
    ctx.fillStyle = '#ffcc33';
    for (const p of c.peds) {
      const [x, y] = toScreen(p.x, p.y);
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    ctx.strokeStyle = '#2ee6d6';
    ctx.lineWidth = 1.2;
    for (const t of c.tracks) {
      const [x, y] = toScreen(t.x, t.y);
      ctx.strokeRect(x - 4, y - 4, 8, 8);
    }
    // ego arrow
    const [ex, ey] = toScreen(c.ego.x, c.ego.y);
    const ang = c.ego.yaw + rot;
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(ang);
    ctx.fillStyle = c.active ? '#2ee6d6' : '#ffffff';
    ctx.shadowColor = 'rgba(46,230,214,0.8)';
    ctx.shadowBlur = c.active ? 10 : 0;
    ctx.beginPath();
    ctx.moveTo(9, 0);
    ctx.lineTo(-6, 6);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-6, -6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    // north indicator + scale bar
    ctx.save();
    ctx.translate(18, 18);
    ctx.rotate(rot);
    ctx.fillStyle = '#ff6a3d';
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(4, 3);
    ctx.lineTo(-4, 3);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = 'rgba(230,236,240,0.7)';
    ctx.font = '9px ui-monospace, monospace';
    ctx.fillText('N', 15, 36);
    const meters = niceScale(70 / z);
    ctx.strokeStyle = 'rgba(230,236,240,0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(W - 14 - meters * z, H - 12);
    ctx.lineTo(W - 14, H - 12);
    ctx.stroke();
    ctx.fillText(fmtDist(meters), W - 14 - meters * z, H - 16);
  }

  // ---------------------------------------------------------------- drive log sheet
  showLog(log, { url, name, bytes, blob }) {
    const m = log.metrics;
    const st = log.manifest.stats;
    const $ = this.$;
    $('m-title').textContent = 'Drive log recorded';
    const row = (k, v) => `<div><span>${k}</span><span>${v}</span></div>`;
    $('m-body').innerHTML = `
      <div class="score"><div class="grade">${m.grade}</div><div><b>Quality score ${m.score}/100</b><br><small>${m.accepted ? 'Meets the bar for the open dataset' : 'Below the dataset bar: ' + esc((m.issues ?? []).filter((i) => i.level === 'error').map((i) => i.message).join('; ') || 'score under 40')}</small></div></div>
      <div class="metrics">
        ${row('Duration', `${Math.round(st.durationS)} s`)}
        ${row('Distance', fmtDist(st.distanceM))}
        ${row('Records', st.records.toLocaleString())}
        ${row('Frames', st.frames)}
        ${row('GPS rate', `${m.gps?.rateHz ?? 0} Hz`)}
        ${row('IMU rate', `${m.imu?.rateHz ?? 0} Hz`)}
        ${row('Hard brakes', m.driving?.events?.hardBrake ?? 0)}
        ${row('Camera calibration', m.cameras?.[0]?.calibration ?? '—')}
        ${row('Archive', `${(bytes / 1e6).toFixed(2)} MB`)}
        ${row('Format', 'TDL v1 (.talos.zip)')}
      </div>
      <p class="muted" style="margin-top:12px">The archive holds a manifest, NDJSON telemetry (GPS 10 Hz, IMU 50 Hz, vehicle state, autopilot commands, ground-truth objects) and front-camera JPEGs. Inspect it with <code>npx talos-log report ${esc(name)}</code>.</p>
      <div class="mbtns" style="justify-content:flex-start">
        <a class="btn primary" href="${url}" download="${esc(name)}">Download</a>
        <button class="btn" id="m-contrib">Contribute to the fleet server</button>
        <span id="m-status" class="muted" style="align-self:center"></span>
      </div>`;
    $('modal').hidden = false;
    $('m-contrib').onclick = async () => {
      const s = $('m-status');
      s.textContent = 'Uploading…';
      try {
        const res = await this.onContribute(blob);
        s.textContent = `Received: ${res.status ?? 'ok'}${res.id ? ` (${res.id.slice(0, 8)})` : ''}`;
      } catch (err) {
        s.textContent = `Upload failed: ${err.message}. Start the fleet server with "npm run start:fleet" or set ?fleet=URL.`;
      }
    };
  }
}

function niceScale(m) {
  const p = 10 ** Math.floor(Math.log10(m));
  for (const f of [1, 2, 5, 10]) if (f * p >= m) return f * p;
  return 10 * p;
}
function fmtDist(m) {
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`;
}
function fmtT(t) {
  const s = Math.floor(t);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
function fmtSigned(v, d) {
  const s = v.toFixed(d);
  return v > 0 && Number(s) !== 0 ? `+${s}` : s;
}
function compass(h) {
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(h / 45) % 8];
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
