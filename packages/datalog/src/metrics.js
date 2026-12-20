import { haversine, bearing, angleDiff, stats, round } from './geo.js';

/**
 * Quality, calibration and driving metrics for one drive log.
 *
 * Everything here is computed from telemetry alone (no image decoding), so it
 * runs in the browser before upload, on the phone, and on the fleet server.
 * Pixel-level checks (blur, exposure, horizon from vanishing points) live in
 * the Python pipeline: ml/talos_ml/data/quality.py.
 *
 * Thresholds follow common telematics practice: a "harsh" event is
 * |a| ≥ 0.3 g braking, ≥ 0.25 g accelerating, ≥ 0.3 g cornering.
 */
export const THRESHOLDS = {
  hardBrake: -3.0, // m/s²
  hardAccel: 2.5,
  harshTurn: 3.0,
  minEventS: 0.3,
  gpsGapMs: 2000,
  maxPlausibleSpeed: 70, // m/s (252 km/h)
  goodAccuracyM: 10,
  stationarySpeed: 0.3,
};

const G = 9.80665;

export function computeMetrics(manifest, records) {
  const issues = [];
  const issue = (level, code, message, hint) => issues.push({ level, code, message, ...(hint ? { hint } : {}) });
  const byType = groupBy(records, (r) => r.type);
  const t0 = records.length ? records[0].t : 0;
  const t1 = records.length ? records[records.length - 1].t : 0;
  const durationS = Math.max(0, (t1 - t0) / 1000);

  const gps = gpsMetrics(byType.gps ?? [], issue);
  const speed = speedSeries(byType.state ?? [], byType.gps ?? [], gps.validMask);
  const imu = imuMetrics(byType.imu ?? [], speed, manifest, issue);
  const driving = drivingMetrics(speed, byType.state ?? [], byType.imu ?? [], imu, byType.gps ?? [], issue);
  const cameras = cameraMetrics(manifest, byType.frame ?? [], durationS, imu, issue);
  const content = {
    durationS: round(durationS, 1),
    distanceM: round(gps.distanceM || driving.distanceM, 0),
    movingShare: round(driving.movingShare, 2),
    events: (byType.event ?? []).length,
    records: records.length,
  };
  if (durationS < 30) issue('error', 'too_short', `Drive is only ${durationS.toFixed(0)} s long`, 'Record at least a minute of driving.');
  else if (durationS < 120) issue('warn', 'short', `Drive is ${durationS.toFixed(0)} s long`, 'Two minutes or more gives the calibration enough data.');

  const score = scoreOf({ gps, imu, cameras, content });
  const accepted = score.total >= 40 && gps.fixes >= 10 && durationS >= 30 && !issues.some((i) => i.level === 'error' && i.code !== 'short');
  return { version: 1, score: score.total, grade: grade(score.total), breakdown: score.parts, accepted, content, gps: strip(gps), imu, driving, cameras, issues };
}

// ---------------------------------------------------------------------------- GPS
function gpsMetrics(fixes, issue) {
  const out = { fixes: fixes.length, rateHz: 0, accuracy: null, goodShare: null, gaps: 0, longestGapS: 0, jumps: 0, distanceM: 0, validMask: [] };
  if (fixes.length < 2) {
    issue('error', 'no_gps', 'No usable GPS track', 'Enable location for the recorder, or import a GPX/NMEA file alongside the video.');
    return out;
  }
  const span = (fixes[fixes.length - 1].t - fixes[0].t) / 1000;
  out.rateHz = round((fixes.length - 1) / Math.max(1e-3, span), 2);
  const acc = fixes.map((f) => f.acc).filter(Number.isFinite);
  if (acc.length) {
    const s = stats(acc);
    out.accuracy = { p50: round(s.p50, 1), p95: round(s.p95, 1) };
    out.goodShare = round(acc.filter((a) => a <= THRESHOLDS.goodAccuracyM).length / acc.length, 2);
  }
  const valid = [true];
  let last = fixes[0];
  for (let i = 1; i < fixes.length; i++) {
    const f = fixes[i];
    const dt = (f.t - last.t) / 1000;
    if (f.t - fixes[i - 1].t > THRESHOLDS.gpsGapMs) {
      out.gaps++;
      out.longestGapS = Math.max(out.longestGapS, (f.t - fixes[i - 1].t) / 1000);
    }
    const d = haversine(last.lat, last.lon, f.lat, f.lon);
    const implied = d / Math.max(dt, 1e-3);
    const reported = Number.isFinite(f.speed) ? f.speed : implied;
    // a jump: faster than any car, or far faster than the receiver's own speed estimate
    if (dt > 0 && (implied > THRESHOLDS.maxPlausibleSpeed || (d > 30 && implied > 3 * reported + 15))) {
      out.jumps++;
      valid.push(false);
      continue;
    }
    valid.push(true);
    out.distanceM += d;
    last = f;
  }
  out.validMask = valid;
  out.distanceM = round(out.distanceM, 0);
  out.longestGapS = round(out.longestGapS, 1);
  if (out.rateHz < 0.5) issue('warn', 'gps_rate', `GPS updates only ${out.rateHz} times a second`, 'Use 1 Hz or faster; 5–10 Hz receivers are better.');
  if (out.accuracy && out.accuracy.p50 > 15) issue('warn', 'gps_accuracy', `Median GPS accuracy is ${out.accuracy.p50} m`, 'Keep the phone where it sees the sky (windscreen, not the footwell).');
  if (out.jumps > Math.max(3, fixes.length * 0.02)) issue('warn', 'gps_jumps', `${out.jumps} GPS jumps were removed`, 'Urban canyons cause jumps; the dropped fixes are not used.');
  if (out.longestGapS > 10) issue('warn', 'gps_gap', `GPS was lost for ${out.longestGapS} s`, 'Tunnels and underpasses are fine; long gaps elsewhere suggest the location permission was revoked in the background.');
  return out;
}

