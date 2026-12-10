import { CITY } from './city.js';

const MODE_TEXT = {
  IDLE: 'Waiting for route',
  CRUISE: 'Cruising',
  FOLLOW: 'Following vehicle',
  YIELD: 'Yielding to pedestrian',
  STOP_SIGNAL: 'Stopping for signal',
  CAUTION: 'Approaching signal (unverified)',
  AEB: 'EMERGENCY BRAKE',
  ARRIVING: 'Arriving',
  ARRIVED: 'Arrived',
};
const STATE_TEXT = {
  DISENGAGED: ['MANUAL', 'manual'],
  ENGAGED: ['TALOS DRIVING', 'engaged'],
  DEGRADED: ['DEGRADED', 'warn'],
  MRM: ['SAFE STOP', 'danger'],
  FAULT: ['FAULT — TAKE OVER', 'danger'],
};
const CLS_COLOR = { car: '#2ee6d6', truck: '#4aa3ff', bus: '#4aa3ff', person: '#ffcc33', bicycle: '#ffcc33', traffic_light: '#ffffff' };
const LIGHT_COLOR = { red: '#ff3b30', yellow: '#ffb21a', green: '#34e07a', unknown: '#aaa' };

export class Hud {
  constructor() {
    this.$ = (id) => document.getElementById(id);
    this.map = this.$('minimap');
    this.mapCtx = this.map.getContext('2d');
    this.events = [];
    this.tiles = [...document.querySelectorAll('.feed')].map((el) => ({
      el,
      id: el.dataset.cam,
      overlay: el.querySelector('canvas'),
    }));
    this.mapBig = false;
  }

  /** CSS-pixel rects of the camera tiles, for the WebGL HUD pass. */
  tileRects() {
    return this.tiles.map((t) => ({ id: t.id, rect: t.el.getBoundingClientRect(), visible: t.el.offsetParent !== null }));
  }

  log(type, message, t) {
    this.events.unshift({ type, message, t });
    this.events.length = Math.min(this.events.length, 7);
    const ul = this.$('events');
    ul.innerHTML = this.events.map((e) => `<li class="ev-${e.type}"><time>${fmtTime(e.t)}</time>${escapeHtml(e.message)}</li>`).join('');
  }

  update(s) {
    const kmh = Math.round(s.ego.v * 3.6);
    this.$('speed').textContent = kmh;
    const [label, cls] = STATE_TEXT[s.safety.state] ?? ['—', 'manual'];
    const pill = this.$('state');
    pill.textContent = label;
    pill.className = `pill ${cls}`;
    this.$('reason').textContent = s.safety.state === 'DISENGAGED' ? (s.route ? 'Press E to engage autopilot' : 'Click the map or press R to set a destination') : s.safety.reason;
    const plan = s.plan;
    this.$('mode').textContent = plan ? MODE_TEXT[plan.mode] ?? plan.mode : '—';
    this.$('mode').className = plan?.mode === 'AEB' ? 'mode aeb' : 'mode';
    this.$('target').textContent = plan?.targetSpeed !== undefined ? `${Math.round(plan.targetSpeed * 3.6)} km/h` : '—';
    this.$('remaining').textContent = plan?.remaining !== undefined ? fmtDist(plan.remaining) : '—';
    const lead = plan?.lead;
    this.$('lead').textContent = lead ? `${lead.cls ?? lead.kind} · ${lead.gap.toFixed(1)} m${lead.ttc ? ` · TTC ${lead.ttc.toFixed(1)} s` : ''}` : 'clear';
    const sig = plan?.signal;
    const sigEl = this.$('signal');
    sigEl.innerHTML = sig ? `<i style="background:${LIGHT_COLOR[sig.state]}"></i>${sig.state} · ${Math.max(0, sig.distance).toFixed(0)} m` : 'none ahead';
    this.$('wheel').style.transform = `rotate(${(s.ego.steer * 180) / Math.PI * 6}deg)`;
    const a = Math.max(-8, Math.min(3, s.ego.accel));
    const bar = this.$('accel');
    bar.style.width = `${(Math.abs(a) / (a < 0 ? 8 : 3)) * 50}%`;
    bar.style.left = a < 0 ? `${50 - (Math.abs(a) / 8) * 50}%` : '50%';
    bar.className = a < 0 ? 'brake' : 'throttle';
    this.$('brain').textContent = s.brain;
    this.$('fps').textContent = `${s.fps} fps · sim ×${s.timeScale}`;
    this.$('tracks').textContent = `${s.tracks.length} tracked · ${s.detCount} detections`;
    this.$('stats').innerHTML = `<b>${fmtDist(s.stats.distance)}</b> driven · <b>${s.stats.engagedPct}%</b> autonomous · <b>${s.stats.disengagements}</b> takeovers · <b>${s.stats.collisions}</b> collisions`;
  }

