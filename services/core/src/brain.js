import { Autopilot as JsAutopilot, PlannerMode } from '@talos/autopilot';
import * as rustBrain from '@talos/brain';

/** Pick the brain engine: the Rust/WebAssembly build by default, the JS reference as fallback. */
function createAutopilot(engine, opts, log) {
  if (engine !== 'js') {
    if (rustBrain.available) return new rustBrain.Autopilot(opts);
    log?.warn?.(`Rust brain unavailable (${rustBrain.loadError?.message}); using the JavaScript engine`);
  }
  const ap = new JsAutopilot(opts);
  ap.engine = 'js';
  return ap;
}

/**
 * Brain — runs the control loop at a fixed rate and glues everything together:
 * sensors -> Autopilot (tracking, planning, safety) -> vehicle adapter,
 * plus ride bookkeeping for fleet reports.
 */
export class Brain {
  constructor({ hub, localization, router, vehicle, fleet, log, controlHz = 20, sensorTimeoutMs = 400, engine = 'rust', broadcast = () => {} }) {
    Object.assign(this, { hub, localization, router, vehicle, fleet, log, controlHz, broadcast });
    this.autopilot = createAutopilot(engine, { criticalSensors: [], safety: { sensorTimeoutMs } }, log);
    this.engine = this.autopilot.engine;
    this.route = null; // {path, geometry?, destination}
    this.ride = null;
    this.last = null;
    this.events = [];
    this.loopStats = { tickMs: 0, ticks: 0 };
    this.autopilot.safety.onChange(({ state, prev, reason }) => {
      this.#event('safety', `${prev} → ${state}: ${reason}`);
      if (prev !== 'DISENGAGED' && state === 'DISENGAGED') this.#onDisengage(reason);
    });
    this.timer = setInterval(() => this.tick(), 1000 / controlHz);
    this.timer.unref?.();
  }

  close() {
    clearInterval(this.timer);
  }

  /** Mirror connected cameras into the autopilot's camera models. */
  syncCameras() {
    const cams = this.hub.cameras();
    const ids = new Set(cams.map((c) => c.id));
    for (const id of [...this.autopilot.cameras.keys()]) if (!ids.has(id)) this.autopilot.removeCamera(id);
    for (const c of cams) {
      this.autopilot.addCamera({ id: c.id, width: c.width, height: c.height, fov: c.fov, mount: c.mount });
    }
    // every forward-facing camera is critical: losing all of them forces a minimal-risk stop
    const critical = cams.filter((c) => c.position === 'front').map((c) => c.id);
    this.autopilot.safety.setCriticalSensors(critical.length ? critical : ['<front camera>']);
  }

  /**
   * @param {{x:number,y:number}|{lat:number,lon:number}} dest
   */
  async setDestination(dest) {
    const loc = this.localization;
    if (!loc.pose) throw new Error('vehicle position unknown — connect the simulator or a phone with GPS first');
    let path;
    let geometry = null;
    let target = dest;
    if (dest.lat !== undefined) {
      if (!loc.projection) throw new Error('no geographic anchor yet');
      target = loc.projection.toLocal(dest.lat, dest.lon);
    }
    if (this.router.graph) {
      path = this.router.routeLocal(loc.pose, target);
    } else {
      const from = loc.latLon();
      const to = dest.lat !== undefined ? dest : loc.projection.toLatLon(dest.x, dest.y);
      const r = await this.router.routeOsrm(from, to, loc.projection);
      path = r.path;
      geometry = r.geometry;
    }
    if (!path) throw new Error('no route found');
    this.autopilot.setRoute(path);
    const pts = path.sample(4);
    if (!geometry && loc.projection) geometry = pts.map((p) => {
      const ll = loc.projection.toLatLon(p.x, p.y);
      return [ll.lat, ll.lon];
    });
    this.route = { path, points: pts, geometry, destination: target, lengthM: path.length };
    this.vehicle.sendRaw?.('route', { points: pts.map((p) => [round2(p.x), round2(p.y)]), length: path.length });
    this.#event('route', `route set: ${(path.length / 1000).toFixed(2)} km`);
    this.#startRide();
    return this.route;
  }

