import { LocalProjection } from '@talos/autopilot';

/**
 * Localisation: where is the vehicle, which way is it facing, how fast is it going?
 *
 *  sim   ground-truth-ish pose streamed by the simulator (with its own geo anchor)
 *  gnss  a phone's GPS + compass/IMU. The first fix becomes the local map origin.
 *
 * Roadmap: visual odometry from the front camera + IMU pre-integration, fused with
 * GNSS in an EKF, then map-matched to OSM lanes. The interface stays the same.
 */
export class Localization {
  constructor() {
    this.source = null;
    this.pose = null; // {x, y, yaw}
    this.speed = 0;
    this.updatedAt = 0;
    this.projection = null;
    this.fix = null;
  }

  setAnchor(lat, lon) {
    this.projection = new LocalProjection(lat, lon);
  }

  fromSim(pose, speed, now = Date.now()) {
    this.source = 'sim';
    this.pose = { x: pose.x, y: pose.y, yaw: pose.yaw };
    this.speed = speed;
    this.updatedAt = now;
  }

  fromGnss(sample, now = Date.now()) {
    if (this.source === 'sim') return; // simulator has priority
    if (!this.projection) this.setAnchor(sample.lat, sample.lon);
    const p = this.projection.toLocal(sample.lat, sample.lon);
    const prev = this.pose;
    let yaw = prev?.yaw ?? 0;
    if (sample.speed > 1 && Number.isFinite(sample.heading)) yaw = this.projection.headingToYaw(sample.heading);
    else if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) > 2) yaw = Math.atan2(p.y - prev.y, p.x - prev.x);
    this.source = 'gnss';
    this.pose = { x: p.x, y: p.y, yaw };
    this.speed = Number.isFinite(sample.speed) ? Math.max(0, sample.speed) : this.speed;
    this.fix = { lat: sample.lat, lon: sample.lon, accuracy: sample.accuracy };
    this.updatedAt = now;
  }

  latLon() {
    if (!this.pose || !this.projection) return null;
    return this.projection.toLatLon(this.pose.x, this.pose.y);
  }

  fresh(now = Date.now(), maxAge = 1500) {
    return this.pose && now - this.updatedAt < maxAge;
  }

  snapshot() {
    return {
      source: this.source,
      pose: this.pose,
      speed: this.speed,
      latLon: this.latLon(),
      heading: this.pose && this.projection ? this.projection.yawToHeading(this.pose.yaw) : null,
      ageMs: this.updatedAt ? Date.now() - this.updatedAt : null,
    };
  }
}
