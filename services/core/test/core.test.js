import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { RoadGraph, bicycleStep } from '@talos/autopilot';
import { encodeFrame, encodeGnss, FrameKind } from '@talos/protocol';
import { createCore } from '../src/server.js';
import { createFleet } from '../../fleet/src/server.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const open = (url) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
const nextMessage = (ws, pred) =>
  new Promise((resolve) => {
    const on = (data, isBinary) => {
      if (isBinary) return;
      const m = JSON.parse(data.toString());
      if (pred(m)) {
        ws.off('message', on);
        resolve(m);
      }
    };
    ws.on('message', on);
  });

function grid() {
  const g = new RoadGraph();
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) g.addNode(`${i},${j}`, i * 100, j * 100);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      if (i < 2) g.addEdge(`${i},${j}`, `${i + 1},${j}`);
      if (j < 2) g.addEdge(`${i},${j}`, `${i},${j + 1}`);
    }
  return g;
}

test('simulator closed loop through TALOS Core: route, engage, drive, arrive, report', async () => {
  const fleet = await createFleet({ port: 0, token: 'tok', log: {} });
  const core = await createCore({ port: 0, host: '127.0.0.1', log: 'silent', vehicle: 'sim', fleetUrl: `http://127.0.0.1:${fleet.port}`, fleetToken: 'tok' });
  const base = `127.0.0.1:${core.port}`;
  try {
    const sim = await open(`ws://${base}/ws/sim`);
    const hello = nextMessage(sim, (m) => m.type === 'hello');
    sim.send(JSON.stringify({
      type: 'hello',
      role: 'vehicle',
      geo: { lat0: 37.7749, lon0: -122.4194 },
      graph: grid().toJSON(),
      cameras: [{ id: 'sim-front', position: 'front', width: 640, height: 360, fov: 90 }],
    }));
    assert.deepEqual((await hello).cameras, ['sim-front']);

    const car = { x: 30, y: 1.75, yaw: 0, v: 0 };
    let cmd = { steer: 0, accel: 0, active: false };
    sim.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type === 'control') cmd = m;
    });
    const tickSim = () => sim.send(JSON.stringify({ type: 'sim_state', pose: car, speed: car.v, detections: { 'sim-front': [] } }));
    tickSim();
    await sleep(100);

    const dest = await (await fetch(`http://${base}/api/destination`, { method: 'POST', body: JSON.stringify({ x: 200, y: 100 }) })).json();
    assert.equal(dest.ok, true, JSON.stringify(dest));
    tickSim();
    const eng = await (await fetch(`http://${base}/api/engage`, { method: 'POST', body: '{}' })).json();
    assert.equal(eng.ok, true, JSON.stringify(eng));

    // run the vehicle in (faster than) real time against the core's commands
    for (let k = 0; k < 1500 && core.brain.ride; k++) {
      if (cmd.active) bicycleStep(car, cmd.steer, cmd.accel, 0.05);
      tickSim();
      await sleep(5);
      if (k % 4 === 0) await sleep(50); // let the 20 Hz control loop catch up
    }
    const status = await (await fetch(`http://${base}/api/status`)).json();
    assert.ok(Math.hypot(car.x - 200, car.y - 100) < 12, `arrived near goal: ${car.x.toFixed(1)},${car.y.toFixed(1)} (${status.plan?.mode}, ${status.safety.state})`);
    assert.equal(status.loop.engine, process.env.TALOS_BRAIN_ENGINE === 'js' ? 'js' : 'rust-wasm', 'brain engine');
    await sleep(300);
    const stats = await (await fetch(`http://127.0.0.1:${fleet.port}/v1/stats`)).json();
    assert.equal(stats.rides, 1, 'ride report reached the fleet server');
    sim.close();
  } finally {
    await core.close();
    await fleet.close();
  }
});

test('phone sensor: registration, bandwidth config, GNSS localisation, viewer frame fan-out', async () => {
  const core = await createCore({ port: 0, host: '127.0.0.1', log: 'silent', vehicle: 'dryrun', fleetUrl: '', bandwidthKbps: 3000 });
  const base = `127.0.0.1:${core.port}`;
  try {
    const viewer = await open(`ws://${base}/ws/viewer`);
    const gotFrame = new Promise((resolve) => viewer.on('message', (d, bin) => bin && resolve(d)));

    const phone = await open(`ws://${base}/ws/sensor`);
    const cfg = nextMessage(phone, (m) => m.type === 'config');
    phone.send(JSON.stringify({ type: 'hello', name: 'Pixel', source: 'phone', position: 'front', width: 1280, height: 720, fov: 70, kinds: ['camera', 'gnss'] }));
    const config = await cfg;
    assert.ok(config.fps >= 2 && config.quality > 0 && config.kbps <= 3000);

    const jpeg = new Uint8Array(20000).fill(7);
    phone.send(encodeFrame({ kind: FrameKind.JPEG, seq: 1, width: 1280, height: 720 }, jpeg));
    phone.send(encodeGnss({ lat: 37.7749, lon: -122.4194, speed: 0 }));
    const frame = await gotFrame;
    const hlen = (frame[0] << 8) | frame[1];
    assert.equal(JSON.parse(frame.subarray(2, 2 + hlen).toString()).sensor, config.id);

    await sleep(50);
    const s = await (await fetch(`http://${base}/api/status`)).json();
    assert.equal(s.sensors.length, 1);
    assert.equal(s.sensors[0].source, 'phone');
    assert.equal(s.localization.source, 'gnss');
    assert.ok(Math.abs(s.localization.latLon.lat - 37.7749) < 1e-6);
    // engagement is allowed only with a route
    const eng = await (await fetch(`http://${base}/api/engage`, { method: 'POST', body: '{}' })).json();
    assert.equal(eng.ok, false);
    phone.close();
    viewer.close();
  } finally {
    await core.close();
  }
});

