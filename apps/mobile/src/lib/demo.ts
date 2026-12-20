import type { CoreLink, Listener, Reply } from './core';
import { offset, Polyline, haversine } from './geo';
import type { CoreEvent, Hazard, LatLon, SafetyState, Status, Track } from './types';

/**
 * A self-contained stand-in for TALOS Core, so the app can be tried in Expo Go
 * with no car, no laptop and no network. It drives a car around the
 * C-Hexagon at India Gate with the same planner modes, safety states, tracks,
 * sensors and events a real Core sends, and it obeys the same commands
 * (engage, destination, hazard reports). Nothing it shows is real.
 */

const CENTER: LatLon = { lat: 28.61294, lon: 77.2295 };
const RING_R = 330; // m, roughly the C-Hexagon
const VMAX = 13.9; // 50 km/h
const SIGNALS = [40, 130, 220, 310]; // degrees round the ring (approach points)

function ring(): LatLon[] {
  // anticlockwise when seen from above = left-hand traffic round the hexagon
  const pts: LatLon[] = [];
  for (let i = 0; i <= 96; i++) pts.push(offset(CENTER, 360 - (i / 96) * 360, RING_R));
  return pts;
}

export class DemoLink implements CoreLink {
  readonly kind = 'demo' as const;
  private timer: ReturnType<typeof setInterval> | null = null;
  private t = 0;
  private lastStatus = 0;
  private loop = new Polyline(ring());
  private path = this.loop;
  private looping = true;
  private s = 0;
  private v = 0;
  private a = 0;
  private safety: SafetyState = 'DISENGAGED';
  private reason = 'ready';
  private mode = 'CRUISE';
  private lead = { s: 60, v: 9 };
  private ped: { s: number; until: number } | null = null;
  private faultUntil = 0;
  private arrivedAt = 0;
  private events: CoreEvent[] = [];
  private hazardList: Hazard[] = [];
  private others: { s: number; lane: number; v: number; cls: string }[] = [];
  private distance = 0;
  private rideStart = 0;

  private on: Listener;

  constructor(on: Listener) {
    this.on = on;
    for (let i = 0; i < 7; i++) this.others.push({ s: Math.random() * this.loop.length, lane: i % 2 ? 4 : -4, v: 6 + Math.random() * 6, cls: i % 4 === 3 ? 'motorcycle' : i % 5 === 4 ? 'bus' : 'car' });
  }

  start() {
    this.on.link?.('connecting', { rttMs: null, stale: false });
    setTimeout(() => this.on.link?.('open', { rttMs: 1, stale: false }), 300);
    this.event('system', 'demo feed started: simulated car at India Gate');
    this.timer = setInterval(() => this.step(0.05), 50);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.on.link?.('idle', { rttMs: null, stale: false });
  }

  /** Demo only: make the front camera go silent for 6 s to show DEGRADED → MRM. */
  injectFault() {
    this.faultUntil = this.t + 6;
    this.event('sensor', 'front camera stopped sending frames (demo fault)');
  }

  private event(type: string, message: string) {
    const ev = { t: Date.now(), type, message };
    this.events.push(ev);
    if (this.events.length > 50) this.events.shift();
    this.on.event?.(ev);
  }

  private active() {
    return this.safety === 'ENGAGED' || this.safety === 'DEGRADED' || this.safety === 'MRM';
  }

  private signalState(i: number): 'green' | 'amber' | 'red' {
    const phase = (this.t + i * 14.5) % 58;
    return phase < 24 ? 'green' : phase < 27 ? 'amber' : 'red';
  }

