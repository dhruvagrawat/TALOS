import { createManifest, validateManifest, validateRecord, FORMAT } from './schema.js';
import { writeZip, readZip } from './zip.js';
import { computeMetrics } from './metrics.js';
import { applyPrivacy } from './privacy.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

/**
 * One drive: manifest + telemetry records + attached files (frames, video).
 * Use `DriveLog.recorder()` while driving, `DriveLog.fromZip()` to read one.
 */
export class DriveLog {
  constructor(manifest = createManifest(), records = [], files = new Map()) {
    this.manifest = manifest;
    this.records = records;
    this.files = files; // name → Uint8Array
  }

  /**
   * Live recorder. `now` defaults to performance.now(); every record's `t` is
   * relative to the moment recording started, so clocks never leak.
   */
  static recorder(manifestInit = {}, { now = () => (globalThis.performance ?? Date).now(), maxRecords = 2_000_000, maxBytes = 1.5 * 2 ** 30 } = {}) {
    const log = new DriveLog(createManifest(manifestInit));
    const t0 = now();
    let bytes = 0;
    const counters = new Map();
    const rec = {
      log,
      get elapsedMs() {
        return now() - t0;
      },
      get bytes() {
        return bytes;
      },
      full: false,
      push(type, data = {}) {
        if (rec.full) return false;
        if (log.records.length >= maxRecords) {
          rec.full = true;
          return false;
        }
        log.records.push({ t: Math.max(0, Math.round((now() - t0) * 10) / 10), type, ...data });
        return true;
      },
      /** attach one encoded camera frame (JPEG/WebP bytes) */
      frame(camera, data, extra = {}, ext = 'jpg') {
        if (rec.full) return false;
        if (bytes + data.length > maxBytes) {
          rec.full = true;
          return false;
        }
        const index = counters.get(camera) ?? 0;
        counters.set(camera, index + 1);
        const file = `frames/${camera}/${String(index).padStart(6, '0')}.${ext}`;
        log.files.set(file, data);
        bytes += data.length;
        return rec.push('frame', { camera, index, file, ...extra });
      },
      event(kind, message, extra = {}) {
        return rec.push('event', { kind, message, ...extra });
      },
      finish() {
        log.finalize();
        return log;
      },
    };
    return rec;
  }

  /** sort, and fill manifest.stats with the quality/calibration metrics */
  finalize() {
    this.records.sort((a, b) => a.t - b.t);
    this.metrics = computeMetrics(this.manifest, this.records);
    this.manifest.stats = {
      durationS: this.metrics.content.durationS,
      distanceM: this.metrics.content.distanceM,
      score: this.metrics.score,
      grade: this.metrics.grade,
      frames: this.records.filter((r) => r.type === 'frame').length,
      records: this.records.length,
    };
    return this;
  }

  /** Full validation: manifest, every record, referenced files. */
  validate({ maxRecordErrors = 20 } = {}) {
    const problems = validateManifest(this.manifest);
    let lastT = -Infinity;
    let bad = 0;
    for (let i = 0; i < this.records.length; i++) {
      const r = this.records[i];
      const e = validateRecord(r);
      if (e && bad++ < maxRecordErrors) problems.push({ level: 'error', path: `telemetry[${i}]`, message: e });
      if (r.t < lastT && bad++ < maxRecordErrors) problems.push({ level: 'error', path: `telemetry[${i}]`, message: `time goes backwards (${r.t} < ${lastT})` });
      lastT = Math.max(lastT, r.t);
      if (r.type === 'frame' && r.file && !this.files.has(r.file) && !this.manifest.cameras?.some((c) => c.video) && bad++ < maxRecordErrors)
        problems.push({ level: 'error', path: `telemetry[${i}]`, message: `frame file ${r.file} is missing from the archive` });
    }
    if (bad > maxRecordErrors) problems.push({ level: 'error', path: 'telemetry', message: `${bad - maxRecordErrors} more record errors` });
    if (!this.records.length) problems.push({ level: 'error', path: 'telemetry', message: 'no telemetry records' });
    const errors = problems.filter((p) => p.level === 'error');
    return { ok: errors.length === 0, errors, warnings: problems.filter((p) => p.level !== 'error') };
  }

  privacy(opts) {
    const { manifest, records, removed } = applyPrivacy(this.manifest, this.records, opts);
    const keep = new Set(records.filter((r) => r.type === 'frame').map((r) => r.file));
    const files = new Map([...this.files].filter(([name]) => !name.startsWith('frames/') || keep.has(name)));
    const out = new DriveLog(manifest, records, files);
    out.removed = removed;
    return out.finalize();
  }

  toNDJSON() {
    return this.records.map((r) => JSON.stringify(r)).join('\n') + '\n';
  }

  toZip() {
    if (!this.metrics) this.finalize();
    return writeZip([
      { name: 'manifest.json', data: JSON.stringify(this.manifest, null, 2) },
      { name: 'telemetry.ndjson', data: this.toNDJSON() },
      ...[...this.files].map(([name, data]) => ({ name, data })),
    ]);
  }

  static parseNDJSON(text) {
    const out = [];
    let line = 0;
    for (const l of text.split('\n')) {
      line++;
      if (!l.trim()) continue;
      try {
        out.push(JSON.parse(l));
      } catch {
        throw new Error(`telemetry.ndjson line ${line} is not valid JSON`);
      }
    }
    return out;
  }

  static async fromZip(bytes, opts = {}) {
    const files = await readZip(bytes, opts);
    const man = files.get('manifest.json');
    const tel = files.get('telemetry.ndjson');
    if (!man) throw new Error('archive has no manifest.json');
    if (!tel) throw new Error('archive has no telemetry.ndjson');
    let manifest;
    try {
      manifest = JSON.parse(dec.decode(man));
    } catch {
      throw new Error('manifest.json is not valid JSON');
    }
    if (manifest.format !== FORMAT) throw new Error(`not a TALOS drive log (format "${manifest.format}")`);
    const records = DriveLog.parseNDJSON(dec.decode(tel));
    files.delete('manifest.json');
    files.delete('telemetry.ndjson');
    return new DriveLog(manifest, records, files);
  }
}

export { enc as textEncoder };
