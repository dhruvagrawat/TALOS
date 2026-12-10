/**
 * @talos/brain — the TALOS driving brain, written in Rust (crates/talos-brain) and
 * compiled to WebAssembly. Drop-in replacement for `Autopilot` from @talos/autopilot:
 * same constructor options, same methods, same tick() output shape.
 *
 * Works unchanged in Node (TALOS Core) and in the browser (simulator). The module
 * loads the .wasm on import; check `available` before constructing, and fall back to
 * the JavaScript implementation if it is false.
 *
 *   import { available, Autopilot } from '@talos/brain';
 *   const ap = available ? new Autopilot(opts) : new JsAutopilot(opts);
 */

const M = Object.freeze({
  NEW: 0, DROP: 1, ADD_CAMERA: 2, REMOVE_CAMERA: 3, SET_ROUTE: 4, SET_CRITICAL_SENSORS: 5,
  ENGAGE: 6, DISENGAGE: 7, OVERRIDE: 8, RESET_FAULT: 9, FILTER: 10, HEALTH: 11, TICK: 12,
  STATE: 13, SET_CRUISE_SPEED: 14, ROUTE: 15, ALLOCATE_BANDWIDTH: 16, VERSION: 17, EVENTS: 18,
});

// Codes shared with crates/talos-brain/src/fastpath.rs
const CLS = ['car', 'truck', 'bus', 'person', 'bicycle', 'motorcycle', 'traffic_light'];
const CLS_CODE = Object.fromEntries(CLS.map((c, i) => [c, i]));
const LIGHT_CODE = { red: 1, yellow: 2, green: 3, unknown: 4 };
const LIGHT = ['', 'red', 'yellow', 'green', 'unknown'];
const MODES = ['IDLE', 'CRUISE', 'FOLLOW', 'YIELD', 'STOP_SIGNAL', 'CAUTION', 'AEB', 'ARRIVING', 'ARRIVED'];
const STATES = ['DISENGAGED', 'ENGAGED', 'DEGRADED', 'MRM', 'FAULT'];
const LEADS = ['destination', 'vehicle', 'pedestrian', 'crossing', 'signal'];
const opt = (v) => (Number.isNaN(v) ? undefined : v);

const WASM_URL = new URL('../wasm/talos_brain.wasm', import.meta.url);
const enc = new TextEncoder();
const dec = new TextDecoder();
let ex = null;

async function wasmBytes() {
  if (WASM_URL.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises');
    return readFile(WASM_URL);
  }
  const res = await fetch(WASM_URL);
  if (!res.ok) throw new Error(`fetch ${WASM_URL}: HTTP ${res.status}`);
  return res.arrayBuffer();
}

/** Load (once) and return true if the WebAssembly brain is usable. */
export async function loadBrain() {
  if (ex) return true;
  const { instance } = await WebAssembly.instantiate(await wasmBytes(), {});
  ex = instance.exports;
  return true;
}

export let available = false;
export let loadError = null;
try {
  available = await loadBrain();
} catch (err) {
  loadError = err;
}

function call(handle, method, arg) {
  if (!ex) throw new Error(`TALOS wasm brain not loaded: ${loadError?.message ?? 'unknown error'}`);
  let len = 0;
  if (arg !== undefined) {
    const json = JSON.stringify(arg);
    const max = json.length * 3;
    const ptr = ex.talos_input(max);
    len = enc.encodeInto(json, new Uint8Array(ex.memory.buffer, ptr, max)).written;
  }
  const n = ex.talos_call(handle, method, len);
  // read after the call: wasm memory may have grown (and detached old views)
  const env = JSON.parse(dec.decode(new Uint8Array(ex.memory.buffer, ex.talos_output(), n)));
  if (env.error) throw new Error(env.error);
  return env;
}

export const version = () => call(0, M.VERSION).r;

/**
 * Route + lane path computed in Rust.
 * @param {{nodes:object[], edges:object[]}} graph RoadGraph.toJSON()
 * @returns {{route:string[]|null, path:{points:object[], events:object[], speedLimits:object[], route:string[]}|null}}
 */
export const route = (graph, pose, target, lane = {}, start = null) =>
  call(0, M.ROUTE, { graph, pose: { x: pose.x, y: pose.y, yaw: pose.yaw }, target: { x: target.x, y: target.y }, lane, start }).r;

export const allocateBandwidth = (sensors, totalKbps) => call(0, M.ALLOCATE_BANDWIDTH, { sensors, totalKbps }).r;

const cameraConfig = (c) => ({ id: c.id, width: c.width, height: c.height, fov: c.fov, mount: { ...c.mount } });

