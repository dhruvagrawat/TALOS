import { computeMetrics, createManifest, DriveLog, type Metrics, type Record as TRecord } from '@talos/datalog';
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths, UploadType } from 'expo-file-system';
import * as Location from 'expo-location';
import { Accelerometer, Gyroscope } from 'expo-sensors';
import { Platform } from 'react-native';
import type { Settings } from './settings';

/**
 * Phone drive recorder → TALOS Drive Log (docs/DATA_FORMAT.md).
 *
 * GPS at 1 Hz (whatever the phone gives), accelerometer + gyroscope at 50 Hz,
 * markers and hazard events. The output is the same .talos.zip the simulator,
 * dashcam importer and fleet server use, scored by the same computeMetrics().
 *
 * Edge cases:
 *  - Crash or OS kill mid-drive: records are journalled to disk every 3 s;
 *    the next launch offers to finish the drive from the journal.
 *  - Mock-location apps: mocked fixes are dropped and counted, and the drive
 *    is flagged in the manifest notes.
 *  - Phone reports speed −1/heading −1 or null: those fields are left out.
 *  - Duplicate fixes (same timestamp) are dropped.
 *  - Too short after the privacy trim: saved locally but marked not shareable.
 *  - Memory: hard cap of 1.2 M records (~6.5 h at 50 Hz); recording stops
 *    cleanly with a warning instead of running the phone out of memory.
 *  - Expo Go cannot record in the background: keep the app open and the
 *    screen on (the Record screen keeps it awake).
 */

export const APP_ID = 'talos-mobile 0.1.0';
const MAX_RECORDS = 1_200_000;
const IMU_INTERVAL_MS = 20;
const G = 9.80665;

export interface Calibration {
  ok: boolean;
  samples: number;
  /** mean gravity vector in the device frame, m/s² */
  gravity: [number, number, number];
  /** |g| error vs 9.81, percent */
  gravityErrPct: number;
  /** accelerometer noise while parked, m/s² RMS */
  noise: number;
  /** tilt of the phone from upright portrait, degrees */
  pitch: number;
  roll: number;
  message: string;
}

export interface LiveStats {
  elapsedMs: number;
  records: number;
  gpsFixes: number;
  imuSamples: number;
  imuHz: number;
  lastFix: { lat: number; lon: number; acc?: number; speed?: number; heading?: number } | null;
  accuracyM: number | null;
  distanceM: number;
  speed: number | null;
  mockedFixes: number;
  metrics: Metrics | null;
  full: boolean;
  warnings: string[];
}

export interface DriveSummary {
  id: string;
  createdAt: string;
  durationS: number;
  distanceM: number;
  score: number;
  grade: string;
  accepted: boolean;
  bytes: number;
  shareable: boolean;
  reason?: string;
  trimmedM: number;
  events: number;
  upload?: { status: number; at: string; message: string; grade?: string; accepted?: boolean; duplicate?: boolean };
}

const drivesDir = () => {
  const d = new Directory(Paths.document, 'drives');
  if (!d.exists) d.create({ intermediates: true });
  return d;
};

function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const r = Math.PI / 180;
  const s = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 12742017.6 * Math.asin(Math.min(1, Math.sqrt(s)));
}

export async function sensorsAvailable() {
  const [acc, gyro] = await Promise.all([Accelerometer.isAvailableAsync().catch(() => false), Gyroscope.isAvailableAsync().catch(() => false)]);
  return { acc, gyro };
}

