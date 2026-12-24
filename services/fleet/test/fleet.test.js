import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFleet } from '../src/server.js';

test('fleet accepts reports, clusters hazards and persists them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'talos-fleet-'));
  const fleet = await createFleet({ port: 0, token: 't', dataDir: dir, log: {} });
  const base = `http://127.0.0.1:${fleet.port}`;
  const post = (body, token = 't') =>
    fetch(`${base}/v1/reports`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });

  assert.equal((await post({ kind: 'hazard', type: 'pothole', at: { lat: 1, lon: 2 } }, 'wrong')).status, 401);
  assert.equal((await post({ kind: 'nope' })).status, 422);
  assert.equal((await post({ kind: 'hazard', type: 'pothole', at: { lat: 37.77, lon: -122.41 }, vehicleId: 'a' })).status, 201);
  assert.equal((await post({ kind: 'hazard', type: 'pothole', at: { lat: 37.77001, lon: -122.41001 }, vehicleId: 'b' })).status, 201);
  assert.equal((await post({ kind: 'ride', distanceM: 1500, engagedM: 1200, vehicleId: 'a', disengagements: [{ reason: 'x', at: { lat: 37.8, lon: -122.4 } }], events: [] })).status, 201);

  const { hazards } = await (await fetch(`${base}/v1/hazards?bbox=-123,37,-122,38`)).json();
  const pothole = hazards.find((h) => h.type === 'pothole');
  assert.equal(pothole.count, 2, 'nearby reports cluster into one hazard');
  assert.equal(pothole.vehicles, 2);
  assert.ok(hazards.some((h) => h.type === 'disengagement'));
  const stats = await (await fetch(`${base}/v1/stats`)).json();
  assert.equal(stats.rides, 1);
  assert.equal(stats.kmPerDisengagement, 1.2);
  await fleet.close();

  // restart: state is rebuilt from the JSONL log
  const again = await createFleet({ port: 0, token: 't', dataDir: dir, log: {} });
  assert.equal(again.store.stats().rides, 1);
  assert.equal(again.store.queryHazards().length, 2);
  await again.close();
});

test('fleet scores, stores and de-duplicates drive-log contributions', async () => {
  const { DriveLog } = await import('@talos/datalog');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'talos-contrib-'));
  const fleet = await createFleet({ port: 0, token: 't', dataDir: dir, uploadsPerHour: 3, log: {} });
  const base = `http://127.0.0.1:${fleet.port}`;
  // a short phone drive: 1 Hz GPS, 10 fps camera
  let clock = 0;
  const rec = DriveLog.recorder({ source: { kind: 'phone', app: 'test' }, region: { country: 'IN', city: 'Delhi' }, cameras: [{ id: 'front', position: 'front', fov: 70, width: 640, height: 360, fps: 10, mount: { x: 1.5, y: 0, z: 1.3, yaw: 0, pitch: 0 } }] }, { now: () => clock });
  for (let i = 0; i <= 900; i++) {
    clock = i * 100;
    if (i % 10 === 0) rec.push('gps', { lat: 28.6 + i * 1e-5, lon: 77.2, acc: 5, speed: 11 });
    rec.frame('front', new Uint8Array([0xff, 0xd8, i & 255, 0xff, 0xd9]));
  }
  const zip = rec.finish().toZip();
  const up = (body, type = 'application/zip') => fetch(`${base}/v1/contributions`, { method: 'POST', headers: { 'content-type': type }, body });

  const first = await up(zip);
  assert.equal(first.status, 201);
  const s = await first.json();
  assert.equal(s.accepted, true);
  assert.equal(s.region.city, 'Delhi');
  assert.ok(s.score > 50);
  assert.equal(s.lat, undefined, 'summaries never carry coordinates');

  const again = await up(zip);
  assert.equal(again.status, 200);
  assert.equal((await again.json()).duplicate, true);

  assert.equal((await up(new Uint8Array([1, 2, 3]))).status, 422);
  assert.equal((await up(zip, 'text/plain')).status, 429, 'rate limit (3 per hour) applies before anything else');

  const list = await (await fetch(`${base}/v1/contributions`)).json();
  assert.equal(list.contributions.length, 1);
  const report = await (await fetch(`${base}/v1/contributions/${s.id}`)).json();
  assert.equal(report.metrics.cameras[0].frames, 901);
  const stats = await (await fetch(`${base}/v1/contributions/stats`)).json();
  assert.equal(stats.accepted, 1);
  assert.equal(stats.bySource.phone, 1);
  assert.ok(fs.existsSync(path.join(dir, 'contributions', 'accepted', `${s.id}.talos.zip`)));
  await fleet.close();
  const restarted = await createFleet({ port: 0, dataDir: dir, log: {} });
  assert.equal(restarted.contributions.stats().accepted, 1);
  await restarted.close();
});

test('hardening: spoofed X-Forwarded-For does not reset the rate limit; bad ?limit= is clamped', async () => {
  const fleet = await createFleet({ port: 0, host: '127.0.0.1', token: 't', uploadsPerHour: 2, log: {} });
  const base = `http://127.0.0.1:${fleet.port}`;
  try {
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      const r = await fetch(`${base}/v1/contributions`, { method: 'POST', headers: { 'content-type': 'application/zip', 'x-forwarded-for': `10.0.0.${i}` }, body: new Uint8Array([1, 2, 3]) });
      statuses.push(r.status);
    }
    assert.deepEqual(statuses, [422, 422, 429, 429], 'a new fake IP per request must not buy new uploads');
    for (const q of ['abc', '-5', '0', '1e9']) {
      const r = await fetch(`${base}/v1/rides?limit=${q}`);
      assert.equal(r.status, 200, `limit=${q}`);
    }
    assert.equal((await fetch(`${base}/v1/reports`, { method: 'POST', headers: { authorization: 'Bearer tt' }, body: '{}' })).status, 401, 'a token that only shares a prefix is rejected');
  } finally {
    await fleet.close();
  }
});

test('hardening: the default dev-token only works from this machine', async () => {
  const os = await import('node:os');
  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
  const fleet = await createFleet({ port: 0, host: '0.0.0.0', log: {} });
  const report = { kind: 'hazard', type: 'pothole', at: { lat: 28.6, lon: 77.2 } };
  const post = (host) => fetch(`http://${host}:${fleet.port}/v1/reports`, { method: 'POST', headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' }, body: JSON.stringify(report) });
  try {
    assert.equal((await post('127.0.0.1')).status, 201);
    if (lan) assert.equal((await post(lan)).status, 403, `from ${lan}`);
  } finally {
    await fleet.close();
  }
});
