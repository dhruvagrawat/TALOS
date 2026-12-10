import { DEG } from './geometry.js';

/**
 * Pinhole camera model + monocular ranging.
 *
 * Any camera (phone, dashcam, GoPro, IP cam) is described by where it is mounted
 * and its horizontal field of view. That is all TALOS needs to turn 2D detections
 * into 3D positions on the road — no lidar, no stereo rig.
 *
 * Camera frame: forward, right, down.  Vehicle/ego frame: x forward, y right, z up.
 */
export class CameraModel {
  /**
   * @param {object} o
   * @param {string} o.id
   * @param {number} o.width   image width in px
   * @param {number} o.height  image height in px
   * @param {number} o.fov     horizontal field of view, degrees
   * @param {{x:number,y:number,z:number,yaw:number,pitch:number}} o.mount
   *        position in metres (ego frame), yaw/pitch in degrees (yaw + = right, pitch + = down)
   */
  constructor({ id, width, height, fov, mount }) {
    this.id = id;
    this.width = width;
    this.height = height;
    this.fov = fov;
    this.mount = { x: 0, y: 0, z: 1.3, yaw: 0, pitch: 0, ...mount };
    this.fx = width / 2 / Math.tan((fov * DEG) / 2);
    this.fy = this.fx;
    this.cx = width / 2;
    this.cy = height / 2;
    this._yaw = this.mount.yaw * DEG;
    this._pitch = this.mount.pitch * DEG;
  }

  /** Unit-less ray (ego frame: forward, right, down-positive) through pixel (u, v). */
  rayEgo(u, v) {
    const xn = (u - this.cx) / this.fx;
    const yn = (v - this.cy) / this.fy;
    const cp = Math.cos(this._pitch);
    const sp = Math.sin(this._pitch);
    // pitch about the right axis
    const F = cp - yn * sp;
    const R = xn;
    const D = sp + yn * cp;
    // yaw about the down axis (+ = to the right)
    const cy = Math.cos(this._yaw);
    const sy = Math.sin(this._yaw);
    return { f: F * cy - R * sy, r: F * sy + R * cy, d: D };
  }

  /** Project an ego-frame point (x fwd, y right, z up) into pixels. Returns null if behind camera. */
  project(x, y, z) {
    // translate to camera origin, then inverse yaw, inverse pitch
    const dx = x - this.mount.x;
    const dy = y - this.mount.y;
    const dz = this.mount.z - z; // down-positive
    const cy = Math.cos(this._yaw);
    const sy = Math.sin(this._yaw);
    const F = dx * cy + dy * sy;
    const R = -dx * sy + dy * cy;
    const cp = Math.cos(this._pitch);
    const sp = Math.sin(this._pitch);
    const f = F * cp + dz * sp;
    const d = -F * sp + dz * cp;
    if (f <= 0.1) return null;
    return { u: this.cx + (R / f) * this.fx, v: this.cy + (d / f) * this.fy, depth: f };
  }

  /**
   * Estimate where a detection sits on the road, in the ego frame.
   * Uses the flat-ground assumption on the bottom edge of the box (very accurate
   * for cars/pedestrians at urban ranges); falls back to known-object-height when
   * the box bottom is clipped by the image border or the ray never hits the ground.
   *
   * @param {{bbox:[number,number,number,number], cls:string}} det  bbox = [x, y, w, h] in px
   * @returns {{x:number,y:number,range:number,method:string}|null}
   */
  locate(det) {
    const [bx, by, bw, bh] = det.bbox;
    const u = bx + bw / 2;
    const bottom = by + bh;
    const clippedBottom = bottom >= this.height - 2;
    const ray = this.rayEgo(u, bottom);
    if (!clippedBottom && ray.d > 0.004) {
      const t = this.mount.z / ray.d;
      const x = this.mount.x + ray.f * t;
      const y = this.mount.y + ray.r * t;
      const range = Math.hypot(x, y);
      if (range < 150) return { x, y, range, method: 'ground-plane' };
    }
    const H = OBJECT_HEIGHTS[det.cls] ?? 1.5;
    if (bh < 2) return null;
    // depth along the optical axis; rayEgo() returns the rotated (1, xn, yn) vector,
    // so scaling it by depth gives the 3D point directly.
    const depth = (this.fy * H) / bh;
    const mid = this.rayEgo(u, by + bh / 2);
    const x = this.mount.x + mid.f * depth;
    const y = this.mount.y + mid.r * depth;
    return { x, y, range: Math.hypot(x, y), method: 'object-height' };
  }
}

/** Typical real-world heights (m) used for monocular ranging fallback. */
export const OBJECT_HEIGHTS = {
  car: 1.5,
  truck: 3.2,
  bus: 3.2,
  person: 1.7,
  bicycle: 1.6,
  motorcycle: 1.5,
  traffic_light: 1.0,
  stop_sign: 0.75,
};

/** Typical footprint lengths (m) — used to compute bumper-to-bumper gaps. */
export const OBJECT_LENGTHS = {
  car: 4.5,
  truck: 8,
  bus: 11,
  person: 0.6,
  bicycle: 1.8,
  motorcycle: 2.1,
};
