import { haversine } from './geo.js';

/**
 * Privacy filters applied before a drive leaves the device.
 *
 *  - trimEnds: drop everything recorded within `radiusM` of where the drive
 *    started and ended (usually home and work). Frames and events in those
 *    stretches are dropped too, so nothing there can be recovered.
 *  - zones: extra circles ({lat, lon, radiusM}) the contributor never wants shared.
 *  - coarsenTime: shift the clock so only the time of day (to the minute) is kept.
 *
 * Faces and number plates are blurred by the ML pipeline (talos-ml privacy blur)
 * because that needs a detector; manifests record whether that has happened.
 */
export function applyPrivacy(manifest, records, { trimEndsM = 200, zones = [], coarsenTime = true } = {}) {
  const fixes = records.filter((r) => r.type === 'gps');
  if (!fixes.length) return { manifest, records, removed: 0 };
  const first = fixes[0];
  const last = fixes[fixes.length - 1];
  const inZone = (f) =>
    (trimEndsM > 0 && (haversine(first.lat, first.lon, f.lat, f.lon) < trimEndsM || haversine(last.lat, last.lon, f.lat, f.lon) < trimEndsM)) ||
    zones.some((z) => haversine(z.lat, z.lon, f.lat, f.lon) < z.radiusM);
  // contiguous private intervals (by time) from the GPS track
  const hidden = [];
  let start = null;
  for (let i = 0; i < fixes.length; i++) {
    const priv = inZone(fixes[i]);
    if (priv && start == null) start = i === 0 ? -Infinity : (fixes[i - 1].t + fixes[i].t) / 2;
    if (!priv && start != null) {
      hidden.push([start, (fixes[i - 1].t + fixes[i].t) / 2]);
      start = null;
    }
  }
  if (start != null) hidden.push([start, Infinity]);
  const isHidden = (t) => hidden.some(([a, b]) => t >= a && t < b);
  const kept = records.filter((r) => !isHidden(r.t));
  // re-zero time so the drive starts at t = 0
  const t0 = kept.length ? kept[0].t : 0;
  const out = kept.map((r) => ({ ...r, t: r.t - t0 }));
  const m = structuredClone(manifest);
  m.privacy = { ...m.privacy, trimmedM: Math.max(m.privacy?.trimmedM ?? 0, trimEndsM), zones: zones.length, removedRecords: records.length - kept.length };
  if (coarsenTime && m.createdAt) {
    const d = new Date(Date.parse(m.createdAt) + t0);
    d.setSeconds(0, 0);
    m.createdAt = d.toISOString();
  }
  // contributor handles are optional and never an e-mail address
  if (m.contributor?.email) delete m.contributor.email;
  return { manifest: m, records: out, removed: records.length - kept.length, hidden };
}
