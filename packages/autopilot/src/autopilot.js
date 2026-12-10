import { CameraModel } from './camera.js';
import { Tracker } from './tracker.js';
import { Planner } from './planner.js';
import { SafetySupervisor } from './safety.js';

/**
 * The complete driving brain behind one function call.
 *
 *   frames (detections per camera) + pose + speed
 *     -> Tracker  (cameras -> 3D world objects)
 *     -> Planner  (objects + route + lights -> steer/accel)
 *     -> SafetySupervisor (limits, watchdogs, overrides)
 *     -> actuator command
 *
 * The same class runs in the browser simulator (standalone mode) and inside
 * TALOS Core on the vehicle's edge computer — so what you test is what you drive.
 */
export class Autopilot {
  constructor({ cameras = [], planner = {}, safety = {}, criticalSensors } = {}) {
    this.cameras = new Map();
    this.tracker = new Tracker();
    this.planner = new Planner(planner);
    this.safety = new SafetySupervisor(safety);
    for (const c of cameras) this.addCamera(c);
    if (criticalSensors) this.safety.setCriticalSensors(criticalSensors);
    this.last = null;
  }

  addCamera(config) {
    const cam = config instanceof CameraModel ? config : new CameraModel(config);
    this.cameras.set(cam.id, cam);
    return cam;
  }

  removeCamera(id) {
    this.cameras.delete(id);
  }

  setRoute(path) {
    this.planner.setPath(path);
  }

  engage(now = Date.now()) {
    if (!this.planner.path) return { ok: false, reason: 'set a destination first' };
    return this.safety.engage(now);
  }

  disengage(reason) {
    this.safety.disengage(reason);
  }

  /**
   * @param {object} input
   * @param {number} input.t timestamp ms
   * @param {{x:number,y:number,yaw:number}} input.pose
   * @param {number} input.speed
   * @param {Record<string, object[]>} input.detections camera id -> detections
   * @param {string|null} [input.override] driver override kind, if any
   */
  tick({ t, pose, speed, detections = {}, override = null }) {
    if (override) this.safety.override(override);
    const frames = [];
    for (const [id, dets] of Object.entries(detections)) {
      const camera = this.cameras.get(id);
      if (!camera) continue;
      this.safety.heartbeatSensor(id, t);
      frames.push({ camera, detections: dets });
    }
    const { tracks, lights } = this.tracker.update(pose, frames, t);
    const plan = this.planner.step({ pose, speed, objects: tracks, lights });
    const command = this.safety.filter(plan, t, speed);
    if (plan.mode === 'ARRIVED' && this.safety.active && speed < 0.2) this.safety.disengage('arrived at destination');
    this.last = { t, plan, command, tracks, lights };
    return this.last;
  }
}