  engage() {
    // an adapter whose actuation path is down can't carry out a single command, let alone a
    // minimal-risk stop: never engage on it
    if (this.vehicle.connected === false) {
      const res = { ok: false, reason: `vehicle not connected (${this.vehicle.name} adapter)` };
      this.#event('engage-refused', res.reason);
      return res;
    }
    const res = this.autopilot.engage(Date.now());
    if (!res.ok) this.#event('engage-refused', res.reason);
    else this.#startRide();
    return res;
  }

  disengage(reason = 'driver request') {
    this.autopilot.disengage(reason);
  }

  override(kind) {
    this.autopilot.safety.override(kind);
  }

  tick() {
    const started = performance.now();
    const now = Date.now();
    if (this.autopilot.safety.active && this.vehicle.connected === false) {
      // the actuation path dropped while engaged: TALOS can no longer steer or brake, so hand
      // control back at once and say why (the driver app and Android app alert on this)
      this.autopilot.disengage(`vehicle link lost (${this.vehicle.name} adapter)`);
      this.#event('vehicle-lost', `vehicle adapter ${this.vehicle.name} disconnected while engaged`);
    }
    const loc = this.localization;
    if (!loc.fresh(now)) {
      // no pose -> nothing to plan; still run the supervisor so watchdogs fire
      const cmd = this.autopilot.safety.filter(null, now, loc.speed);
      if (cmd.active) this.vehicle.send(cmd);
      return;
    }
    const detections = {};
    for (const cam of this.hub.cameras()) {
      if (!this.autopilot.cameras.has(cam.id)) continue;
      const fresh = cam.stats.lastFrameAt && now - cam.stats.lastFrameAt < this.autopilot.safety.cfg.sensorTimeoutMs;
      if (!fresh) continue;
      const d = cam.detections;
      detections[cam.id] = d && now - d.t < this.autopilot.safety.cfg.sensorTimeoutMs ? d.list : [];
    }
    const out = this.autopilot.tick({ t: now, pose: loc.pose, speed: loc.speed, detections });
    this.last = out;
    const plan = out.plan;
    this.vehicle.send(out.command, {
      plan: {
        mode: plan.mode,
        targetSpeed: plan.targetSpeed,
        remaining: plan.remaining,
        lead: plan.lead,
        signal: plan.signal,
        aeb: plan.aeb,
      },
      tracks: out.tracks.slice(0, 40).map((t) => ({ id: t.id, cls: t.cls, x: round2(t.x), y: round2(t.y), vx: round2(t.vx), vy: round2(t.vy) })),
    });
    this.#accountRide(out, now);
    this.loopStats.tickMs = this.loopStats.tickMs * 0.9 + (performance.now() - started) * 0.1;
    this.loopStats.ticks++;
  }