/** speed over time: vehicle speed if we have it, else GPS (reported or derived) */
function speedSeries(states, fixes, validMask) {
  if (states.length > 2) return states.filter((s) => Number.isFinite(s.speed)).map((s) => ({ t: s.t, v: s.speed }));
  const out = [];
  let prev = null;
  fixes.forEach((f, i) => {
    if (validMask[i] === false) return;
    let v = f.speed;
    if (!Number.isFinite(v) && prev) v = haversine(prev.lat, prev.lon, f.lat, f.lon) / Math.max(1e-3, (f.t - prev.t) / 1000);
    if (Number.isFinite(v)) out.push({ t: f.t, v });
    prev = f;
  });
  return out;
}

/** derivative by local linear regression over a ±window (robust to noisy GPS speed) */
function derivative(series, key = 'v', windowMs = 1000) {
  const out = [];
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < series.length; i++) {
    const t = series[i].t;
    while (series[lo].t < t - windowMs) lo++;
    while (hi + 1 < series.length && series[hi + 1].t <= t + windowMs) hi++;
    let n = 0;
    let st = 0;
    let sv = 0;
    let stt = 0;
    let stv = 0;
    for (let k = lo; k <= hi; k++) {
      const x = (series[k].t - t) / 1000;
      const y = series[k][key];
      n++;
      st += x;
      sv += y;
      stt += x * x;
      stv += x * y;
    }
    const den = n * stt - st * st;
    out.push({ t, d: n >= 2 && den > 1e-9 ? (n * stv - st * sv) / den : 0 });
  }
  return out;
}