/** Park the car, put the phone in its mount, and call this for a few seconds. */
export async function calibrate(seconds = 4): Promise<Calibration> {
  const { acc } = await sensorsAvailable();
  if (!acc) return { ok: false, samples: 0, gravity: [0, 0, 0], gravityErrPct: 0, noise: 0, pitch: 0, roll: 0, message: 'This phone has no accelerometer.' };
  const xs: number[][] = [];
  Accelerometer.setUpdateInterval(IMU_INTERVAL_MS);
  const sub = Accelerometer.addListener((a) => xs.push([a.x * G, a.y * G, a.z * G]));
  await new Promise((r) => setTimeout(r, seconds * 1000));
  sub.remove();
  if (xs.length < 20) return { ok: false, samples: xs.length, gravity: [0, 0, 0], gravityErrPct: 0, noise: 0, pitch: 0, roll: 0, message: 'Too few accelerometer samples. Try again.' };
  const mean = [0, 1, 2].map((k) => xs.reduce((s, v) => s + v[k], 0) / xs.length) as [number, number, number];
  const mag = Math.hypot(...mean);
  const noise = Math.sqrt(xs.reduce((s, v) => s + (v[0] - mean[0]) ** 2 + (v[1] - mean[1]) ** 2 + (v[2] - mean[2]) ** 2, 0) / xs.length);
  const errPct = (Math.abs(mag - G) / G) * 100;
  // device frame: x right, y up (portrait), z out of the screen
  const pitch = (Math.atan2(-mean[2], Math.hypot(mean[0], mean[1])) * 180) / Math.PI;
  const roll = (Math.atan2(mean[0], Math.abs(mean[1])) * 180) / Math.PI;
  let message = 'Good: phone is steady and the accelerometer reads gravity correctly.';
  let ok = true;
  if (noise > 0.35) {
    ok = false;
    message = 'Too much movement. Park with the engine idling, don’t touch the phone, and try again.';
  } else if (errPct > 3) {
    ok = false;
    message = `Accelerometer reads ${mag.toFixed(2)} m/s² for gravity (${errPct.toFixed(1)} % off). Data will still record but scores lower.`;
  } else if (Math.abs(roll) > 15) message = `Phone is tilted ${Math.round(roll)}° sideways. Level it in the mount if you can.`;
  return { ok, samples: xs.length, gravity: mean.map((v) => Math.round(v * 1000) / 1000) as [number, number, number], gravityErrPct: Math.round(errPct * 100) / 100, noise: Math.round(noise * 1000) / 1000, pitch: Math.round(pitch * 10) / 10, roll: Math.round(roll * 10) / 10, message };
}

export class PhoneRecorder {
  readonly id: string;
  private records: TRecord[] = [];
  private journal: TRecord[] = [];
  private t0 = 0;
  private subs: { remove(): void }[] = [];
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private metricsTimer: ReturnType<typeof setTimeout> | null = null;
  private lastGyro: { x: number; y: number; z: number } | null = null;
  private lastFixTs = 0;
  private imuWindow: number[] = [];
  private stats: LiveStats = { elapsedMs: 0, records: 0, gpsFixes: 0, imuSamples: 0, imuHz: 0, lastFix: null, accuracyM: null, distanceM: 0, speed: null, mockedFixes: 0, metrics: null, full: false, warnings: [] };
  private dir: Directory;
  private manifest: any;
  running = false;

  private settings: Settings;
  private calibration: Calibration | null;
  private onUpdate: (s: LiveStats) => void;

  constructor(settings: Settings, calibration: Calibration | null, onUpdate: (s: LiveStats) => void) {
    this.settings = settings;
    this.calibration = calibration;
    this.onUpdate = onUpdate;
    this.id = Crypto.randomUUID();
    this.dir = new Directory(drivesDir(), this.id);
  }

