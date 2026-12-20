import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DriveLog, createManifest, writeZip, readZip, parseGPX, parseNMEA, parseCSV, computeMetrics, haversine } from '../src/index.js';

/**
 * A synthetic 3-minute drive in Delhi recorded by a phone in landscape on the
 * windscreen, pitched 5° down and turned 10° to the left of straight ahead.
 * The metrics must recover that mount from the IMU alone.
 */
function syntheticDrive({ pitchDeg = -5, yawDeg = 10, seconds = 180 } = {}) {
  let clock = 0;
  const rec = DriveLog.recorder(
    {
      source: { kind: 'phone', app: 'test' },
      cameras: [{ id: 'front', position: 'front', fov: 68, width: 1280, height: 720, fps: 10, orientation: 'landscape-left', mount: { x: 1.6, y: 0, z: 1.3, yaw: yawDeg, pitch: pitchDeg, roll: 0 } }],
    },
    { now: () => clock },
  );
  const D = Math.PI / 180;
  // camera basis in the vehicle frame (F, L, U)
  const p = pitchDeg * D;
  const y = yawDeg * D;
  const fwd = [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), Math.sin(p)];
  const upImg = [-Math.sin(p) * Math.cos(y), -Math.sin(p) * Math.sin(y), Math.cos(p)];
  const rightImg = [Math.sin(y), -Math.cos(y), 0];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const toDevice = (v) => [dot(v, upImg), -dot(v, rightImg), -dot(v, fwd)];
  let lat = 28.6304;
  let lon = 77.2177;
  let v = 0;
  let heading = 90;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  const profile = (t) => {
    // stop → accelerate → cruise → hard brake → stop, repeated
    const c = t % 60;
    if (c < 5) return 0;
    if (c < 15) return 2.0;
    if (c < 40) return 0;
    if (c < 44) return -4.5;
    return 0;
  };
  for (let k = 0; k <= seconds * 50; k++) {
    clock = k * 20;
    const t = clock / 1000;
    let a = profile(t);
    if (v <= 0 && a < 0) a = 0;
    v = Math.max(0, v + a * 0.02);
    const turn = v > 3 && t % 30 > 20 && t % 30 < 23 ? 0.12 : 0; // rad/s: gentle left turns
    heading = (heading - (turn * 0.02 * 180) / Math.PI + 360) % 360;
    lat += (v * 0.02 * Math.cos(heading * D)) / 111320;
    lon += (v * 0.02 * Math.sin(heading * D)) / (111320 * Math.cos(lat * D));
    const sf = toDevice([a, v * turn, 9.80665]);
    rec.push('imu', { ax: sf[0] + rnd() * 0.05, ay: sf[1] + rnd() * 0.05, az: sf[2] + rnd() * 0.05, gx: 0, gy: 0, gz: 0 });
    if (k % 50 === 0) rec.push('gps', { lat: lat + rnd() * 2e-6, lon: lon + rnd() * 2e-6, acc: 4 + Math.abs(rnd()), speed: v, heading });
    if (k % 5 === 0) rec.frame('front', new Uint8Array([0xff, 0xd8, k & 255, 0xff, 0xd9]));
  }
  return rec.finish();
}

test('metrics recover the camera mount and driving events from telemetry', () => {
  const log = syntheticDrive();
  const m = log.metrics;
  assert.ok(Math.abs(m.imu.mount.pitchDeg - -5) < 1, `pitch ${m.imu.mount.pitchDeg}`);
  assert.ok(Math.abs(m.imu.mount.rollDeg) < 1, `roll ${m.imu.mount.rollDeg}`);
  assert.ok(m.imu.alignment, 'alignment estimated');
  // the car's forward axis is 10° to the right of a camera turned 10° left
  assert.ok(Math.abs(m.imu.alignment.yawDeg - -10) < 4, `yaw ${m.imu.alignment.yawDeg}`);
  assert.equal(m.imu.alignment.confidence, 'high');
  assert.ok(Math.abs(m.imu.gravity.errorPct) < 1);
  assert.equal(m.driving.events.hardBrake, 3);
  assert.equal(m.driving.events.hardAccel, 0);
  assert.equal(m.cameras[0].calibration, 'estimated');
  assert.ok(Math.abs(m.cameras[0].fps - 10) < 0.1);
  assert.ok(m.score >= 80, `score ${m.score}`);
  assert.equal(m.accepted, true);
  assert.ok(log.validate().ok, JSON.stringify(log.validate().errors));
});

test('zip round trip keeps manifest, telemetry and frames byte-exact', async () => {
  const log = syntheticDrive({ seconds: 40 });
  const zip = log.toZip();
  const back = await DriveLog.fromZip(zip);
  assert.deepEqual(back.manifest, log.manifest);
  assert.equal(back.records.length, log.records.length);
  assert.deepEqual(back.records[123], log.records[123]);
  assert.equal(back.files.size, log.files.size);
  assert.deepEqual(back.files.get('frames/front/000003.jpg'), log.files.get('frames/front/000003.jpg'));
  assert.ok(back.validate().ok);
});