// ---------------------------------------------------------------------------- IMU + mount calibration
function imuMetrics(samples, speed, manifest, issue) {
  const out = { samples: samples.length, rateHz: 0, gravity: null, noise: null, vibration: null, mount: null, alignment: null, timeOffsetS: null };
  if (samples.length < 20) {
    issue('info', 'no_imu', 'No accelerometer data', 'With IMU data TALOS can estimate how the camera is mounted (pitch, roll, yaw).');
    return out;
  }
  const span = (samples[samples.length - 1].t - samples[0].t) / 1000;
  out.rateHz = round((samples.length - 1) / Math.max(1e-3, span), 1);
  // stationary windows: vehicle speed ~0 — gravity alone, so it gives the mount and the noise floor
  const speedAt = interp(speed, 'v');
  const still = samples.filter((s) => (speedAt(s.t) ?? 1) < THRESHOLDS.stationarySpeed);
  const basis = still.length >= 20 ? still : samples;
  const mean = [0, 0, 0];
  for (const s of basis) {
    mean[0] += s.ax;
    mean[1] += s.ay;
    mean[2] += s.az;
  }
  for (let k = 0; k < 3; k++) mean[k] /= basis.length;
  const g = Math.hypot(...mean);
  out.gravity = { magnitude: round(g, 3), errorPct: round(((g - G) / G) * 100, 1), from: still.length >= 20 ? 'stationary' : 'whole drive' };
  if (Math.abs(g - G) / G > 0.05) issue('warn', 'imu_scale', `Accelerometer reads gravity as ${g.toFixed(2)} m/s²`, 'Either the units are wrong (g instead of m/s²?) or the sensor needs calibrating.');
  const mag = (s) => Math.hypot(s.ax, s.ay, s.az);
  if (still.length >= 20) out.noise = round(stats(still.map(mag)).std, 3);
  // vibration: high-frequency energy while moving (|a| minus its 0.5 s moving average)
  const moving = samples.filter((s) => (speedAt(s.t) ?? 0) > 2);
  if (moving.length > 20) {
    const m = moving.map(mag);
    const hp = m.map((v, i) => v - avg(m, i, Math.max(2, Math.round(out.rateHz * 0.25))));
    out.vibration = round(stats(hp).std, 3);
    if (out.vibration > 1.2) issue('warn', 'vibration', `Strong vibration (${out.vibration} m/s² RMS)`, 'Mount the phone/camera more rigidly; vibration blurs frames and corrupts the IMU.');
  }
  const up = mean.map((v) => v / (g || 1));
  // camera axes in the device frame (phones: the back camera looks along -z)
  const orientation = manifest?.cameras?.[0]?.orientation ?? 'landscape-left';
  const axes = {
    'landscape-left': { fwd: [0, 0, -1], right: [0, -1, 0], upImg: [1, 0, 0] },
    'landscape-right': { fwd: [0, 0, -1], right: [0, 1, 0], upImg: [-1, 0, 0] },
    portrait: { fwd: [0, 0, -1], right: [1, 0, 0], upImg: [0, 1, 0] },
    vehicle: { fwd: [1, 0, 0], right: [0, -1, 0], upImg: [0, 0, 1] }, // already in vehicle axes (x fwd, y left, z up)
  }[orientation] ?? { fwd: [0, 0, -1], right: [0, -1, 0], upImg: [1, 0, 0] };
  const pitch = Math.asin(clamp(dot(axes.fwd, up), -1, 1)) * (180 / Math.PI);
  const roll = Math.atan2(dot(up, axes.right), dot(up, axes.upImg)) * (180 / Math.PI);
  out.mount = { pitchDeg: round(pitch, 1), rollDeg: round(-roll, 1), orientation, up: up.map((v) => round(v, 4)) };
  if (Math.abs(out.mount.rollDeg) > 5) issue('warn', 'roll', `Camera is tilted ${out.mount.rollDeg}° (horizon not level)`, 'Level the mount; TALOS corrects small tilts but the image loses its edges.');
  if (out.mount.pitchDeg < -20 || out.mount.pitchDeg > 15) issue('warn', 'pitch', `Camera pitched ${out.mount.pitchDeg}°`, 'Aim the camera at the horizon: the road should fill the lower half of the image.');

  // yaw alignment: which horizontal device direction is the car's forward axis?
  const accel = derivative(speed);
  if (accel.length > 10) {
    const e1 = normalize(sub(axes.fwd, scale(up, dot(axes.fwd, up))));
    const e2 = cross(up, e1);
    const window = Math.max(1, Math.round(out.rateHz * 0.5));
    const imuLong = samples.map((s, i) => {
      // average over 0.5 s to match the GPS-derived acceleration's bandwidth
      const a = [avgK(samples, i, window, 'ax'), avgK(samples, i, window, 'ay'), avgK(samples, i, window, 'az')];
      const h = sub(a, scale(up, dot(a, up)));
      return { t: s.t, h1: dot(h, e1), h2: dot(h, e2) };
    });
    const h1At = interp(imuLong, 'h1');
    const h2At = interp(imuLong, 'h2');
    const pick = (lagMs) => accel.filter((a) => Math.abs(a.d) > 0.4).map((a) => ({ y: a.d, x1: h1At(a.t + lagMs), x2: h2At(a.t + lagMs) })).filter((p) => p.x1 != null && p.x2 != null);
    // time offset between the IMU and GPS clocks: maximise the fit over ±2 s
    let best = { r: -Infinity, lag: 0, c1: 0, c2: 0 };
    for (let lag = -2000; lag <= 2000; lag += 100) {
      const pts = pick(lag);
      if (pts.length < 8) continue;
      const fit = direction(pts);
      if (fit.r > best.r) best = { ...fit, lag };
    }
    if (Number.isFinite(best.r) && best.r > -Infinity) {
      const yaw = Math.atan2(best.c2, best.c1) * (180 / Math.PI);
      out.alignment = { yawDeg: round(yaw, 1), r: round(best.r, 2), confidence: best.r > 0.8 ? 'high' : best.r > 0.5 ? 'medium' : 'low', gain: round(Math.hypot(best.c1, best.c2), 2) };
      out.timeOffsetS = round(best.lag / 1000, 1);
      if (best.r < 0.5) issue('info', 'alignment', 'Could not reliably align the IMU with the direction of travel', 'Include some firm (but safe) acceleration and braking on a straight road.');
      if (Math.abs(out.timeOffsetS) >= 1) issue('warn', 'clock_skew', `IMU and GPS clocks differ by ${out.timeOffsetS} s`, 'The importer will shift the IMU stream; check the recorder uses one clock.');
    }
  }
  return out;
}