  async start(): Promise<{ ok: boolean; reason?: string }> {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return { ok: false, reason: 'Location permission is needed to record a drive.' };
    if (!(await Location.hasServicesEnabledAsync())) return { ok: false, reason: 'Turn on location (GPS) in Android settings.' };
    const { acc, gyro } = await sensorsAvailable();
    if (!acc) this.stats.warnings.push('No accelerometer: GPS only.');
    if (!gyro) this.stats.warnings.push('No gyroscope: turns are estimated from GPS only.');

    const s = this.settings;
    this.manifest = createManifest({
      id: this.id,
      source: { kind: 'phone', app: APP_ID, device: String((Platform.constants as any)?.Model ?? Platform.OS) },
      vehicle: { type: 'car', ...(s.vehicleMake ? { make: s.vehicleMake } : {}), ...(s.vehicleModel ? { model: s.vehicleModel } : {}) },
      cameras: [],
      sensors: {
        gps: { rateHz: 1 },
        imu: { rateHz: 1000 / IMU_INTERVAL_MS, orientation: 'device', mountHeight: s.mountHeight, ...(this.calibration ? { calibration: this.calibration } : {}) },
      },
      region: { city: s.city || undefined },
      license: s.license,
      contributor: s.handle ? { handle: s.handle } : {},
    });
    if (!this.dir.exists) this.dir.create({ intermediates: true });
    new File(this.dir, 'manifest.json').write(JSON.stringify(this.manifest));
    new File(this.dir, 'journal.ndjson').write('');
    this.t0 = performance.now();
    this.running = true;

    const loc = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0, mayShowUserSettingsDialog: true },
      (l) => this.onFix(l),
      (err) => this.stats.warnings.push(`GPS error: ${err}`),
    );
    this.subs.push(loc);
    if (acc) {
      Accelerometer.setUpdateInterval(IMU_INTERVAL_MS);
      this.subs.push(Accelerometer.addListener((a) => this.onAccel(a)));
    }
    if (gyro) {
      Gyroscope.setUpdateInterval(IMU_INTERVAL_MS);
      this.subs.push(Gyroscope.addListener((g) => (this.lastGyro = g)));
    }
    this.flushTimer = setInterval(() => this.flush(), 3000);
    this.scheduleMetrics();
    this.emit();
    return { ok: true };
  }

  private t() {
    return Math.max(0, Math.round((performance.now() - this.t0) * 10) / 10);
  }

  private push(r: TRecord) {
    if (!this.running) return;
    if (this.records.length >= MAX_RECORDS) {
      if (!this.stats.full) {
        this.stats.full = true;
        this.stats.warnings.push('Recording limit reached (about 6 h). Stop and save this drive, then start a new one.');
      }
      return;
    }
    this.records.push(r);
    this.journal.push(r);
  }

  private onFix(l: Location.LocationObject) {
    const c = l.coords;
    if (!Number.isFinite(c.latitude) || !Number.isFinite(c.longitude) || (c.latitude === 0 && c.longitude === 0)) return;
    if (l.mocked) {
      this.stats.mockedFixes++;
      return;
    }
    if (l.timestamp && l.timestamp === this.lastFixTs) return;
    this.lastFixTs = l.timestamp;
    const r: TRecord = { t: this.t(), type: 'gps', lat: Math.round(c.latitude * 1e7) / 1e7, lon: Math.round(c.longitude * 1e7) / 1e7 };
    if (Number.isFinite(c.altitude)) r.alt = Math.round((c.altitude as number) * 10) / 10;
    if (Number.isFinite(c.accuracy) && (c.accuracy as number) > 0) r.acc = Math.round((c.accuracy as number) * 10) / 10;
    if (Number.isFinite(c.speed) && (c.speed as number) >= 0 && (c.speed as number) < 120) r.speed = Math.round((c.speed as number) * 100) / 100;
    if (Number.isFinite(c.heading) && (c.heading as number) >= 0) r.heading = Math.round((c.heading as number) * 10) / 10;
    const prev = this.stats.lastFix;
    if (prev) {
      const d = haversine(prev, r as any);
      if (d < 200) this.stats.distanceM += d; // ignore teleport jumps in the live counter
    }
    this.push(r);
    this.stats.gpsFixes++;
    this.stats.lastFix = r as any;
    this.stats.accuracyM = (r.acc as number) ?? null;
    this.stats.speed = (r.speed as number) ?? null;
    this.emit();
  }

  private onAccel(a: { x: number; y: number; z: number }) {
    const r: TRecord = { t: this.t(), type: 'imu', ax: Math.round(a.x * G * 1000) / 1000, ay: Math.round(a.y * G * 1000) / 1000, az: Math.round(a.z * G * 1000) / 1000 };
    if (this.lastGyro) {
      r.gx = Math.round(this.lastGyro.x * 10000) / 10000;
      r.gy = Math.round(this.lastGyro.y * 10000) / 10000;
      r.gz = Math.round(this.lastGyro.z * 10000) / 10000;
    }
    this.push(r);
    this.stats.imuSamples++;
    const now = performance.now();
    this.imuWindow.push(now);
    while (this.imuWindow.length && now - this.imuWindow[0] > 2000) this.imuWindow.shift();
    this.stats.imuHz = this.imuWindow.length / 2;
  }

  mark(kind: 'marker' | 'hazard' | 'note', note?: string) {
    const at = this.stats.lastFix;
    this.push({ t: this.t(), type: 'event', kind, ...(note ? { note } : {}), ...(at ? { lat: at.lat, lon: at.lon } : {}) });
    this.emit();
  }

  private emit() {
    this.stats.elapsedMs = performance.now() - this.t0;
    this.stats.records = this.records.length;
    this.onUpdate({ ...this.stats });
  }

  private flush() {
    this.emit();
    if (!this.journal.length) return;
    const lines = this.journal.map((r) => JSON.stringify(r)).join('\n') + '\n';
    this.journal = [];
    try {
      new File(this.dir, 'journal.ndjson').write(lines, { append: true });
    } catch (e) {
      this.stats.warnings.push(`Could not write the journal: ${(e as Error).message}`);
    }
  }

  private scheduleMetrics() {
    // live quality score; cheap enough every 5 s for the first hour, then every 20 s
    const delay = this.records.length > 150_000 ? 20000 : 5000;
    this.metricsTimer = setTimeout(() => {
      if (!this.running) return;
      try {
        this.stats.metrics = computeMetrics(this.manifest, this.records);
      } catch {
        /* keep the last good score */
      }
      this.emit();
      this.scheduleMetrics();
    }, delay);
  }

  /** Stop sensors, apply privacy, write the .talos.zip. */
  async stop(): Promise<DriveSummary> {
    this.running = false;
    for (const s of this.subs) s.remove();
    this.subs = [];
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.metricsTimer) clearTimeout(this.metricsTimer);
    this.flush(); // write the tail of the journal
    if (this.stats.mockedFixes) this.manifest.notes = `${this.stats.mockedFixes} mock-location fixes were dropped.`;
    return finishDrive(this.dir, this.manifest, this.records, this.settings);
  }

  /** Throw the drive away (nothing leaves the phone). */
  discard() {
    this.running = false;
    for (const s of this.subs) s.remove();
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.metricsTimer) clearTimeout(this.metricsTimer);
    try {
      this.dir.delete();
    } catch {
      /* already gone */
    }
  }
}