  // ---------------------------------------------------------------- ride log
  #startRide() {
    if (this.ride && !this.ride.endedAt) return;
    this.ride = {
      id: `ride-${Date.now().toString(36)}`,
      startedAt: Date.now(),
      distanceM: 0,
      maxSpeed: 0,
      engagedM: 0,
      modeTime: {},
      disengagements: [],
      events: [],
      lastPose: this.localization.pose ? { ...this.localization.pose } : null,
      lastT: Date.now(),
      from: this.localization.latLon(),
    };
  }

  #accountRide(out, now) {
    const r = this.ride;
    if (!r) return;
    const p = this.localization.pose;
    if (r.lastPose) {
      const d = Math.hypot(p.x - r.lastPose.x, p.y - r.lastPose.y);
      if (d < 20) {
        r.distanceM += d;
        if (out.command.active) r.engagedM += d;
      }
    }
    r.lastPose = { ...p };
    r.maxSpeed = Math.max(r.maxSpeed, this.localization.speed);
    const dt = (now - r.lastT) / 1000;
    r.lastT = now;
    if (out.command.active) r.modeTime[out.plan.mode] = (r.modeTime[out.plan.mode] ?? 0) + dt;
    if (out.plan.mode === PlannerMode.AEB && (!r.lastAeb || now - r.lastAeb > 3000)) {
      r.lastAeb = now;
      const ll = this.localization.latLon();
      const ev = { type: 'hard-brake', t: now, at: ll, detail: out.plan.aeb };
      r.events.push(ev);
      this.#event('aeb', `emergency braking for ${out.plan.aeb?.cls ?? 'obstacle'} (TTC ${out.plan.aeb?.ttc?.toFixed(1)} s)`);
    }
    if (out.plan.mode === PlannerMode.ARRIVED && !r.arrived) {
      r.arrived = true;
      this.#event('arrived', 'arrived at destination');
    }
  }

  #onDisengage(reason) {
    const r = this.ride;
    if (!r) return;
    if (!/arrived/.test(reason)) r.disengagements.push({ t: Date.now(), reason, at: this.localization.latLon() });
    this.finishRide();
  }

  finishRide() {
    const r = this.ride;
    if (!r || r.endedAt) return null;
    r.endedAt = Date.now();
    const report = {
      kind: 'ride',
      id: r.id,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      durationS: Math.round((r.endedAt - r.startedAt) / 1000),
      distanceM: Math.round(r.distanceM),
      engagedM: Math.round(r.engagedM),
      maxSpeed: Math.round(r.maxSpeed * 10) / 10,
      modeTime: Object.fromEntries(Object.entries(r.modeTime).map(([k, v]) => [k, Math.round(v * 10) / 10])),
      disengagements: r.disengagements,
      events: r.events,
      from: r.from,
      to: this.localization.latLon(),
      sensors: this.hub.snapshot().map((s) => ({ id: s.id, source: s.source, position: s.position, fps: s.stats.fps })),
      localization: this.localization.source,
    };
    if (report.distanceM > 5 || report.events.length || report.disengagements.length) this.fleet.enqueue(report);
    this.ride = null;
    return report;
  }

  /** @param {{hazard?:string, note?:string, at?:{lat:number,lon:number}}} r */
  reportHazard({ hazard = 'other', note = '', at } = {}) {
    const where = at && Number.isFinite(at.lat) && Number.isFinite(at.lon) ? at : this.localization.latLon();
    if (!where) throw new Error('no position for hazard report');
    const report = { kind: 'hazard', type: String(hazard).slice(0, 32), note: String(note).slice(0, 280), at: where, t: Date.now() };
    this.fleet.enqueue(report);
    this.ride?.events.push({ type: report.type, t: report.t, at: where });
    this.#event('hazard', `reported ${report.type}`);
    return report;
  }

  #event(type, message) {
    const ev = { t: Date.now(), type, message };
    this.events.push(ev);
    if (this.events.length > 50) this.events.shift();
    this.log.info(`${type}: ${message}`);
    this.broadcast({ type: 'event', event: ev });
  }

  snapshot() {
    const out = this.last;
    const plan = out?.plan;
    return {
      safety: { state: this.autopilot.safety.state, reason: this.autopilot.safety.reason, health: this.autopilot.safety.health(Date.now()) },
      plan: plan
        ? { mode: plan.mode, targetSpeed: plan.targetSpeed, remaining: plan.remaining, lead: plan.lead, signal: plan.signal, aeb: plan.aeb, lateralError: plan.lateralError }
        : null,
      command: out ? { steer: out.command.steer, accel: out.command.accel, active: out.command.active } : null,
      tracks: (out?.tracks ?? []).slice(0, 40).map((t) => ({ id: t.id, cls: t.cls, x: round2(t.x), y: round2(t.y), vx: round2(t.vx), vy: round2(t.vy) })),
      route: this.route ? { lengthM: Math.round(this.route.lengthM), geometry: this.route.geometry, destination: this.route.destination } : null,
      ride: this.ride ? { id: this.ride.id, distanceM: Math.round(this.ride.distanceM), durationS: Math.round((Date.now() - this.ride.startedAt) / 1000) } : null,
      loop: { hz: this.controlHz, tickMs: Math.round(this.loopStats.tickMs * 100) / 100, engine: this.engine },
      events: this.events.slice(-12),
    };
  }
}

const round2 = (v) => Math.round(v * 100) / 100;
