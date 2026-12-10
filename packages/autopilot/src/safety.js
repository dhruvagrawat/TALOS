import { clamp } from './geometry.js';

export const SafetyState = Object.freeze({
  DISENGAGED: 'DISENGAGED', // human drives, TALOS only observes
  ENGAGED: 'ENGAGED', // TALOS drives
  DEGRADED: 'DEGRADED', // TALOS drives with reduced speed (a non-critical sensor is stale)
  MRM: 'MRM', // minimal-risk manoeuvre: controlled stop in lane, hazards on
  FAULT: 'FAULT', // stopped, needs human reset
});

/**
 * Safety supervisor — the last layer between any planner (rule-based or neural)
 * and the actuators. It is intentionally small, deterministic and testable.
 *
 * Guarantees:
 *  - the driver always wins: any override disengages immediately
 *  - stale critical sensors  -> minimal-risk manoeuvre (controlled stop)
 *  - stale optional sensors  -> degraded mode with a speed cap
 *  - command rate limits     -> no steering snaps, bounded jerk (braking is never delayed)
 *  - controller heartbeat    -> if the planner stops producing commands the vehicle stops
 */
export class SafetySupervisor {
  constructor({
    criticalSensors = ['front'],
    sensorTimeoutMs = 400,
    plannerTimeoutMs = 300,
    maxSteer = 0.6,
    maxSteerRate = 0.7, // rad/s at the road wheel
    maxJerk = 4.0, // m/s³ for increasing acceleration
    degradedSpeed = 8, // m/s
    mrmDecel = 3.0,
  } = {}) {
    this.cfg = { criticalSensors, sensorTimeoutMs, plannerTimeoutMs, maxSteer, maxSteerRate, maxJerk, degradedSpeed, mrmDecel };
    this.state = SafetyState.DISENGAGED;
    this.reason = 'startup';
    this.sensors = new Map(); // id -> last seen ms
    this.lastPlanner = 0;
    this.last = { steer: 0, accel: 0, t: 0 };
    this.listeners = new Set();
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  #set(state, reason) {
    if (state === this.state && reason === this.reason) return;
    const prev = this.state;
    this.state = state;
    this.reason = reason;
    for (const fn of this.listeners) fn({ state, prev, reason });
  }

  setCriticalSensors(ids) {
    this.cfg.criticalSensors = ids;
  }

  heartbeatSensor(id, now) {
    this.sensors.set(id, now);
  }

  health(now) {
    const stale = [];
    const missingCritical = [];
    for (const id of this.cfg.criticalSensors) {
      const t = this.sensors.get(id);
      if (t === undefined || now - t > this.cfg.sensorTimeoutMs) missingCritical.push(id);
    }
    for (const [id, t] of this.sensors) {
      if (now - t > this.cfg.sensorTimeoutMs && !this.cfg.criticalSensors.includes(id)) stale.push(id);
    }
    return { ok: missingCritical.length === 0, missingCritical, stale };
  }

  /** Request engagement. Returns {ok, reason}. */
  engage(now) {
    const h = this.health(now);
    if (!h.ok) return { ok: false, reason: `critical sensor offline: ${h.missingCritical.join(', ')}` };
    if (this.state === SafetyState.FAULT) return { ok: false, reason: 'fault latched — reset required' };
    this.#set(SafetyState.ENGAGED, 'engaged by driver');
    return { ok: true };
  }

  disengage(reason = 'driver request') {
    this.#set(SafetyState.DISENGAGED, reason);
  }

  /** Driver touched steering/brake/throttle. Always wins. */
  override(kind = 'driver input') {
    if (this.state !== SafetyState.DISENGAGED) this.#set(SafetyState.DISENGAGED, `override: ${kind}`);
  }

  resetFault() {
    if (this.state === SafetyState.FAULT) this.#set(SafetyState.DISENGAGED, 'fault reset');
  }

  get active() {
    return this.state === SafetyState.ENGAGED || this.state === SafetyState.DEGRADED || this.state === SafetyState.MRM;
  }

  /**
   * Filter a planner command. Call at the control rate.
   * @param {{steer:number, accel:number}|null} cmd planner output (null if the planner produced nothing)
   * @param {number} now ms
   * @param {number} speed current speed m/s
   * @returns {{steer:number, accel:number, state:string, reason:string, active:boolean}}
   */
  filter(cmd, now, speed) {
    const c = this.cfg;
    const dt = this.last.t ? clamp((now - this.last.t) / 1000, 0.001, 0.2) : 0.05;
    if (cmd) this.lastPlanner = now;

    if (this.active) {
      const h = this.health(now);
      const plannerAlive = now - this.lastPlanner < c.plannerTimeoutMs;
      if (!h.ok || !plannerAlive) {
        if (this.state !== SafetyState.MRM) this.#set(SafetyState.MRM, !h.ok ? `lost ${h.missingCritical.join(', ')}` : 'planner timeout');
      } else if (this.state === SafetyState.MRM) {
        // MRM is latched until stopped; then fault (human must acknowledge)
      } else if (h.stale.length) this.#set(SafetyState.DEGRADED, `stale: ${h.stale.join(', ')}`);
      else if (this.state === SafetyState.DEGRADED) this.#set(SafetyState.ENGAGED, 'sensors recovered');
    }

    let steer = 0;
    let accel = 0;
    switch (this.state) {
      case SafetyState.ENGAGED:
      case SafetyState.DEGRADED: {
        steer = cmd ? cmd.steer : this.last.steer;
        accel = cmd ? cmd.accel : -c.mrmDecel;
        if (this.state === SafetyState.DEGRADED && speed > c.degradedSpeed) accel = Math.min(accel, -1.0);
        break;
      }
      case SafetyState.MRM: {
        steer = cmd ? cmd.steer : this.last.steer * 0.9; // keep lane if we still can
        accel = -c.mrmDecel;
        if (speed < 0.1) this.#set(SafetyState.FAULT, `stopped after MRM (${this.reason})`);
        break;
      }
      case SafetyState.FAULT:
        steer = this.last.steer;
        accel = -c.mrmDecel; // hold the brake
        break;
      default:
        // DISENGAGED: pass nothing to the actuators
        this.last = { steer: 0, accel: 0, t: now };
        return { steer: 0, accel: 0, state: this.state, reason: this.reason, active: false };
    }

    // at a standstill the held brake is released immediately (no 2 s jerk-limited ramp up from -8 m/s²)
    if (speed < 0.2 && this.last.accel < -1) this.last.accel = -1;
    // rate limits — braking harder is never limited
    const maxDs = c.maxSteerRate * dt;
    steer = clamp(clamp(steer, -c.maxSteer, c.maxSteer), this.last.steer - maxDs, this.last.steer + maxDs);
    if (accel > this.last.accel) accel = Math.min(accel, this.last.accel + c.maxJerk * dt);
    this.last = { steer, accel, t: now };
    return { steer, accel, state: this.state, reason: this.reason, active: true };
  }
}
