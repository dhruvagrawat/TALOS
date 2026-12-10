/**
 * Coordinate conventions used across TALOS
 * ----------------------------------------
 * World frame (local metric map):  x, y in metres, yaw in radians.
 *   heading vector  = ( cos(yaw), sin(yaw) )
 *   right-hand side = (-sin(yaw), cos(yaw))
 * Ego frame (vehicle):  x forward, y to the RIGHT, z up.
 * Positive steering turns towards +y (right) — consistent with the bicycle model
 * yaw_rate = v / L * tan(steer).
 */

export const DEG = Math.PI / 180;

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const hypot = Math.hypot;

/** World point -> ego frame (x forward, y right). */
export function toEgo(pose, x, y) {
  const dx = x - pose.x;
  const dy = y - pose.y;
  const c = Math.cos(pose.yaw);
  const s = Math.sin(pose.yaw);
  return { x: dx * c + dy * s, y: -dx * s + dy * c };
}

/** Ego frame point -> world. */
export function toWorld(pose, ex, ey) {
  const c = Math.cos(pose.yaw);
  const s = Math.sin(pose.yaw);
  return { x: pose.x + ex * c - ey * s, y: pose.y + ex * s + ey * c };
}

/** Rotate a world-frame vector into the ego frame. */
export function vecToEgo(yaw, vx, vy) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: vx * c + vy * s, y: -vx * s + vy * c };
}

/** Kinematic bicycle model step. Mutates and returns `state` {x,y,yaw,v}. */
export function bicycleStep(state, steer, accel, dt, wheelbase = 2.7) {
  state.v = Math.max(0, state.v + accel * dt);
  state.yaw = wrapAngle(state.yaw + (state.v / wheelbase) * Math.tan(steer) * dt);
  state.x += state.v * Math.cos(state.yaw) * dt;
  state.y += state.v * Math.sin(state.yaw) * dt;
  return state;
}

/** Equirectangular projection good to a few cm over a city-sized area. */
export class LocalProjection {
  constructor(lat0, lon0) {
    this.lat0 = lat0;
    this.lon0 = lon0;
    this.mPerDegLat = 111320;
    this.mPerDegLon = 111320 * Math.cos(lat0 * DEG);
  }
  /** lat/lon -> local metres. x = east, y = SOUTH (so that +yaw is clockwise on a north-up map,
   *  matching the right-handed 3D world where y is up and z points south). */
  toLocal(lat, lon) {
    return { x: (lon - this.lon0) * this.mPerDegLon, y: -(lat - this.lat0) * this.mPerDegLat };
  }
  toLatLon(x, y) {
    return { lat: this.lat0 - y / this.mPerDegLat, lon: this.lon0 + x / this.mPerDegLon };
  }
  /** Compass heading (deg, 0 = north, clockwise) -> world yaw. */
  headingToYaw(headingDeg) {
    // north = (0,-1) -> yaw -90°, east = (1,0) -> yaw 0°
    return wrapAngle((headingDeg - 90) * DEG);
  }
  yawToHeading(yaw) {
    return ((yaw / DEG + 90) % 360 + 360) % 360;
  }
}
