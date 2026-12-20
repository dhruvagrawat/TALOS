/**
 * TALOS Drive Log (TDL) — format version 1.
 *
 * One drive = one archive (`.talos.zip`) or folder:
 *
 *   manifest.json        what recorded it, cameras and their calibration, licence, stats
 *   telemetry.ndjson     one JSON record per line, sorted by `t` (ms since the start)
 *   frames/<camera>/<n>.jpg   camera frames named by `frame` records (optional)
 *   video/<camera>.mp4        or whole videos, timed by `frame` records (optional)
 *
 * The same format is written by the simulator, the phone app, the dashcam
 * importer and the vehicle (TALOS Core), and read by the fleet server and the
 * ML pipeline. Every field is documented in docs/DATA_FORMAT.md.
 */

export const FORMAT = 'talos-drive-log';
export const VERSION = 1;

/** Record kinds in telemetry.ndjson and their required numeric fields. */
export const RECORD_TYPES = {
  /** satellite fix: lat/lon (deg), alt (m), acc = horizontal accuracy (m), speed (m/s), heading (deg, 0 = north, clockwise) */
  gps: { required: ['lat', 'lon'], optional: ['alt', 'acc', 'speed', 'heading', 'sats'] },
  /** accelerometer (m/s², gravity included, device frame) + gyroscope (rad/s) */
  imu: { required: ['ax', 'ay', 'az'], optional: ['gx', 'gy', 'gz', 'mx', 'my', 'mz'] },
  /** vehicle state from CAN/OBD/the simulator: speed (m/s), steer (rad, road wheel), throttle/brake (0..1), gear, rpm, yawRate (rad/s) */
  state: { required: ['speed'], optional: ['steer', 'throttle', 'brake', 'gear', 'rpm', 'yawRate', 'x', 'y', 'yaw', 'z', 'odometer', 'fuel', 'soc'] },
  /** what the autopilot asked for: steer (rad), accel (m/s²), mode, safety state */
  control: { required: [], optional: ['steer', 'accel'] },
  /** one camera frame: camera id, frame index, file inside the archive (or video timestamp `pts`) */
  frame: { required: ['index'], optional: ['pts', 'w', 'h'] },
  /** ground-truth or detected objects (simulator: truth; car: perception output) */
  objects: { required: [], optional: [] },
  /** something worth finding later: hard_brake, disengage, hazard, collision, near_miss, note… */
  event: { required: [], optional: ['lat', 'lon', 'value'] },
};

export const EVENT_KINDS = ['hard_brake', 'hard_accel', 'harsh_turn', 'disengage', 'engage', 'hazard', 'collision', 'near_miss', 'aeb', 'override', 'note', 'marker'];

export const SOURCE_KINDS = ['sim', 'phone', 'dashcam', 'gopro', 'car', 'ipcam', 'other'];

export const LICENSES = ['CC-BY-4.0', 'CC0-1.0', 'CC-BY-SA-4.0', 'ODbL-1.0'];

export const CAMERA_POSITIONS = ['front', 'front_left', 'front_right', 'left', 'right', 'rear', 'rear_left', 'rear_right', 'cabin'];

/** A fresh manifest with sensible defaults; pass what you know. */
export function createManifest(init = {}) {
  return {
    format: FORMAT,
    version: VERSION,
    id: init.id ?? randomId(),
    createdAt: init.createdAt ?? new Date().toISOString(),
    source: { kind: 'other', app: 'unknown', ...init.source },
    vehicle: { ...init.vehicle },
    cameras: init.cameras ?? [],
    sensors: init.sensors ?? {},
    region: init.region ?? {},
    privacy: { trimmedM: 0, blurred: false, ...init.privacy },
    license: init.license ?? 'CC-BY-4.0',
    contributor: init.contributor ?? {},
    notes: init.notes ?? '',
    stats: init.stats ?? {},
  };
}