/** Safety supervisor facade: state is mirrored from the transition events Rust emits. */
class SafetyFacade {
  #ap;
  constructor(ap, cfg) {
    this.#ap = ap;
    this.state = 'DISENGAGED';
    this.reason = 'startup';
    this.cfg = { sensorTimeoutMs: 400, criticalSensors: ['front'], ...cfg };
    this.listeners = new Set();
  }
  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  get active() {
    return this.state === 'ENGAGED' || this.state === 'DEGRADED' || this.state === 'MRM';
  }
  setCriticalSensors(ids) {
    const key = ids.join('\u0000');
    if (key === this.cfg.criticalSensors.join('\u0000')) return;
    this.cfg.criticalSensors = [...ids];
    this.#ap._call(M.SET_CRITICAL_SENSORS, ids);
  }
  engage(now) {
    return this.#ap._call(M.ENGAGE, { now });
  }
  disengage(reason = 'driver request') {
    this.#ap._call(M.DISENGAGE, { reason });
  }
  override(kind = 'driver input') {
    this.#ap._call(M.OVERRIDE, { reason: kind });
  }
  resetFault() {
    this.#ap._call(M.RESET_FAULT);
  }
  health(now) {
    return this.#ap._call(M.HEALTH, { now });
  }
  filter(cmd, now, speed) {
    return this.#ap._call(M.FILTER, { cmd: cmd ? { steer: cmd.steer, accel: cmd.accel } : null, now, speed });
  }
  _events(events) {
    for (const e of events) {
      this.state = e.state;
      this.reason = e.reason;
      for (const fn of this.listeners) fn(e);
    }
  }
}

export class Autopilot {
  constructor({ cameras = [], planner = {}, safety = {}, criticalSensors } = {}) {
    this.engine = 'rust-wasm';
    this.cameras = new Map();
    this.camerasJson = new Map();
    for (const c of cameras) {
      const cfg = cameraConfig(c);
      this.cameras.set(cfg.id, cfg);
      this.camerasJson.set(cfg.id, JSON.stringify(cfg));
    }
    this.handle = call(0, M.NEW, { cameras: [...this.cameras.values()], planner, safety, criticalSensors }).r;
    this.safety = new SafetyFacade(this, { ...safety, ...(criticalSensors ? { criticalSensors } : {}) });
    const self = this;
    this._path = null;
    this.planner = {
      get path() {
        return self._path;
      },
      setPath: (p) => self.setRoute(p),
      setCruiseSpeed: (v) => self._call(M.SET_CRUISE_SPEED, v),
    };
    this.last = null;
  }

  _call(method, arg) {
    const env = call(this.handle, method, arg);
    if (env.ev) this.safety._events(env.ev);
    return env.r;
  }

  addCamera(config) {
    const cfg = cameraConfig(config);
    const json = JSON.stringify(cfg);
    if (this.camerasJson.get(cfg.id) !== json) {
      this._call(M.ADD_CAMERA, cfg);
      this.cameras.set(cfg.id, cfg);
      this.camerasJson.set(cfg.id, json);
      this._camIds = null;
    }
    return cfg;
  }

  removeCamera(id) {
    if (!this.cameras.has(id)) return;
    this._call(M.REMOVE_CAMERA, id);
    this.cameras.delete(id);
    this.camerasJson.delete(id);
    this._camIds = null;
  }

  /** Accepts a Path from @talos/autopilot or a plain {points, events, speedLimits, route}. */
  setRoute(path) {
    this._path = path ?? null;
    this._call(
      M.SET_ROUTE,
      path ? { points: path.points, events: path.events ?? [], speedLimits: path.speedLimits ?? null, route: path.route ?? null } : null,
    );
  }

  engage(now = Date.now()) {
    return this._call(M.ENGAGE, { now });
  }

  disengage(reason) {
    this._call(M.DISENGAGE, { reason });
  }

  /**
   * One control cycle. Uses the zero-JSON fast path (flat Float64Array in and out);
   * falls back to the JSON path for the rare inputs it cannot encode.
   */
  tick(input) {
    const out = (!input.override && this.#tickFast(input)) || this.#tickJson(input);
    this.last = out;
    return out;
  }

  #camIds() {
    if (!this._camIds) this._camIds = [...this.cameras.keys()];
    return this._camIds;
  }