// ---------------------------------------------------------------------------- driving behaviour
function drivingMetrics(speed, states, imuSamples, imu, fixes, issue) {
  const out = { distanceM: 0, speedKmh: null, accel: null, events: { hardBrake: 0, hardAccel: 0, harshTurn: 0 }, jerkP95: null, stops: 0, movingShare: 0, smoothness: null };
  if (speed.length < 3) return out;
  for (let i = 1; i < speed.length; i++) out.distanceM += ((speed[i].v + speed[i - 1].v) / 2) * ((speed[i].t - speed[i - 1].t) / 1000);
  out.distanceM = round(out.distanceM, 0);
  const sv = stats(speed.map((s) => s.v * 3.6));
  out.speedKmh = { mean: round(sv.mean, 1), p95: round(sv.p95, 1), max: round(sv.max, 1) };
  const span = speed[speed.length - 1].t - speed[0].t;
  let movingMs = 0;
  let stopStart = null;
  for (let i = 1; i < speed.length; i++) {
    const dt = speed[i].t - speed[i - 1].t;
    if (speed[i].v > 0.5) {
      movingMs += dt;
      if (stopStart != null && speed[i].t - stopStart > 2000) out.stops++;
      stopStart = null;
    } else stopStart ??= speed[i].t;
  }
  out.movingShare = span > 0 ? movingMs / span : 0;
  const a = derivative(speed);
  const as = stats(a.map((x) => x.d));
  out.accel = { min: round(as.min, 2), max: round(as.max, 2), minG: round(as.min / G, 2), maxG: round(as.max / G, 2) };
  const jerk = derivative(a, 'd', 500).map((x) => Math.abs(x.d));
  out.jerkP95 = round(stats(jerk).p95, 2);
  out.events.hardBrake = episodes(a, (x) => x.d <= THRESHOLDS.hardBrake);
  out.events.hardAccel = episodes(a, (x) => x.d >= THRESHOLDS.hardAccel);
  // lateral acceleration = v × yaw rate; yaw rate from the vehicle, the gyro (about the gravity axis), or GPS heading
  const yaw = yawRateSeries(states, imuSamples, imu, fixes);
  if (yaw.length > 3) {
    const speedAt = interp(speed, 'v');
    const lat = yaw.map((y) => ({ t: y.t, d: (speedAt(y.t) ?? 0) * y.r }));
    out.events.harshTurn = episodes(lat, (x) => Math.abs(x.d) >= THRESHOLDS.harshTurn);
    out.lateralP95 = round(stats(lat.map((x) => Math.abs(x.d))).p95, 2);
  }
  const perKm = (out.events.hardBrake + out.events.hardAccel + out.events.harshTurn) / Math.max(0.1, out.distanceM / 1000);
  out.smoothness = round(Math.max(0, 100 - perKm * 15 - Math.max(0, out.jerkP95 - 2) * 10), 0);
  if (out.events.hardBrake > 0) issue('info', 'hard_brake', `${out.events.hardBrake} hard braking event(s)`, 'These are the most valuable moments for training: they are flagged in the log.');
  return out;
}