test('simulator video: each binary frame goes to the camera named by the preceding video message', async () => {
  const core = await createCore({ port: 0, host: '127.0.0.1', log: 'silent', vehicle: 'sim', fleetUrl: 'http://127.0.0.1:9' });
  const base = `127.0.0.1:${core.port}`;
  try {
    const sim = await open(`ws://${base}/ws/sim`);
    const hello = nextMessage(sim, (m) => m.type === 'hello');
    sim.send(JSON.stringify({
      type: 'hello',
      role: 'vehicle',
      geo: { lat0: 37.7749, lon0: -122.4194 },
      cameras: ['front', 'left', 'rear'].map((p) => ({ id: `sim-${p}`, position: p, width: 640, height: 360, fov: 90 })),
    }));
    await hello;
    const jpeg = (n) => encodeFrame({ kind: FrameKind.JPEG, seq: n, width: 640, height: 360 }, new Uint8Array(1000 + n).fill(1));
    sim.send(JSON.stringify({ type: 'video', camera: 'left' })); // matched by position
    sim.send(jpeg(1));
    sim.send(JSON.stringify({ type: 'video', camera: 'sim-rear' })); // matched by id
    sim.send(jpeg(2));
    sim.send(jpeg(3)); // no video message: legacy behaviour, front camera
    await sleep(80);
    const s = await (await fetch(`http://${base}/api/status`)).json();
    const frames = Object.fromEntries(s.sensors.map((x) => [x.id, x.stats.frames]));
    assert.deepEqual(frames, { 'sim-front': 1, 'sim-left': 1, 'sim-rear': 1 });
    sim.close();
  } finally {
    await core.close();
  }
});

test('static hosting serves the web apps and blocks everything else', async () => {
  const core = await createCore({ port: 0, host: '127.0.0.1', log: 'silent', vehicle: 'dryrun', fleetUrl: '' });
  const base = `http://127.0.0.1:${core.port}`;
  try {
    const r = await fetch(`${base}/`, { redirect: 'manual' });
    assert.equal(r.status, 302);
    assert.equal((await fetch(`${base}/packages/autopilot/src/index.js`)).status, 200);
    assert.equal((await fetch(`${base}/services/core/src/config.js`)).status, 404);
    assert.equal((await fetch(`${base}/apps/web/../../package.json`)).status, 404);
  } finally {
    await core.close();
  }
});

test('vehicle link: no engage without an actuation path; losing it while engaged disengages', async () => {
  const core = await createCore({ port: 0, host: '127.0.0.1', log: 'silent', vehicle: 'sim', fleetUrl: '' });
  const base = `127.0.0.1:${core.port}`;
  try {
    // no simulator attached: the sim adapter has no socket, so it reports connected = false
    const refused = await (await fetch(`http://${base}/api/engage`, { method: 'POST', body: '{}' })).json();
    assert.equal(refused.ok, false);
    assert.match(refused.reason, /vehicle not connected/);

    const sim = await open(`ws://${base}/ws/sim`);
    const hello = nextMessage(sim, (m) => m.type === 'hello');
    sim.send(JSON.stringify({ type: 'hello', role: 'vehicle', geo: { lat0: 37.7749, lon0: -122.4194 }, graph: grid().toJSON(), cameras: [{ id: 'sim-front', position: 'front', width: 640, height: 360, fov: 90 }] }));
    await hello;
    const car = { x: 30, y: 1.75, yaw: 0, v: 0 };
    const tickSim = () => sim.send(JSON.stringify({ type: 'sim_state', pose: car, speed: 0, detections: { 'sim-front': [] } }));
    tickSim();
    await sleep(100);
    await fetch(`http://${base}/api/destination`, { method: 'POST', body: JSON.stringify({ x: 200, y: 100 }) });
    tickSim();
    const eng = await (await fetch(`http://${base}/api/engage`, { method: 'POST', body: '{}' })).json();
    assert.equal(eng.ok, true, JSON.stringify(eng));

    sim.close(); // the actuation path drops while engaged
    await sleep(250);
    const s = await (await fetch(`http://${base}/api/status`)).json();
    assert.equal(s.safety.state, 'DISENGAGED');
    assert.match(s.safety.reason, /vehicle link lost/);
  } finally {
    await core.close();
  }
});
