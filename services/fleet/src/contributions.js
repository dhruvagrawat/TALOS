import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DriveLog } from '@talos/datalog';

/**
 * Community data contributions: drive logs (telemetry + dashcam) uploaded by
 * volunteers, the simulator and the phone app.
 *
 * Every upload is validated, scored (GPS/IMU/camera quality + calibration) and
 * de-duplicated by content hash. Accepted logs are what the ML pipeline
 * trains on (`talos-ml data pull`). Nothing is public by default: summaries
 * never include coordinates, only the region the contributor chose to declare.
 */
export class Contributions {
  constructor(dir, { maxBytes = 512 * 2 ** 20, perHour = 30 } = {}) {
    this.dir = dir ? path.join(dir, 'contributions') : null;
    this.maxBytes = maxBytes;
    this.perHour = perHour;
    this.list = [];
    this.byHash = new Map();
    this.rate = new Map(); // ip -> timestamps
    if (this.dir) {
      fs.mkdirSync(this.dir, { recursive: true });
      this.index = path.join(this.dir, 'index.jsonl');
      if (fs.existsSync(this.index)) {
        for (const line of fs.readFileSync(this.index, 'utf8').split('\n')) {
          if (!line.trim()) continue;
          try {
            this.#add(JSON.parse(line));
          } catch {
            /* skip a corrupt line */
          }
        }
      }
    }
  }

  #add(summary) {
    this.list.push(summary);
    this.byHash.set(summary.sha256, summary);
    if (!this.dir && this.list.length > 500) this.byHash.delete(this.list.shift().sha256);
  }

  /** sliding one-hour window per client */
  allow(ip) {
    const now = Date.now();
    if (this.rate.size > 10000) for (const [k, ts] of this.rate) if (now - ts[ts.length - 1] >= 3600e3) this.rate.delete(k);
    const recent = (this.rate.get(ip) ?? []).filter((t) => now - t < 3600e3);
    if (recent.length >= this.perHour) return false;
    recent.push(now);
    this.rate.set(ip, recent);
    return true;
  }

  async ingest(bytes) {
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const dup = this.byHash.get(sha256);
    if (dup) return { status: 200, body: { ...dup, duplicate: true } };
    let log;
    try {
      log = await DriveLog.fromZip(bytes, { maxBytes: this.maxBytes * 4 });
    } catch (err) {
      return { status: 422, body: { error: `not a valid TALOS drive log: ${err.message}` } };
    }
    const v = log.validate();
    if (!v.ok) return { status: 422, body: { error: 'drive log failed validation', problems: v.errors.slice(0, 20) } };
    log.finalize();
    const m = log.metrics;
    // the server never trusts the contributor's own stats: they are recomputed above
    const summary = {
      id: log.manifest.id,
      sha256,
      receivedAt: new Date().toISOString(),
      source: log.manifest.source?.kind,
      app: log.manifest.source?.app ?? null,
      region: { country: log.manifest.region?.country ?? null, city: log.manifest.region?.city ?? null },
      license: log.manifest.license,
      contributor: log.manifest.contributor?.handle ?? null,
      cameras: log.manifest.cameras.map((c) => ({ id: c.id, position: c.position, fov: c.fov, resolution: c.width ? `${c.width}x${c.height}` : null })),
      durationS: m.content.durationS,
      distanceM: m.content.distanceM,
      frames: log.manifest.stats.frames,
      score: m.score,
      grade: m.grade,
      accepted: m.accepted,
      breakdown: m.breakdown,
      events: m.driving.events,
      privacyTrimmedM: log.manifest.privacy?.trimmedM ?? 0,
      bytes: bytes.length,
    };
    if (this.byIdExists(summary.id)) summary.id = `${summary.id}-${sha256.slice(0, 8)}`;
    if (this.dir) {
      const dir = path.join(this.dir, summary.accepted ? 'accepted' : 'review');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${summary.id}.talos.zip`), bytes);
      fs.writeFileSync(path.join(dir, `${summary.id}.report.json`), JSON.stringify({ summary, metrics: m, warnings: v.warnings }, null, 2));
      fs.appendFileSync(this.index, JSON.stringify(summary) + '\n');
    }
    this.#add(summary);
    this.reports ??= new Map();
    this.reports.set(summary.id, { summary, metrics: m, warnings: v.warnings });
    return { status: 201, body: { ...summary, issues: m.issues } };
  }

  byIdExists(id) {
    return this.list.some((s) => s.id === id);
  }

  report(id) {
    if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) return null;
    if (this.reports?.has(id)) return this.reports.get(id);
    if (!this.dir) return null;
    for (const sub of ['accepted', 'review']) {
      const f = path.join(this.dir, sub, `${id}.report.json`);
      if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
    }
    return null;
  }

  stats() {
    const acc = this.list.filter((s) => s.accepted);
    const sum = (arr, k) => arr.reduce((a, s) => a + (s[k] ?? 0), 0);
    const by = (k) => this.list.reduce((o, s) => ((o[s[k] ?? 'unknown'] = (o[s[k] ?? 'unknown'] ?? 0) + 1), o), {});
    return {
      uploads: this.list.length,
      accepted: acc.length,
      hours: Math.round((sum(acc, 'durationS') / 3600) * 10) / 10,
      km: Math.round(sum(acc, 'distanceM') / 100) / 10,
      frames: sum(acc, 'frames'),
      contributors: new Set(this.list.map((s) => s.contributor).filter(Boolean)).size,
      bySource: by('source'),
      byGrade: by('grade'),
    };
  }
}
