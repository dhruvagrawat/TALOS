import type { LatLon } from './types';

const R = 6371008.8;
const rad = Math.PI / 180;

export function haversine(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** compass bearing a → b, degrees clockwise from north */
export function bearing(a: LatLon, b: LatLon): number {
  const y = Math.sin((b.lon - a.lon) * rad) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

/** move `d` metres from p on compass heading `hdg` (small distances) */
export function offset(p: LatLon, hdg: number, d: number): LatLon {
  const n = Math.cos(hdg * rad) * d;
  const e = Math.sin(hdg * rad) * d;
  return { lat: p.lat + n / 111320, lon: p.lon + e / (111320 * Math.cos(p.lat * rad)) };
}

export function validLatLon(p: any): p is LatLon {
  return !!p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && !(p.lat === 0 && p.lon === 0);
}

/** A polyline with cumulative distances, sampled by arc length. */
export class Polyline {
  readonly cum: number[] = [0];
  readonly pts: LatLon[];
  constructor(pts: LatLon[]) {
    this.pts = pts;
    for (let i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + haversine(pts[i - 1], pts[i]));
  }
  get length() {
    return this.cum[this.cum.length - 1];
  }
  at(s: number): { p: LatLon; heading: number } {
    const L = this.length;
    if (this.pts.length < 2 || L <= 0) return { p: this.pts[0], heading: 0 };
    s = Math.max(0, Math.min(L, s));
    let lo = 0;
    let hi = this.cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const a = this.pts[lo];
    const b = this.pts[hi];
    const f = (s - this.cum[lo]) / Math.max(1e-6, this.cum[hi] - this.cum[lo]);
    return { p: { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f }, heading: bearing(a, b) };
  }
  slice(from: number): LatLon[] {
    const out = [this.at(from).p];
    for (let i = 0; i < this.pts.length; i++) if (this.cum[i] > from) out.push(this.pts[i]);
    return out;
  }
}