function finishDrive(dir: Directory, manifest: any, records: TRecord[], settings: Settings): DriveSummary {
  const raw = new DriveLog(manifest, records.slice().sort((a, b) => a.t - b.t));
  const log = raw.privacy({ trimEndsM: settings.trimEndsM, zones: settings.privateZones.map((z) => ({ lat: z.lat, lon: z.lon, radiusM: z.radiusM })), coarsenTime: true });
  const v = log.validate();
  const m = log.metrics!;
  const fixes = log.records.filter((r) => r.type === 'gps').length;
  let shareable = v.ok && fixes >= 10;
  let reason: string | undefined;
  if (fixes < 10) reason = settings.trimEndsM > 0 ? `Too short to share: the privacy trim removes ${settings.trimEndsM} m from each end, and too little is left.` : 'Too few GPS fixes to share.';
  else if (!v.ok) reason = v.errors[0]?.message;
  let bytes = 0;
  if (shareable) {
    const zip = log.toZip();
    bytes = zip.length;
    new File(dir, `${manifest.id}.talos.zip`).write(zip);
  }
  const summary: DriveSummary = {
    id: manifest.id,
    createdAt: log.manifest.createdAt,
    durationS: m.content.durationS,
    distanceM: m.content.distanceM,
    score: m.score,
    grade: m.grade,
    accepted: m.accepted && shareable,
    bytes,
    shareable,
    reason,
    trimmedM: settings.trimEndsM,
    events: (m.driving?.events ?? []).length,
  };
  new File(dir, 'summary.json').write(JSON.stringify(summary));
  // the journal holds the untrimmed track: delete it once the trimmed zip exists
  try {
    new File(dir, 'journal.ndjson').delete();
  } catch {
    /* fine */
  }
  return summary;
}