  private step(dt: number) {
    this.t += dt;
    const L = this.path.length;
    const wrap = (x: number) => (this.looping ? ((x % L) + L) % L : x);

    // safety supervisor: a dead critical sensor degrades, then requests a minimal-risk stop
    const fault = this.t < this.faultUntil;
    if (this.active()) {
      if (fault && this.safety === 'ENGAGED') this.setSafety('DEGRADED', 'critical sensor front_cam stale');
      if (fault && this.safety === 'DEGRADED' && this.faultUntil - this.t < 4) this.setSafety('MRM', 'front_cam lost');
      if (this.safety === 'MRM' && this.v < 0.1) this.setSafety('DISENGAGED', 'stopped safely after sensor loss');
      if (!fault && this.safety === 'DEGRADED') this.setSafety('ENGAGED', 'sensor recovered');
    }

    // leader on the same lane
    this.lead.v += (Math.sin(this.t / 7) * 0.6 + (Math.random() - 0.5) * 0.4) * dt;
    this.lead.v = Math.max(0, Math.min(12.5, this.lead.v));
    this.lead.s = wrap(this.lead.s + this.lead.v * dt);
    for (const o of this.others) o.s = wrap(o.s + o.v * dt);

    // occasional pedestrian stepping out
    if (!this.ped && this.v > 6 && Math.random() < dt / 60) {
      this.ped = { s: this.s + 18 + this.v * 0.6, until: this.t + 5 };
    }
    if (this.ped && this.t > this.ped.until) this.ped = null;

    let target = VMAX;
    let mode = 'CRUISE';
    let leadInfo: any = null;
    let signal: { distance: number; state: string } | null = null;

    if (!this.looping) {
      const rem = L - this.s;
      if (rem < 1.5 && this.v < 0.3) {
        mode = 'ARRIVED';
        target = 0;
      } else if (rem < 1.5) {
        mode = 'ARRIVING';
        target = 0;
      } else if (rem < 60) {
        mode = 'ARRIVING';
        target = Math.min(target, Math.sqrt(Math.max(0, 2 * 1.6 * (rem - 1))));
      }
    } else {
      // signals on the ring
      const ang = (this.s / L) * 360;
      for (let i = 0; i < SIGNALS.length; i++) {
        let d = ((SIGNALS[i] - ang + 360) % 360) * (L / 360);
        if (d > 90) continue;
        const st = this.signalState(i);
        signal = { distance: Math.round(d * 10) / 10, state: st };
        const stopNeeded = st === 'red' || (st === 'amber' && d > (this.v * this.v) / (2 * 3));
        if (stopNeeded) {
          mode = 'STOP_SIGNAL';
          target = Math.min(target, Math.sqrt(Math.max(0, 2 * 2.2 * (d - 3))));
        }
        break;
      }
      const gap = wrap(this.lead.s - this.s) - 4.6;
      if (gap < 70) {
        leadInfo = { kind: 'vehicle', gap: Math.round(gap * 10) / 10, v: Math.round(this.lead.v * 10) / 10 };
        const safe = 3 + this.v * 1.4;
        if (gap < safe * 2.2 && mode !== 'STOP_SIGNAL') mode = 'FOLLOW';
        target = Math.min(target, Math.max(0, this.lead.v + (gap - safe) * 0.35));
      }
    }
    if (this.ped) {
      const d = this.ped.s - this.s;
      if (d > 0 && d < 40) {
        const ttc = d / Math.max(0.1, this.v);
        leadInfo = { kind: 'pedestrian', gap: Math.round(d * 10) / 10, v: 0 };
        if (ttc < 1.6) mode = 'AEB';
        else mode = mode === 'STOP_SIGNAL' ? mode : 'YIELD';
        target = 0;
      }
    }
    if (this.safety === 'MRM') {
      mode = 'CAUTION';
      target = 0;
    }
    if (this.arrivedAt && this.t - this.arrivedAt > 8) {
      // resume the demo loop after a short stop at the destination
      this.arrivedAt = 0;
      this.backToLoop();
    }

    const prevMode = this.mode;
    this.mode = mode;
    if (mode !== prevMode) {
      if (mode === 'AEB') this.event('aeb', 'automatic emergency braking: pedestrian, TTC < 1.6 s');
      if (mode === 'ARRIVED') {
        this.event('route', 'arrived at destination');
        this.arrivedAt = this.t;
      }
    }

    // longitudinal: comfort limits, AEB may use up to 8 m/s²
    const err = target - this.v;
    const maxDec = mode === 'AEB' ? 8 : this.safety === 'MRM' ? 3 : 2.5;
    const want = Math.max(-maxDec, Math.min(2.0, err * 0.9));
    this.a += (want - this.a) * Math.min(1, dt * 6);
    this.v = Math.max(0, this.v + this.a * dt);
    const ds = this.v * dt;
    this.s = this.looping ? wrap(this.s + ds) : Math.min(L, this.s + ds);
    this.distance += ds;

    if (this.t - this.lastStatus >= 0.25) {
      this.lastStatus = this.t;
      this.on.status?.(this.status(leadInfo, signal, target, fault));
    }
  }