  drawFeeds(rig) {
    for (const t of this.tiles) {
      const cam = rig.cams.find((c) => c.id === t.id);
      const cv = t.overlay;
      const r = t.el.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (cv.width !== Math.round(r.width * dpr)) {
        cv.width = Math.round(r.width * dpr);
        cv.height = Math.round(r.height * dpr);
      }
      const ctx = cv.getContext('2d');
      ctx.clearRect(0, 0, cv.width, cv.height);
      const sx = cv.width / cam.width;
      const sy = cv.height / cam.height;
      ctx.lineWidth = 1.5 * dpr;
      ctx.font = `${10 * dpr}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      for (const d of cam.detections) {
        const [x, y, w, h] = d.bbox;
        const col = d.cls === 'traffic_light' ? LIGHT_COLOR[d.state] : CLS_COLOR[d.cls] ?? '#fff';
        ctx.strokeStyle = col;
        ctx.strokeRect(x * sx, y * sy, w * sx, h * sy);
        const loc = cam.model.locate(d);
        const label = d.cls === 'traffic_light' ? d.state : `${d.cls} ${loc ? loc.range.toFixed(0) + 'm' : ''}`;
        const tw = ctx.measureText(label).width + 6 * dpr;
        ctx.fillStyle = 'rgba(5,10,14,0.7)';
        ctx.fillRect(x * sx, y * sy - 13 * dpr, tw, 13 * dpr);
        ctx.fillStyle = col;
        ctx.fillText(label, x * sx + 3 * dpr, y * sy - 3 * dpr);
      }
      t.el.querySelector('.count').textContent = `${cam.detections.length}`;
    }
  }

  /** world (x, y) <-> minimap pixels */
  mapTransform() {
    const cv = this.map;
    const pad = 14;
    const ext = CITY.coord(CITY.N - 1) - CITY.coord(0) + 2 * CITY.EDGE;
    const scale = (Math.min(cv.width, cv.height) - 2 * pad) / ext;
    const ox = cv.width / 2;
    const oy = cv.height / 2;
    return {
      scale,
      toMap: (x, y) => [ox + x * scale, oy + y * scale],
      toWorld: (px, py) => ({ x: (px - ox) / scale, y: (py - oy) / scale }),
    };
  }

  drawMap({ city, ego, route, npcs, peds, tracks, destination, signals, t }) {
    const cv = this.map;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = cv.getBoundingClientRect();
    if (cv.width !== Math.round(r.width * dpr)) {
      cv.width = Math.round(r.width * dpr);
      cv.height = Math.round(r.height * dpr);
    }
    const ctx = this.mapCtx;
    const { scale, toMap } = this.mapTransform();
    // hidden or collapsed (e.g. HUD toggled off): nothing to draw
    if (!(scale > 0)) return;
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = 'rgba(8,14,20,0.82)';
    ctx.fillRect(0, 0, cv.width, cv.height);
    // roads
    ctx.strokeStyle = '#2b3946';
    ctx.lineWidth = CITY.ROAD_HALF * 2 * scale;
    ctx.lineCap = 'square';
    for (let i = 0; i < CITY.N; i++) {
      const c = CITY.coord(i);
      const a = CITY.coord(0);
      const b = CITY.coord(CITY.N - 1);
      ctx.beginPath();
      ctx.moveTo(...toMap(c, a));
      ctx.lineTo(...toMap(c, b));
      ctx.moveTo(...toMap(a, c));
      ctx.lineTo(...toMap(b, c));
      ctx.stroke();
    }
    // buildings & parks
    for (const b of city.blocks) {
      if (b.park) {
        ctx.fillStyle = '#1f3a22';
        const [x0, y0] = toMap(b.x0, b.y0);
        ctx.fillRect(x0, y0, (b.x1 - b.x0) * scale, (b.y1 - b.y0) * scale);
      }
      ctx.fillStyle = '#1a2530';
      for (const rc of b.buildings) {
        const [x0, y0] = toMap(rc.x0, rc.y0);
        ctx.fillRect(x0, y0, (rc.x1 - rc.x0) * scale, (rc.y1 - rc.y0) * scale);
      }
    }
    // signals
    for (const n of signals.nodes) {
      const ph = signals.phase(n.id, t);
      const [x, y] = toMap(n.x, n.y);
      ctx.fillStyle = ph.state === 'green' ? '#34e07a' : ph.state === 'yellow' ? '#ffb21a' : '#ff3b30';
      ctx.globalAlpha = 0.55;
      const w = 2.2 * dpr;
      if (ph.axis === 'EW') ctx.fillRect(x - 6 * dpr, y - w / 2, 12 * dpr, w);
      else ctx.fillRect(x - w / 2, y - 6 * dpr, w, 12 * dpr);
      ctx.globalAlpha = 1;
    }
    // route
    if (route) {
      ctx.strokeStyle = '#2ee6d6';
      ctx.lineWidth = 3 * dpr;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      route.forEach((p, k) => (k ? ctx.lineTo(...toMap(p.x, p.y)) : ctx.moveTo(...toMap(p.x, p.y))));
      ctx.stroke();
    }
    if (destination) {
      const [x, y] = toMap(destination.x, destination.y);
      ctx.fillStyle = '#2ee6d6';
      ctx.beginPath();
      ctx.arc(x, y, 5 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();
    }
    // actors (truth)
    ctx.fillStyle = '#c9d3dd';
    for (const v of npcs) {
      const [x, y] = toMap(v.x, v.y);
      ctx.fillRect(x - 2 * dpr, y - 2 * dpr, 4 * dpr, 4 * dpr);
    }
    ctx.fillStyle = '#ffcc33';
    for (const p of peds) {
      const [x, y] = toMap(p.x, p.y);
      ctx.fillRect(x - dpr, y - dpr, 2 * dpr, 2 * dpr);
    }
    // perceived tracks (what TALOS believes)
    ctx.strokeStyle = '#ff7a45';
    ctx.lineWidth = 1.5 * dpr;
    for (const tr of tracks) {
      const [x, y] = toMap(tr.x, tr.y);
      ctx.strokeRect(x - 4 * dpr, y - 4 * dpr, 8 * dpr, 8 * dpr);
    }
    // ego with front camera wedge
    const [ex, ey] = toMap(ego.x, ego.y);
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(ego.yaw);
    ctx.fillStyle = 'rgba(46,230,214,0.13)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 100 * scale, -Math.PI / 4, Math.PI / 4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#2ee6d6';
    ctx.beginPath();
    ctx.moveTo(8 * dpr, 0);
    ctx.lineTo(-5 * dpr, 5 * dpr);
    ctx.lineTo(-2 * dpr, 0);
    ctx.lineTo(-5 * dpr, -5 * dpr);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function fmtDist(m) {
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.max(0, m).toFixed(0)} m`;
}
function fmtTime(t) {
  const s = Math.floor(t);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}