test('zip reader rejects corruption and path traversal', async () => {
  const zip = writeZip([{ name: 'a.txt', data: 'hello world' }]);
  const bad = zip.slice();
  bad[30 + 'a.txt'.length + 3] ^= 0xff; // flip a byte of the file contents
  await assert.rejects(readZip(bad), /CRC/);
  assert.throws(() => writeZip([{ name: '../evil', data: 'x' }]), /bad file name/);
  await assert.rejects(readZip(new Uint8Array(100)), /not a zip/);
});

test('privacy trims the start and end of the drive', () => {
  const log = syntheticDrive({ seconds: 120 });
  const priv = log.privacy({ trimEndsM: 150 });
  const fixes = priv.records.filter((r) => r.type === 'gps');
  const origFixes = log.records.filter((r) => r.type === 'gps');
  const start = origFixes[0];
  const end = origFixes[origFixes.length - 1];
  for (const f of fixes) {
    assert.ok(haversine(start.lat, start.lon, f.lat, f.lon) >= 150 - 20);
    assert.ok(haversine(end.lat, end.lon, f.lat, f.lon) >= 150 - 20);
  }
  assert.ok(priv.removed > 0);
  assert.equal(priv.records[0].t, 0);
  // frames inside the hidden stretches are gone from the archive too
  const frameFiles = new Set(priv.records.filter((r) => r.type === 'frame').map((r) => r.file));
  for (const name of priv.files.keys()) assert.ok(frameFiles.has(name));
  assert.equal(priv.manifest.createdAt.endsWith(':00.000Z'), true);
});

test('GPX, NMEA and CSV importers', () => {
  const gpx = `<?xml version="1.0"?><gpx version="1.1"><trk><trkseg>
    <trkpt lat="28.6139" lon="77.2090"><ele>216</ele><time>2026-12-01T08:00:00Z</time><extensions><gpxtpx:speed>10.5</gpxtpx:speed></extensions></trkpt>
    <trkpt lat="28.6140" lon="77.2091"><time>2026-12-01T08:00:01Z</time></trkpt>
    <trkpt lat="28.6141" lon="77.2092"><time>2026-12-01T08:00:02Z</time></trkpt></trkseg></trk></gpx>`;
  const g = parseGPX(gpx);
  assert.equal(g.records.length, 3);
  assert.equal(g.records[0].speed, 10.5);
  assert.equal(g.records[0].alt, 216);
  assert.equal(g.records[2].t, 2000);
  assert.equal(g.startTime, '2026-12-01T08:00:00.000Z');

  const sum = (body) => {
    let x = 0;
    for (const ch of body) x ^= ch.charCodeAt(0);
    return `$${body}*${x.toString(16).toUpperCase().padStart(2, '0')}`;
  };
  const nmea = [
    sum('GPGGA,080000.00,2836.8340,N,07712.5400,E,1,09,0.9,216.0,M,-35.0,M,,'),
    sum('GPRMC,080000.00,A,2836.8340,N,07712.5400,E,20.0,045.0,011226,,,A'),
    sum('GPRMC,080001.00,A,2836.8350,N,07712.5410,E,20.0,045.0,011226,,,A'),
    sum('GPRMC,080002.00,V,,,,,,,011226,,,N'),
    '$GPRMC,080003.00,A,2836.8360,N,07712.5420,E,20.0,045.0,011226,,,A*00', // bad checksum: skipped
  ].join('\n');
  const n = parseNMEA(nmea);
  assert.equal(n.records.length, 2);
  assert.ok(Math.abs(n.records[0].lat - 28.6139) < 1e-4);
  assert.ok(Math.abs(n.records[0].speed - 20 * 0.514444) < 1e-6);
  assert.equal(n.records[1].t, 1000);
  assert.equal(n.skipped, 1);

  const csv = 'timestamp,latitude,longitude,speed_kmh\n1764576000,28.61,77.20,36\n1764576001,28.6101,77.2001,40\n';
  const c = parseCSV(csv);
  assert.equal(c.records.length, 2);
  assert.equal(c.records[0].speed, 10);
  assert.throws(() => parseCSV('a,b\n1,2\n'), /time, lat and lon/);
});

test('validation catches bad manifests and records', () => {
  const log = new DriveLog(createManifest({ source: { kind: 'spaceship' }, license: 'proprietary' }), [
    { t: 10, type: 'gps', lat: 0, lon: 0 },
    { t: 5, type: 'gps', lat: 28.6, lon: 77.2 },
    { t: 20, type: 'warp' },
  ]);
  const v = log.validate();
  assert.equal(v.ok, false);
  const msgs = v.errors.map((e) => `${e.path}: ${e.message}`).join('\n');
  assert.match(msgs, /source.kind/);
  assert.match(msgs, /license/);
  assert.match(msgs, /no fix/);
  assert.match(msgs, /backwards/);
  assert.match(msgs, /unknown type "warp"/);
});

test('a log with no GPS is never accepted', () => {
  const m = computeMetrics(createManifest(), [{ t: 0, type: 'event', kind: 'note' }, { t: 90000, type: 'event', kind: 'note' }]);
  assert.equal(m.accepted, false);
  assert.ok(m.issues.some((i) => i.code === 'no_gps'));
});