  #tickFast({ t, pose, speed, detections = {} }) {
    const camIds = this.#camIds();
    // size pass (and bail out on anything the binary layout cannot carry)
    let n = 6;
    for (const id in detections) {
      if (!this.cameras.has(id)) continue;
      n += 2 + 7 * detections[id].length;
      for (const d of detections[id]) if (d.state !== undefined && d.state !== null && !LIGHT_CODE[d.state]) return null;
    }
    const ptr = ex.talos_f64_input(n);
    const a = new Float64Array(ex.memory.buffer, ptr, n);
    a[0] = t;
    a[1] = pose.x;
    a[2] = pose.y;
    a[3] = pose.yaw;
    a[4] = speed;
    let frames = 0;
    let i = 6;
    for (const id in detections) {
      const cam = camIds.indexOf(id);
      if (cam < 0) continue;
      frames++;
      a[i] = cam;
      const countAt = i + 1;
      i += 2;
      let count = 0;
      for (const d of detections[id]) {
        const cls = CLS_CODE[d.cls];
        if (cls === undefined) continue; // the tracker ignores other classes anyway
        a[i] = cls;
        a[i + 1] = d.score ?? NaN;
        a[i + 2] = d.state ? LIGHT_CODE[d.state] : 0;
        a[i + 3] = d.bbox[0];
        a[i + 4] = d.bbox[1];
        a[i + 5] = d.bbox[2];
        a[i + 6] = d.bbox[3];
        i += 7;
        count++;
      }
      a[countAt] = count;
    }
    a[5] = frames;
    this._t = t;
    const m = ex.talos_tick_f64(this.handle, i);
    if (!m) throw new Error('TALOS wasm brain: invalid handle');
    const o = new Float64Array(ex.memory.buffer, ex.talos_f64_output(), m).slice(); // copy: events call may reuse memory
    if (o[0] > 0) this._call(M.EVENTS);
    return this.#decode(o, camIds);
  }

  #decode(o, camIds) {
    let k = 1;
    const mode = MODES[o[k + 2]];
    const plan = { steer: o[k], accel: o[k + 1], mode, targetSpeed: o[k + 3] };
    if (mode === 'IDLE') {
      plan.reason = 'no route';
    } else {
      plan.s = o[k + 4];
      plan.remaining = o[k + 5];
      plan.lateralError = o[k + 6];
      plan.headingError = o[k + 7];
      plan.lookahead = { x: o[k + 8], y: o[k + 9] };
    }
    k += 10;
    plan.lead = o[k] >= 0
      ? { kind: LEADS[o[k]], gap: o[k + 1], speed: o[k + 2], id: opt(o[k + 3]), cls: o[k + 4] >= 0 ? CLS[o[k + 4]] : undefined, ttc: opt(o[k + 5]) }
      : null;
    k += 6;
    plan.signal = o[k] >= 0 ? { distance: o[k + 1], state: LIGHT[o[k + 2]], nodeId: this._path?.events?.[o[k]]?.nodeId } : null;
    k += 3;
    plan.aeb = o[k] ? { ttc: o[k + 1], gap: o[k + 2], id: opt(o[k + 3]), cls: o[k + 4] >= 0 ? CLS[o[k + 4]] : undefined } : null;
    k += 5;
    const command = { steer: o[k], accel: o[k + 1], state: STATES[o[k + 2]], reason: this.safety.reason, active: o[k + 3] === 1 };
    k += 4;
    const tracks = new Array(o[k]);
    k++;
    for (let j = 0; j < tracks.length; j++, k += 11) {
      tracks[j] = { id: o[k], cls: CLS[o[k + 1]], x: o[k + 2], y: o[k + 3], vx: o[k + 4], vy: o[k + 5], t: o[k + 6], hits: o[k + 7], range: o[k + 8], camera: camIds[o[k + 9]], length: o[k + 10] };
    }
    const lights = new Array(o[k]);
    k++;
    for (let j = 0; j < lights.length; j++, k += 7) {
      lights[j] = { x: o[k], y: o[k + 1], range: o[k + 2], egoX: o[k + 3], egoY: o[k + 4], state: LIGHT[o[k + 5]], camera: camIds[o[k + 6]] };
    }
    return { t: this._t, plan, command, tracks, lights };
  }

  #tickJson({ t, pose, speed, detections = {}, override = null }) {
    const dets = [];
    for (const id in detections) {
      const list = detections[id];
      const slim = new Array(list.length);
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        slim[i] = { bbox: d.bbox, cls: d.cls, score: d.score, state: d.state };
      }
      dets.push([id, slim]);
    }
    return this._call(M.TICK, { t, pose: { x: pose.x, y: pose.y, yaw: pose.yaw }, speed, detections: dets, override });
  }

  /** Free the Rust-side instance. */
  dispose() {
    if (this.handle >= 0) call(this.handle, M.DROP);
    this.handle = -1;
  }
}