export function randomId() {
  const b = new Uint8Array(16);
  (globalThis.crypto ?? { getRandomValues: (a) => a.map(() => Math.floor(Math.random() * 256)) }).getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Check a manifest. Returns a list of problems ({level: 'error'|'warn', path, message});
 * an empty list means the manifest is valid.
 */
export function validateManifest(m) {
  const out = [];
  const err = (path, message) => out.push({ level: 'error', path, message });
  const warn = (path, message) => out.push({ level: 'warn', path, message });
  if (!m || typeof m !== 'object') return [{ level: 'error', path: '', message: 'manifest must be an object' }];
  if (m.format !== FORMAT) err('format', `must be "${FORMAT}"`);
  if (m.version !== VERSION) err('version', `unsupported version ${m.version} (this reader understands ${VERSION})`);
  if (typeof m.id !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(m.id)) err('id', 'must be 6–64 characters of letters, digits, - or _');
  if (Number.isNaN(Date.parse(m.createdAt))) err('createdAt', 'must be an ISO-8601 date');
  if (!SOURCE_KINDS.includes(m.source?.kind)) err('source.kind', `must be one of ${SOURCE_KINDS.join(', ')}`);
  if (!LICENSES.includes(m.license)) err('license', `must be one of ${LICENSES.join(', ')}`);
  if (!Array.isArray(m.cameras)) err('cameras', 'must be an array');
  else {
    const ids = new Set();
    m.cameras.forEach((c, i) => {
      const p = `cameras[${i}]`;
      if (typeof c.id !== 'string' || !c.id) err(`${p}.id`, 'required');
      else if (ids.has(c.id)) err(`${p}.id`, `duplicate camera id "${c.id}"`);
      ids.add(c.id);
      if (!CAMERA_POSITIONS.includes(c.position)) warn(`${p}.position`, `unknown position "${c.position}" (expected ${CAMERA_POSITIONS.join(', ')})`);
      if (!(c.fov > 10 && c.fov < 200)) warn(`${p}.fov`, 'horizontal field of view (deg) is missing or implausible; ranging will be inaccurate');
      if (!(c.width > 0 && c.height > 0)) warn(`${p}`, 'width/height (pixels) missing');
      if (c.mount) {
        if (!(Math.abs(c.mount.z ?? 1.3) < 5)) warn(`${p}.mount.z`, 'mount height should be in metres above the road (typically 1.1–1.6)');
        if (Math.abs(c.mount.pitch ?? 0) > 30) warn(`${p}.mount.pitch`, 'camera pitched more than 30° — is it mounted correctly?');
      } else warn(`${p}.mount`, 'no mount pose; it will be estimated from the IMU if possible');
      if (c.intrinsics) {
        const k = c.intrinsics;
        if (![k.fx, k.fy, k.cx, k.cy].every(Number.isFinite)) err(`${p}.intrinsics`, 'needs fx, fy, cx, cy');
      }
    });
  }
  if (m.privacy?.trimmedM != null && !(m.privacy.trimmedM >= 0)) err('privacy.trimmedM', 'must be ≥ 0');
  return out;
}

/** Validate one telemetry record. Returns an error string or null. */
export function validateRecord(r) {
  if (!r || typeof r !== 'object') return 'record must be an object';
  if (!Number.isFinite(r.t) || r.t < 0) return 't must be a number of milliseconds ≥ 0';
  const spec = RECORD_TYPES[r.type];
  if (!spec) return `unknown type "${r.type}"`;
  for (const k of spec.required) if (!Number.isFinite(r[k])) return `${r.type}.${k} must be a number`;
  if (r.type === 'gps') {
    if (Math.abs(r.lat) > 90 || Math.abs(r.lon) > 180) return 'gps lat/lon out of range';
    if (r.lat === 0 && r.lon === 0) return 'gps fix at 0,0 (no fix)';
    if (r.acc != null && !(r.acc >= 0)) return 'gps.acc must be ≥ 0';
    if (r.speed != null && !(r.speed >= 0 && r.speed < 120)) return 'gps.speed out of range (0–120 m/s)';
  }
  if (r.type === 'frame' && (typeof r.camera !== 'string' || !r.camera)) return 'frame.camera required';
  if (r.type === 'event' && typeof r.kind !== 'string') return 'event.kind required';
  if (r.type === 'imu') {
    const g = Math.hypot(r.ax, r.ay, r.az);
    if (g > 200) return 'imu acceleration implausible (> 20 g)';
  }
  return null;
}
