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
