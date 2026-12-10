import { clamp, toEgo } from './geometry.js';

export const PlannerMode = Object.freeze({
  IDLE: 'IDLE',
  CRUISE: 'CRUISE',
  FOLLOW: 'FOLLOW',
  YIELD: 'YIELD',
  STOP_SIGNAL: 'STOP_SIGNAL',
  CAUTION: 'CAUTION',
  AEB: 'AEB',
  ARRIVING: 'ARRIVING',
  ARRIVED: 'ARRIVED',
});

const DEFAULTS = {
  wheelbase: 2.7,
  maxSteer: 0.6, // rad
  maxAccel: 2.0, // m/s²
  comfortDecel: 2.5,
  maxDecel: 8.0,
  maxLatAccel: 2.2,
  timeHeadway: 1.4, // s
  minGap: 3.0, // m
  laneHalfWidth: 1.75,
  egoHalfLength: 2.3,
  egoHalfWidth: 0.95,
  aebTtc: 1.6, // s
  horizon: 90, // m considered ahead
  unknownSignalSpeed: 6,
};

/**
 * Behaviour + motion planner.
 *
 * Inputs are deliberately sensor-agnostic: a localised pose, a lane-centre Path,
 * tracked objects and perceived traffic-light states. Outputs are a steering
 * angle and longitudinal acceleration, plus a rich explanation for the HUD,
 * fleet reports and debugging.
 *
 *   lateral       pure pursuit on the lane-centre path (speed-scheduled look-ahead)
 *   longitudinal  Intelligent Driver Model (IDM) against the most constraining
 *                 "virtual lead": real lead vehicle, predicted path-crosser,
 *                 red-light stop line, curve speed limit or route end
 *   safety net    time-to-collision based automatic emergency braking (AEB)
 */
export class Planner {
  constructor(options = {}) {
    this.o = { ...DEFAULTS, ...options };
    this.path = null;
    this.hint = undefined;
    this.cruiseSpeed = 12;
    this.signalMemory = null;
  }

  setPath(path) {
    this.path = path;
    this.hint = undefined;
  }

  setCruiseSpeed(v) {
    this.cruiseSpeed = Math.max(0, v);
  }