export function listDrives(): { summaries: DriveSummary[]; unfinished: string[] } {
  const summaries: DriveSummary[] = [];
  const unfinished: string[] = [];
  for (const e of drivesDir().list()) {
    if (!(e instanceof Directory)) continue;
    const sum = new File(e, 'summary.json');
    if (sum.exists) {
      try {
        summaries.push(JSON.parse(sum.textSync()));
      } catch {
        /* damaged summary: skip */
      }
    } else if (new File(e, 'journal.ndjson').exists) unfinished.push(e.name);
  }
  summaries.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return { summaries, unfinished };
}

/** Finish a drive whose recording was interrupted (app killed, phone died). */
export function recoverDrive(id: string, settings: Settings): DriveSummary | null {
  const dir = new Directory(drivesDir(), id);
  try {
    const manifest = JSON.parse(new File(dir, 'manifest.json').textSync());
    const records: TRecord[] = [];
    for (const line of new File(dir, 'journal.ndjson').textSync().split('\n')) {
      if (!line.trim()) continue;
      try {
        records.push(JSON.parse(line));
      } catch {
        /* torn last line from the crash */
      }
    }
    if (!records.length) {
      dir.delete();
      return null;
    }
    manifest.notes = `${manifest.notes ? manifest.notes + ' ' : ''}Recovered from an interrupted recording.`;
    return finishDrive(dir, manifest, records, settings);
  } catch {
    return null;
  }
}

export function deleteDrive(id: string) {
  try {
    new Directory(drivesDir(), id).delete();
  } catch {
    /* gone */
  }
}

export function driveFile(id: string): File {
  return new File(drivesDir(), id, `${id}.talos.zip`);
}

export async function uploadDrive(id: string, settings: Settings): Promise<DriveSummary['upload']> {
  const at = new Date().toISOString();
  if (!settings.fleetUrl) return { status: 0, at, message: 'Set the fleet server address in Settings first.' };
  const f = driveFile(id);
  if (!f.exists) return { status: 0, at, message: 'This drive has no shareable file.' };
  let res: { status: number; body: string };
  try {
    res = await f.upload(`${settings.fleetUrl}/v1/contributions`, {
      httpMethod: 'POST',
      uploadType: UploadType.BINARY_CONTENT,
      headers: { 'content-type': 'application/zip', ...(settings.fleetToken ? { authorization: `Bearer ${settings.fleetToken}` } : {}) },
    });
  } catch (e) {
    return { status: 0, at, message: `Could not reach the fleet server: ${(e as Error).message}` };
  }
  let body: any = {};
  try {
    body = JSON.parse(res.body);
  } catch {
    /* non-JSON error page */
  }
  const out: NonNullable<DriveSummary['upload']> = { status: res.status, at, message: '' };
  switch (true) {
    case res.status === 201:
      out.message = body.accepted ? `Accepted into the open dataset (grade ${body.grade}).` : `Received (grade ${body.grade}); held for review.`;
      out.grade = body.grade;
      out.accepted = body.accepted;
      break;
    case res.status === 200 && body.duplicate:
      out.message = 'Already uploaded: the server has this exact drive.';
      out.duplicate = true;
      out.grade = body.grade;
      out.accepted = body.accepted;
      break;
    case res.status === 401:
      out.message = 'The fleet server needs a contributor token (Settings → Fleet token).';
      break;
    case res.status === 413:
      out.message = body.error ?? 'File too large for this server.';
      break;
    case res.status === 422:
      out.message = `Rejected: ${body.error ?? 'invalid drive log'}${body.problems?.[0] ? ` (${body.problems[0].path}: ${body.problems[0].message})` : ''}`;
      break;
    case res.status === 429:
      out.message = 'Upload limit reached for now. Try again in an hour.';
      break;
    default:
      out.message = body.error ?? `Server answered HTTP ${res.status}.`;
  }
  // remember the result next to the drive
  try {
    const sf = new File(drivesDir(), id, 'summary.json');
    const sum = JSON.parse(sf.textSync());
    sum.upload = out;
    sf.write(JSON.stringify(sum));
  } catch {
    /* summary missing */
  }
  return out;
}
