import { toWorld } from './geometry.js';
import { OBJECT_LENGTHS } from './camera.js';

const MOVING_CLASSES = new Set(['car', 'truck', 'bus', 'person', 'bicycle', 'motorcycle']);

/**
 * Multi-camera, multi-object tracker in the world frame.
 *
 *  detections (per camera, pixels)
 *     -> CameraModel.locate()  (monocular ranging, ego frame)
 *     -> ego pose              (world frame)
 *     -> cross-camera de-duplication
 *     -> greedy nearest-neighbour association, alpha position filter and
 *        least-squares velocity over a short observation window
 *
 * Deliberately simple: O(n·m), allocation-light, and good enough for urban
 * speeds at 10–30 Hz. Swap in a Kalman/IMM filter later
 * without touching the planner — the track schema stays the same.
 */
export class Tracker {
  constructor({ alpha = 0.55, velocityWindowMs = 900, maxAgeMs = 600, confirmHits = 2 } = {}) {
    this.alpha = alpha;
    this.velocityWindowMs = velocityWindowMs;
    this.maxAgeMs = maxAgeMs;
    this.confirmHits = confirmHits;
    this.tracks = [];
    this.nextId = 1;
    this.lights = [];
  }

  /**
   * @param {{x:number,y:number,yaw:number}} pose ego pose at capture time (world)
   * @param {{camera:import('./camera.js').CameraModel, detections:object[]}[]} frames
   * @param {number} t timestamp ms
   * @returns {{tracks:object[], lights:object[]}}
   */
  update(pose, frames, t) {
    const observations = [];
    const lights = [];
    for (const { camera, detections } of frames) {
      for (const det of detections) {
        if (det.score !== undefined && det.score < 0.35) continue;
        const loc = camera.locate(det);
        if (!loc) continue;
        const w = toWorld(pose, loc.x, loc.y);
        if (det.cls === 'traffic_light') {
          lights.push({ x: w.x, y: w.y, range: loc.range, egoX: loc.x, egoY: loc.y, state: det.state ?? 'unknown', camera: camera.id });
          continue;
        }
        if (!MOVING_CLASSES.has(det.cls)) continue;
        observations.push({ x: w.x, y: w.y, cls: det.cls, range: loc.range, camera: camera.id, score: det.score ?? 1 });
      }
    }
    const merged = dedupe(observations);
    this.#associate(merged, t);
    this.lights = lights;
    return { tracks: this.confirmed(), lights };
  }

  confirmed() {
    return this.tracks.filter((tr) => tr.hits >= this.confirmHits);
  }

  #associate(obs, t) {
    // predict
    for (const tr of this.tracks) {
      const dt = Math.max(0, (t - tr.t) / 1000);
      tr.px = tr.x + tr.vx * dt;
      tr.py = tr.y + tr.vy * dt;
      tr.dt = dt;
    }
    const used = new Set();
    const pairs = [];
    for (let i = 0; i < this.tracks.length; i++) {
      const tr = this.tracks[i];
      const gate = tr.cls === 'person' || tr.cls === 'bicycle' ? 2.5 : 4.5;
      for (let j = 0; j < obs.length; j++) {
        if (sameFamily(tr.cls, obs[j].cls)) {
          const d = Math.hypot(obs[j].x - tr.px, obs[j].y - tr.py);
          // range-dependent gate: monocular depth error grows with distance
          if (d < gate + obs[j].range * 0.06) pairs.push({ i, j, d });
        }
      }
    }
    pairs.sort((a, b) => a.d - b.d);
    const matchedTracks = new Set();
    for (const p of pairs) {
      if (matchedTracks.has(p.i) || used.has(p.j)) continue;
      matchedTracks.add(p.i);
      used.add(p.j);
      const tr = this.tracks[p.i];
      const o = obs[p.j];
      tr.x = tr.px + this.alpha * (o.x - tr.px);
      tr.y = tr.py + this.alpha * (o.y - tr.py);
      // velocity: least-squares slope over a short window of raw observations.
      // Far more robust than an alpha-beta on 2-3 noisy monocular samples.
      tr.hist.push({ t, x: o.x, y: o.y });
      while (tr.hist.length > 2 && t - tr.hist[0].t > this.velocityWindowMs) tr.hist.shift();
      const v = slope(tr.hist);
      if (v) {
        tr.vx = tr.vx * 0.5 + v.vx * 0.5;
        tr.vy = tr.vy * 0.5 + v.vy * 0.5;
        const sp = Math.hypot(tr.vx, tr.vy);
        const cap = tr.cls === 'person' ? 4 : 50; // physical sanity limits
        if (sp > cap) {
          tr.vx *= cap / sp;
          tr.vy *= cap / sp;
        }
      }
      tr.t = t;
      tr.hits++;
      tr.range = o.range;
      tr.camera = o.camera;
    }
    // age out
    this.tracks = this.tracks.filter((tr, i) => {
      if (matchedTracks.has(i)) return true;
      tr.x = tr.px;
      tr.y = tr.py;
      return t - tr.t < this.maxAgeMs;
    });
    // births
    obs.forEach((o, j) => {
      if (used.has(j)) return;
      this.tracks.push({
        id: this.nextId++,
        cls: o.cls,
        x: o.x,
        y: o.y,
        vx: 0,
        vy: 0,
        t,
        hits: 1,
        range: o.range,
        camera: o.camera,
        length: OBJECT_LENGTHS[o.cls] ?? 2,
        hist: [{ t, x: o.x, y: o.y }],
      });
    });
  }
}

function sameFamily(a, b) {
  if (a === b) return true;
  const veh = new Set(['car', 'truck', 'bus']);
  return veh.has(a) && veh.has(b);
}

/** Merge observations of the same object seen by overlapping cameras. */
function dedupe(obs) {
  const out = [];
  for (const o of obs) {
    const twin = out.find((m) => sameFamily(m.cls, o.cls) && Math.hypot(m.x - o.x, m.y - o.y) < 1.5 + 0.04 * o.range);
    if (twin) {
      // keep the closer (more accurate) observation, average position
      const w = twin.range <= o.range ? 0.65 : 0.35;
      twin.x = twin.x * w + o.x * (1 - w);
      twin.y = twin.y * w + o.y * (1 - w);
      twin.range = Math.min(twin.range, o.range);
    } else out.push({ ...o });
  }
  return out;
}

/** Least-squares velocity from timestamped positions; null until the window spans ≥ 0.3 s. */
function slope(h) {
  const n = h.length;
  if (n < 3 || h[n - 1].t - h[0].t < 300) return null;
  let st = 0;
  let sx = 0;
  let sy = 0;
  for (const p of h) {
    st += p.t;
    sx += p.x;
    sy += p.y;
  }
  const mt = st / n;
  const mx = sx / n;
  const my = sy / n;
  let ntx = 0;
  let nty = 0;
  let dtt = 0;
  for (const p of h) {
    const dt = p.t - mt;
    ntx += dt * (p.x - mx);
    nty += dt * (p.y - my);
    dtt += dt * dt;
  }
  return { vx: (ntx / dtt) * 1000, vy: (nty / dtt) * 1000 };
}