function yawRateSeries(states, imuSamples, imu, fixes) {
  const fromState = states.filter((s) => Number.isFinite(s.yawRate)).map((s) => ({ t: s.t, r: s.yawRate }));
  if (fromState.length > 3) return fromState;
  if (imuSamples.length > 20 && imu?.mount?.up && imuSamples.some((s) => Number.isFinite(s.gz))) {
    const up = imu.mount.up;
    return imuSamples.filter((s) => Number.isFinite(s.gx)).map((s) => ({ t: s.t, r: s.gx * up[0] + s.gy * up[1] + s.gz * up[2] }));
  }
  const out = [];
  for (let i = 1; i < fixes.length; i++) {
    const a = fixes[i - 1];
    const b = fixes[i];
    const dt = (b.t - a.t) / 1000;
    if (dt <= 0 || dt > 3 || (b.speed ?? 5) < 3) continue;
    const h0 = Number.isFinite(a.heading) ? a.heading : null;
    const h1 = Number.isFinite(b.heading) ? b.heading : bearing(a.lat, a.lon, b.lat, b.lon);
    if (h0 == null) continue;
    out.push({ t: b.t, r: (angleDiff(h1, h0) * Math.PI) / 180 / dt });
  }
  return out;
}

// ---------------------------------------------------------------------------- cameras
function cameraMetrics(manifest, frames, durationS, imu, issue) {
  const cams = manifest?.cameras ?? [];
  if (!cams.length && !frames.length) {
    issue('info', 'no_camera', 'Telemetry only (no camera)', 'Telemetry alone still improves maps and driving models; add a dashcam for perception training.');
    return [];
  }
  const ids = new Set([...cams.map((c) => c.id), ...frames.map((f) => f.camera)]);
  const out = [];
  for (const id of ids) {
    const c = cams.find((x) => x.id === id) ?? { id };
    const fr = frames.filter((f) => f.camera === id);
    const m = { id, position: c.position ?? null, frames: fr.length, fps: null, nominalFps: c.fps ?? null, jitterMs: null, droppedPct: null, coverage: null, resolution: c.width ? `${c.width}×${c.height}` : null, calibration: 'none' };
    if (fr.length >= 2) {
      const dts = [];
      for (let i = 1; i < fr.length; i++) dts.push(fr[i].t - fr[i - 1].t);
      const s = stats(dts);
      m.fps = round(1000 / s.mean, 2);
      m.jitterMs = round(s.std, 1);
      const nominal = c.fps ? 1000 / c.fps : s.p50;
      m.droppedPct = round((dts.filter((d) => d > 1.5 * nominal).length / dts.length) * 100, 1);
      m.coverage = round((fr[fr.length - 1].t - fr[0].t) / 1000 / Math.max(1, durationS), 2);
      if (m.fps < 5) issue('warn', 'low_fps', `Camera "${id}" recorded only ${m.fps} fps`, 'Perception training wants 10 fps or more.');
      if (m.droppedPct > 10) issue('warn', 'dropped_frames', `Camera "${id}" dropped ${m.droppedPct}% of frames`, 'Lower the resolution or quality, or close other apps.');
    } else issue('warn', 'no_frames', `Camera "${id}" has no frames`, 'Check the recorder had camera permission.');
    // calibration completeness: intrinsics (checkerboard) > IMU-estimated mount > FOV + height > nothing
    if (c.intrinsics) m.calibration = 'full';
    else if (c.fov && c.mount && imu?.mount) m.calibration = 'estimated';
    else if (c.fov && (c.mount?.z ?? null) != null) m.calibration = 'basic';
    if (m.calibration === 'none') issue('warn', 'uncalibrated', `Camera "${id}" has no field of view or mount height`, 'Pick the lens preset and measure the mount height (in the app: Calibrate).');
    out.push(m);
  }
  return out;
}

// ---------------------------------------------------------------------------- score
function scoreOf({ gps, imu, cameras, content }) {
  const parts = { gps: 0, imu: 0, camera: 0, content: 0 };
  if (gps.fixes > 1) {
    parts.gps += gps.rateHz >= 1 ? 10 : gps.rateHz >= 0.5 ? 5 : 2;
    parts.gps += gps.accuracy ? (gps.accuracy.p50 <= 5 ? 10 : gps.accuracy.p50 <= 10 ? 7 : gps.accuracy.p50 <= 20 ? 4 : 1) : 5;
    parts.gps += Math.max(0, 10 - gps.jumps - gps.gaps * 2);
  }
  if (imu.samples >= 20) {
    parts.imu += imu.rateHz >= 20 ? 8 : imu.rateHz >= 5 ? 4 : 2;
    parts.imu += imu.gravity && Math.abs(imu.gravity.errorPct) < 3 ? 4 : 1;
    parts.imu += imu.alignment ? { high: 4, medium: 3, low: 1 }[imu.alignment.confidence] : 0;
    parts.imu += imu.vibration == null ? 2 : imu.vibration < 0.6 ? 4 : imu.vibration < 1.2 ? 2 : 0;
  }
  if (cameras.length) {
    const c = cameras.reduce((best, x) => ((x.frames ?? 0) > (best.frames ?? 0) ? x : best), cameras[0]);
    parts.camera += c.frames > 0 ? 10 : 0;
    parts.camera += c.fps >= 10 ? 8 : c.fps >= 5 ? 5 : c.fps > 0 ? 2 : 0;
    parts.camera += c.droppedPct == null ? 0 : c.droppedPct < 5 ? 6 : c.droppedPct < 15 ? 3 : 0;
    parts.camera += { full: 6, estimated: 5, basic: 3, none: 0 }[c.calibration];
  }
  parts.content += content.durationS >= 120 ? 8 : content.durationS >= 60 ? 5 : content.durationS >= 30 ? 2 : 0;
  parts.content += content.distanceM >= 500 ? 6 : content.distanceM >= 100 ? 3 : 0;
  parts.content += content.movingShare >= 0.3 ? 6 : content.movingShare >= 0.1 ? 3 : 0;
  const total = Math.round(Object.values(parts).reduce((a, b) => a + b, 0));
  return { total, parts };
}