  private status(lead: any, signal: any, target: number, fault: boolean): Status {
    const { p, heading } = this.path.at(this.s);
    const L = this.path.length;
    const tracks: Track[] = [];
    if (this.looping && lead && lead.kind === 'vehicle') {
      const lp = this.path.at(this.lead.s);
      tracks.push({ id: 1, cls: 'car', lat: lp.p.lat, lon: lp.p.lon, vx: this.lead.v, vy: 0 });
    }
    if (this.ped) {
      const pp = this.path.at(this.ped.s).p;
      tracks.push({ id: 2, cls: 'pedestrian', lat: pp.lat, lon: pp.lon, vx: 0, vy: 1.2 });
    }
    if (this.looping)
      for (let i = 0; i < this.others.length; i++) {
        const o = this.others[i];
        const at = this.loop.at(o.s);
        if (haversine(at.p, p) > 140) continue;
        const q = offset(at.p, at.heading + 90, o.lane);
        tracks.push({ id: 10 + i, cls: o.cls, lat: q.lat, lon: q.lon, vx: o.v, vy: 0 });
      }
    const fps = (base: number) => Math.round((base + (Math.random() - 0.5) * 0.6) * 10) / 10;
    return {
      type: 'status',
      t: Date.now(),
      vehicle: { adapter: 'demo', connected: true },
      localization: { source: 'gnss+imu (demo)', speed: this.v, latLon: p, heading, ageMs: 40 + Math.round(Math.random() * 30) },
      sensors: [
        { id: 'front_cam', name: 'Front camera', position: 'front', kinds: ['camera'], fov: 78, width: 1280, height: 720, stats: { fps: fault ? 0 : fps(15), kbps: fault ? 0 : 900 + Math.round(Math.random() * 120), latencyMs: 38, frames: Math.round(this.t * 15), dropped: 3, ageMs: fault ? Math.round((6 - (this.faultUntil - this.t)) * 1000) : 60 }, detections: tracks.length },
        { id: 'rear_cam', name: 'Rear camera', position: 'rear', kinds: ['camera'], fov: 120, width: 960, height: 540, stats: { fps: fps(10), kbps: 420, latencyMs: 41, frames: Math.round(this.t * 10), dropped: 1, ageMs: 90 } },
        { id: 'gnss', name: 'GNSS', kinds: ['gnss'], stats: { fps: fps(10), kbps: 2, latencyMs: 12, ageMs: 70 } },
        { id: 'imu', name: 'IMU', kinds: ['imu'], stats: { fps: fps(100), kbps: 9, latencyMs: 2, ageMs: 8 } },
      ],
      perception: { backend: 'on-device (demo)', latencyMs: 31, errors: 0 },
      fleet: { url: 'demo', online: true, queued: 0, sent: this.hazardList.length },
      safety: {
        state: this.safety,
        reason: this.reason,
        health: { ok: !fault, missingCritical: fault ? ['front_cam'] : [], stale: [] },
      },
      plan: { mode: this.mode, targetSpeed: Math.round(target * 10) / 10, remaining: Math.round(this.looping ? L - this.s : L - this.s), lead, signal, aeb: this.mode === 'AEB', lateralError: Math.round((Math.random() - 0.5) * 12) / 100 },
      command: { steer: Math.round((this.looping ? 0.035 : 0) * 1000) / 1000, accel: Math.round(this.a * 100) / 100, active: this.active() },
      tracks,
      route: { lengthM: Math.round(L), geometry: this.looping ? this.loop.pts : this.path.pts, destination: this.path.pts[this.path.pts.length - 1] },
      ride: this.active() ? { id: 'demo', distanceM: Math.round(this.distance), durationS: Math.round(this.t - this.rideStart) } : null,
      loop: { hz: 50, tickMs: 0.42, engine: 'wasm (demo)' },
      events: this.events.slice(-12),
    };
  }

  private setSafety(s: SafetyState, reason: string) {
    if (this.safety === s) return;
    this.safety = s;
    this.reason = reason;
    this.event('safety', `${s}: ${reason}`);
  }

  private backToLoop() {
    // pick the closest point on the ring and continue from there
    const here = this.path.at(this.s).p;
    let best = 0;
    let bestD = Infinity;
    for (let s = 0; s < this.loop.length; s += 5) {
      const d = haversine(this.loop.at(s).p, here);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    this.path = this.loop;
    this.looping = true;
    this.s = best;
    this.on.route?.(this.loop.pts);
  }

  async setDestination(dest: LatLon): Promise<Reply> {
    const here = this.path.at(this.s).p;
    const d = haversine(here, dest);
    if (d < 20) return { ok: false, reason: 'destination is where the car already is' };
    if (d > 30000) return { ok: false, reason: 'the demo only drives within 30 km of India Gate' };
    // the demo "router": a straight line, sampled every 20 m
    const n = Math.max(2, Math.ceil(d / 20));
    const pts: LatLon[] = [];
    for (let i = 0; i <= n; i++) pts.push({ lat: here.lat + ((dest.lat - here.lat) * i) / n, lon: here.lon + ((dest.lon - here.lon) * i) / n });
    this.path = new Polyline(pts);
    this.looping = false;
    this.s = 0;
    this.arrivedAt = 0;
    this.ped = null;
    this.on.route?.(pts);
    this.event('route', `route planned: ${(d / 1000).toFixed(2)} km (demo straight-line router)`);
    return { ok: true, lengthM: Math.round(d) };
  }

  async engage(on: boolean): Promise<Reply> {
    if (on) {
      if (this.t < this.faultUntil) return { ok: false, reason: 'critical sensor offline: front_cam' };
      this.rideStart = this.t;
      this.distance = 0;
      this.setSafety('ENGAGED', 'engaged by driver');
    } else this.setSafety('DISENGAGED', 'driver request');
    return { ok: true };
  }

  async reportHazard(hazard: string, at?: LatLon | null): Promise<Reply> {
    const where = at ?? this.path.at(this.s).p;
    this.hazardList.push({ id: String(this.hazardList.length + 1), type: hazard, lat: where.lat, lon: where.lon, count: 1, vehicles: 1, confidence: 0.6, lastSeen: Date.now() });
    this.event('hazard', `reported ${hazard}`);
    return { ok: true };
  }

  async hazards(): Promise<Hazard[]> {
    return this.hazardList.slice();
  }
}