  /**
   * @param {object} input
   * @param {{x:number,y:number,yaw:number}} input.pose
   * @param {number} input.speed m/s
   * @param {{id:number,cls:string,x:number,y:number,vx:number,vy:number,length?:number}[]} [input.objects] world frame
   * @param {{x:number,y:number,state:string,range:number}[]} [input.lights] perceived traffic lights (world frame)
   */
  step({ pose, speed, objects = [], lights = [] }) {
    const o = this.o;
    if (!this.path) return this.#idle('no route');
    const path = this.path;
    const proj = path.project(pose.x, pose.y, this.hint);
    this.hint = proj.index;
    const s = proj.s;
    const remaining = path.length - s;

    // ---------------- lateral: pure pursuit -----------------
    const lookahead = clamp(2.5 + 0.6 * speed, 4, 22);
    const target = path.pointAt(Math.min(path.length, s + lookahead));
    const te = toEgo(pose, target.x, target.y);
    const ld2 = Math.max(1, te.x * te.x + te.y * te.y);
    const curvature = (2 * te.y) / ld2;
    const steer = clamp(Math.atan(o.wheelbase * curvature), -o.maxSteer, o.maxSteer);

    // ---------------- longitudinal: constraints -------------
    const limit = Math.min(this.cruiseSpeed, path.speedLimitAt ? path.speedLimitAt(s) : this.cruiseSpeed);
    let v0 = limit;
    const reasons = [];

    // curve speed: v² = a_lat / κ, with braking distance to reach it
    for (let d = 0; d <= Math.max(25, speed * 4); d += 3) {
      const k = path.curvatureAt(s + d, 6);
      if (k < 1e-3) continue;
      const vCurve = Math.sqrt(o.maxLatAccel / k);
      const vAllowed = Math.sqrt(vCurve * vCurve + 2 * o.comfortDecel * 0.6 * d);
      if (vAllowed < v0) {
        v0 = vAllowed;
        reasons[0] = 'curve';
      }
    }

    /** candidate "virtual leads": {gap, v, kind, ref} */
    const leads = [];

    // route end
    leads.push({ gap: remaining - 1.5 + o.minGap, v: 0, kind: 'destination' }); // stop ~1.5 m short of the goal

    // objects
    let aeb = null;
    for (const ob of objects) {
      const ego = toEgo(pose, ob.x, ob.y);
      if (ego.x < -3 || ego.x > o.horizon) continue;
      const op = path.project(ob.x, ob.y, proj.index);
      const ds = op.s - s;
      const halfLen = (ob.length ?? 4.5) / 2;
      const isPed = ob.cls === 'person' || ob.cls === 'bicycle';
      const margin = o.laneHalfWidth + (isPed ? 0.9 : 0.2);
      const pathHeading = path.headingAt(op.s);
      const vAlong = ob.vx * Math.cos(pathHeading) + ob.vy * Math.sin(pathHeading);

      if (ds > -halfLen && Math.abs(op.lateral) < margin && op.distance < margin + 0.5) {
        const gap = ds - o.egoHalfLength - halfLen;
        leads.push({ gap, v: Math.max(0, vAlong), kind: isPed ? 'pedestrian' : 'vehicle', ref: ob });
        const closing = speed - vAlong;
        if (gap > 0 && closing > 0.5) {
          const ttc = gap / closing;
          if (ttc < o.aebTtc && (!aeb || ttc < aeb.ttc)) aeb = { ttc, gap, ref: ob };
        } else if (gap <= 0.3 && speed > 0.5) aeb = { ttc: 0, gap, ref: ob };
        continue;
      }
      // predicted crossing (pedestrians stepping out, cross traffic)
      const sp = Math.hypot(ob.vx, ob.vy);
      // only confirmed tracks (stable velocity) may trigger a predicted-crossing yield
      if (sp > 0.4 && ds > 0 && (ob.hits === undefined || ob.hits >= 5)) {
        for (let t = 0.5; t <= 3.5; t += 0.5) {
          const px = ob.x + ob.vx * t;
          const py = ob.y + ob.vy * t;
          const pp = path.project(px, py, proj.index);
          const egoAt = s + speed * t;
          if (Math.abs(pp.lateral) < margin && pp.s > s && pp.distance < margin + 0.5 && Math.abs(pp.s - egoAt) < 12 + speed) {
            leads.push({ gap: pp.s - s - o.egoHalfLength - halfLen - 1.5, v: 0, kind: 'crossing', ref: ob });
            break;
          }
        }
      }
    }

    // traffic lights at upcoming intersections
    let signal = null;
    for (const ev of path.events) {
      if (ev.type !== 'intersection' || !ev.signal) continue;
      const dStop = ev.s - s;
      if (dStop < -2) continue;
      if (dStop > o.horizon) break;
      let state = matchLight(ev, path, lights, pose);
      // A single missed detection must not turn a red light into "unknown" (and let a
      // stopped car creep forward): remember the last perceived state for ~2 s.
      const mem = this.signalMemory;
      if (state !== 'unknown') this.signalMemory = { nodeId: ev.nodeId, state, ticks: 0 };
      else if (mem && mem.nodeId === ev.nodeId && mem.ticks++ < 40) state = mem.state;
      signal = { distance: dStop, state, nodeId: ev.nodeId };
      if (state === 'red' || state === 'yellow') {
        const needed = (speed * speed) / (2 * Math.max(0.5, dStop));
        // run a yellow only when stopping would need hard braking
        if (state === 'red' || needed < o.comfortDecel * 1.3) {
          if (dStop > -0.5) leads.push({ gap: dStop - o.egoHalfLength + 1.2, v: 0, kind: 'signal' });
        }
      } else if (state === 'unknown' && dStop < 35) {
        v0 = Math.min(v0, o.unknownSignalSpeed);
        reasons[1] = 'unverified-signal';
      }
      break; // only the next signalised intersection matters
    }

    // most constraining lead under IDM
    let accel = idmAccel(speed, v0, null, o);
    let lead = null;
    for (const l of leads) {
      const a = idmAccel(speed, v0, l, o);
      if (a < accel - (lead ? 0 : 0.2)) { // a far-away lead that barely changes the free-road accel does not count
        accel = a;
        lead = l;
      }
    }

    let mode = PlannerMode.CRUISE;
    if (lead) {
      mode = {
        destination: PlannerMode.ARRIVING,
        vehicle: PlannerMode.FOLLOW,
        pedestrian: PlannerMode.YIELD,
        crossing: PlannerMode.YIELD,
        signal: PlannerMode.STOP_SIGNAL,
      }[lead.kind];
    } else if (reasons[1]) mode = PlannerMode.CAUTION;

    if (aeb) {
      mode = PlannerMode.AEB;
      accel = -o.maxDecel;
    }
    if (remaining < 2.5 && speed < 0.3) {
      mode = PlannerMode.ARRIVED;
      accel = -o.comfortDecel;
    }
    accel = clamp(accel, -o.maxDecel, o.maxAccel);

    return {
      steer,
      accel,
      mode,
      targetSpeed: v0,
      s,
      remaining,
      lateralError: proj.lateral,
      headingError: Math.atan2(Math.sin(pose.yaw - proj.heading), Math.cos(pose.yaw - proj.heading)),
      lookahead: target,
      lead: lead
        ? { kind: lead.kind, gap: lead.gap, speed: lead.v, id: lead.ref?.id, cls: lead.ref?.cls, ttc: aeb?.ttc }
        : null,
      signal,
      aeb: aeb ? { ttc: aeb.ttc, gap: aeb.gap, id: aeb.ref?.id, cls: aeb.ref?.cls } : null,
    };
  }

  #idle(reason) {
    return { steer: 0, accel: -this.o.comfortDecel, mode: PlannerMode.IDLE, targetSpeed: 0, reason, lead: null, signal: null, aeb: null };
  }
}

/** Intelligent Driver Model acceleration. lead = {gap, v} or null for free road. */
export function idmAccel(v, v0, lead, o = DEFAULTS) {
  const a = o.maxAccel;
  const b = o.comfortDecel;
  const free = v0 > 0.1 ? 1 - Math.pow(v / v0, 4) : -1;
  if (!lead) return a * free;
  const gap = Math.max(0.1, lead.gap);
  const dv = v - lead.v;
  const sStar = o.minGap + Math.max(0, v * o.timeHeadway + (v * dv) / (2 * Math.sqrt(a * b)));
  return a * (free - (sStar / gap) ** 2);
}

/**
 * Associate a map intersection with a perceived traffic light: the light must be
 * ahead of us, roughly at the intersection's distance, and close to our lane.
 */
function matchLight(ev, path, lights, pose) {
  if (!lights.length) return 'unknown';
  const stop = path.pointAt(ev.s);
  let best = null;
  let bestD = Infinity;
  for (const l of lights) {
    const ego = toEgo(pose, l.x, l.y);
    if (ego.x < 0) continue;
    const d = Math.hypot(l.x - stop.x, l.y - stop.y);
    if (d < bestD) {
      bestD = d;
      best = l;
    }
  }
  return best && bestD < 22 + 0.15 * best.range ? best.state : 'unknown';
}