const grade = (s) => (s >= 85 ? 'A' : s >= 70 ? 'B' : s >= 55 ? 'C' : s >= 40 ? 'D' : 'F');

// ---------------------------------------------------------------------------- helpers
function groupBy(list, key) {
  const out = {};
  for (const x of list) (out[key(x)] ??= []).push(x);
  return out;
}
function strip(gps) {
  const { validMask, ...rest } = gps;
  void validMask;
  return rest;
}
/** linear interpolation over a time series; null outside it */
function interp(series, key) {
  let i = 0;
  return (t) => {
    if (!series.length || t < series[0].t || t > series[series.length - 1].t) return null;
    if (series[i].t > t) i = 0;
    while (i + 1 < series.length && series[i + 1].t < t) i++;
    const a = series[i];
    const b = series[Math.min(i + 1, series.length - 1)];
    if (b.t === a.t) return a[key];
    return a[key] + ((b[key] - a[key]) * (t - a.t)) / (b.t - a.t);
  };
}
function episodes(series, pred) {
  let n = 0;
  let start = null;
  for (const x of series) {
    if (pred(x)) {
      start ??= x.t;
    } else if (start != null) {
      if (x.t - start >= THRESHOLDS.minEventS * 1000) n++;
      start = null;
    }
  }
  if (start != null && series[series.length - 1].t - start >= THRESHOLDS.minEventS * 1000) n++;
  return n;
}
function avg(a, i, w) {
  let s = 0;
  let n = 0;
  for (let k = Math.max(0, i - w); k <= Math.min(a.length - 1, i + w); k++) {
    s += a[k];
    n++;
  }
  return s / n;
}
function avgK(a, i, w, key) {
  let s = 0;
  let n = 0;
  for (let k = Math.max(0, i - w); k <= Math.min(a.length - 1, i + w); k++) {
    s += a[k][key];
    n++;
  }
  return s / n;
}
/**
 * Forward direction in the horizontal plane: the direction d maximising the
 * covariance of y with d·x, i.e. d ∝ Σ y·x. (A least-squares fit of
 * y ≈ c1·x1 + c2·x2 is ill-posed here: driving straight excites only one
 * horizontal direction, so x1 and x2 are collinear.) Returns the fit's
 * correlation and the direction scaled by the gain y/(d·x).
 */
function direction(pts) {
  let s1 = 0;
  let s2 = 0;
  for (const p of pts) {
    s1 += p.y * p.x1;
    s2 += p.y * p.x2;
  }
  const n = Math.hypot(s1, s2);
  if (n < 1e-9) return { r: -Infinity, c1: 0, c2: 0 };
  const d1 = s1 / n;
  const d2 = s2 / n;
  const proj = pts.map((p) => d1 * p.x1 + d2 * p.x2);
  const ys = pts.map((p) => p.y);
  const pp = proj.reduce((a, v) => a + v * v, 0);
  const gain = pp > 0 ? proj.reduce((a, v, i) => a + v * ys[i], 0) / pp : 1;
  return { r: corr(proj, ys), c1: d1 * gain, c2: d2 * gain };
}
function corr(a, b) {
  const ma = a.reduce((x, y) => x + y, 0) / a.length;
  const mb = b.reduce((x, y) => x + y, 0) / b.length;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (a) => scale(a, 1 / (Math.hypot(...a) || 1));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
