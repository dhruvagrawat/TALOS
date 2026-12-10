import fs from 'node:fs';
import path from 'node:path';

/**
 * Append-only JSONL storage + in-memory indexes.
 * Good for a single fleet node with thousands of vehicles; swap for Postgres/PostGIS
 * (schema in docs/FLEET.md) when you outgrow it — the HTTP API does not change.
 */
export class Store {
  constructor(dir) {
    this.dir = dir;
    this.rides = [];
    this.hazards = new Map(); // cell -> aggregated hazard
    if (dir) {
      fs.mkdirSync(dir, { recursive: true });
      this.file = path.join(dir, 'reports.jsonl');
      if (fs.existsSync(this.file)) {
        for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
          if (!line.trim()) continue;
          try {
            this.#index(JSON.parse(line));
          } catch {
            /* skip corrupt line */
          }
        }
      }
    }
  }

  add(report) {
    const rec = { ...report, receivedAt: Date.now() };
    if (this.file) fs.appendFileSync(this.file, JSON.stringify(rec) + '\n');
    this.#index(rec);
    return rec;
  }

  #index(rec) {
    if (rec.kind === 'ride') {
      this.rides.push(rec);
      if (this.rides.length > 10000) this.rides.shift();
      for (const ev of rec.events ?? []) if (ev.at) this.#hazard(ev.type, ev.at, rec.receivedAt, rec.vehicleId);
      for (const d of rec.disengagements ?? []) if (d.at) this.#hazard('disengagement', d.at, rec.receivedAt, rec.vehicleId);
    } else if (rec.kind === 'hazard' && rec.at) {
      this.#hazard(rec.type, rec.at, rec.receivedAt, rec.vehicleId, rec.note);
    }
  }

  /** Hazards are clustered on a ~50 m grid so repeated reports raise confidence instead of duplicating. */
  #hazard(type, at, t, vehicleId, note) {
    const cell = `${type}:${Math.round(at.lat / 0.0005)}:${Math.round(at.lon / 0.0005)}`;
    const h = this.hazards.get(cell) ?? { id: cell, type, lat: at.lat, lon: at.lon, count: 0, vehicles: new Set(), firstSeen: t, lastSeen: t, notes: [] };
    h.lat = (h.lat * h.count + at.lat) / (h.count + 1);
    h.lon = (h.lon * h.count + at.lon) / (h.count + 1);
    h.count++;
    h.lastSeen = Math.max(h.lastSeen, t);
    if (vehicleId) h.vehicles.add(vehicleId);
    if (note) h.notes = [...h.notes.slice(-4), note];
    this.hazards.set(cell, h);
  }

  queryHazards({ bbox, maxAgeDays = 30 } = {}) {
    const cutoff = Date.now() - maxAgeDays * 86400e3;
    const out = [];
    for (const h of this.hazards.values()) {
      if (h.lastSeen < cutoff) continue;
      if (bbox && !(h.lat >= bbox[1] && h.lat <= bbox[3] && h.lon >= bbox[0] && h.lon <= bbox[2])) continue;
      // confidence grows with independent reporters and decays with age
      const ageDays = (Date.now() - h.lastSeen) / 86400e3;
      const confidence = Math.min(1, (0.35 + 0.25 * h.vehicles.size + 0.05 * h.count) * Math.exp(-ageDays / 10));
      out.push({ id: h.id, type: h.type, lat: h.lat, lon: h.lon, count: h.count, vehicles: h.vehicles.size, lastSeen: h.lastSeen, confidence: Math.round(confidence * 100) / 100, notes: h.notes });
    }
    return out.sort((a, b) => b.confidence - a.confidence);
  }

  stats() {
    const rides = this.rides;
    const km = rides.reduce((a, r) => a + (r.distanceM ?? 0), 0) / 1000;
    const engagedKm = rides.reduce((a, r) => a + (r.engagedM ?? 0), 0) / 1000;
    const dis = rides.reduce((a, r) => a + (r.disengagements?.length ?? 0), 0);
    return {
      rides: rides.length,
      vehicles: new Set(rides.map((r) => r.vehicleId)).size,
      km: Math.round(km * 10) / 10,
      engagedKm: Math.round(engagedKm * 10) / 10,
      disengagements: dis,
      kmPerDisengagement: dis ? Math.round((engagedKm / dis) * 10) / 10 : null,
      hazards: this.hazards.size,
    };
  }
}
