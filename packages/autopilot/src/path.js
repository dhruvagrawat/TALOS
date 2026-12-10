import { clamp, wrapAngle } from './geometry.js';

/**
 * A drivable polyline with arc-length parameterisation.
 * Used for routes (lane centre lines) — supports projection of arbitrary points,
 * look-ahead queries and curvature estimates.
 */
export class Path {
  /** @param {{x:number,y:number}[]} points */
  constructor(points) {
    const pts = [];
    for (const p of points) {
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1e-3) pts.push({ x: p.x, y: p.y });
    }
    if (pts.length < 2) throw new Error('Path needs at least two distinct points');
    this.points = pts;
    this.s = new Float64Array(pts.length);
    for (let i = 1; i < pts.length; i++) {
      this.s[i] = this.s[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    }
    this.length = this.s[pts.length - 1];
    /** Extra annotations (stop lines, intersections) keyed by arc length. */
    this.events = [];
  }

  /** Segment index containing arc length s. */
  indexAt(s) {
    s = clamp(s, 0, this.length);
    let lo = 0;
    let hi = this.points.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.s[mid] <= s) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  pointAt(s) {
    const i = this.indexAt(s);
    const a = this.points[i];
    const b = this.points[i + 1];
    const seg = this.s[i + 1] - this.s[i];
    const t = seg > 0 ? clamp((s - this.s[i]) / seg, 0, 1) : 0;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }

  headingAt(s) {
    const i = this.indexAt(s);
    const a = this.points[i];
    const b = this.points[i + 1];
    return Math.atan2(b.y - a.y, b.x - a.x);
  }

  /** Mean curvature (1/m) over the window [s, s+ds]. */
  curvatureAt(s, ds = 4) {
    const h0 = this.headingAt(s);
    const h1 = this.headingAt(Math.min(this.length, s + ds));
    return Math.abs(wrapAngle(h1 - h0)) / ds;
  }

  /**
   * Project a point onto the path.
   * @param {number} x
   * @param {number} y
   * @param {number} [hint] previous segment index — searches a window around it (O(1) per tick)
   * @returns {{s:number, index:number, lateral:number, heading:number, x:number, y:number, distance:number}}
   *   lateral is signed: positive = point is to the RIGHT of the path direction.
   */
  project(x, y, hint) {
    const n = this.points.length - 1;
    let from = 0;
    let to = n - 1;
    if (hint !== undefined && hint !== null) {
      from = Math.max(0, hint - 8);
      to = Math.min(n - 1, hint + 40);
    }
    let best = null;
    for (let i = from; i <= to; i++) {
      const a = this.points[i];
      const b = this.points[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / len2, 0, 1);
      const px = a.x + dx * t;
      const py = a.y + dy * t;
      const d2 = (x - px) ** 2 + (y - py) ** 2;
      if (!best || d2 < best.d2) best = { d2, i, t, px, py, dx, dy };
    }
    const len = Math.hypot(best.dx, best.dy);
    // right normal of direction (dx,dy) is (-dy, dx)
    const lateral = ((x - best.px) * -best.dy + (y - best.py) * best.dx) / len;
    return {
      s: this.s[best.i] + len * best.t,
      index: best.i,
      lateral,
      heading: Math.atan2(best.dy, best.dx),
      x: best.px,
      y: best.py,
      distance: Math.sqrt(best.d2),
    };
  }

  /** Evenly resampled copy (useful for rendering). */
  sample(step = 2) {
    const out = [];
    for (let s = 0; s < this.length; s += step) out.push(this.pointAt(s));
    out.push(this.pointAt(this.length));
    return out;
  }
}
