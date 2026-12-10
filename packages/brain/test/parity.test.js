// Parity: the Rust/WebAssembly brain must make the same decisions as the JavaScript
// reference implementation, tick for tick, on the same recorded inputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as js from '../../autopilot/src/index.js';
import * as rs from '../src/index.js';
import { city, CAMERAS, record } from './scenario.js';

assert.ok(rs.available, `wasm brain failed to load: ${rs.loadError}`);

const close = (a, b, tol, what) => {
  if (a === b) return;
  assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(a)), `${what}: js=${a} rust=${b}`);
};

test('route + lane path parity on a city grid', () => {
  const g = city();
  const json = g.toJSON();
  let checked = 0;
  for (let i = 0; i < 40; i++) {
    const pose = { x: (i * 37) % 360, y: ((i * 53) % 4) * 90 + 1.75, yaw: i % 2 ? 0 : Math.PI };
    const target = { x: (i * 71) % 360, y: (i * 29) % 360 };
    const jr = g.routeFromPose(pose, target);
    const rr = rs.route(json, pose, target);
    assert.deepEqual(rr.route, jr, `route ${i}`);
    if (!jr || jr.length < 2) continue;
    const jp = g.buildLanePath(jr);
    assert.equal(rr.path.points.length, jp.points.length);
    rr.path.points.forEach((p, k) => {
      close(p.x, jp.points[k].x, 1e-9, 'x');
      close(p.y, jp.points[k].y, 1e-9, 'y');
    });
    assert.deepEqual(rr.path.events.map((e) => e.nodeId), jp.events.map((e) => e.nodeId));
    rr.path.speedLimits.forEach((l, k) => close(l.s, jp.speedLimits[k].s, 1e-9, 'limit s'));
    checked++;
  }
  assert.ok(checked > 20);
});

test('closed-loop drive: Rust makes the same decisions as JavaScript on every tick', () => {
  const { path, inputs } = record();
  const jsAp = new js.Autopilot({ cameras: CAMERAS.map((c) => new js.CameraModel(c)), criticalSensors: ['front'] });
  const rsAp = new rs.Autopilot({ cameras: CAMERAS, criticalSensors: ['front'] });
  jsAp.setRoute(path);
  rsAp.setRoute(path);
  const jsEv = [];
  const rsEv = [];
  jsAp.safety.onChange((e) => jsEv.push(`${e.prev}>${e.state}:${e.reason}`));
  rsAp.safety.onChange((e) => rsEv.push(`${e.prev}>${e.state}:${e.reason}`));
  const modes = new Set();
  let maxTracks = 0;
  for (const { input, engage } of inputs) {
    const a = jsAp.tick(input);
    const b = rsAp.tick(input);
    const at = `t=${input.t}`;
    assert.equal(b.plan.mode, a.plan.mode, `${at} mode`);
    close(a.plan.steer, b.plan.steer, 1e-6, `${at} steer`);
    close(a.plan.accel, b.plan.accel, 1e-6, `${at} accel`);
    close(a.plan.targetSpeed, b.plan.targetSpeed, 1e-6, `${at} targetSpeed`);
    assert.equal(b.plan.lead?.kind, a.plan.lead?.kind, `${at} lead kind`);
    assert.equal(b.plan.lead?.id, a.plan.lead?.id, `${at} lead id`);
    assert.equal(b.plan.signal?.state, a.plan.signal?.state, `${at} signal`);
    assert.equal(b.command.state, a.command.state, `${at} safety state`);
    close(a.command.steer, b.command.steer, 1e-6, `${at} cmd steer`);
    close(a.command.accel, b.command.accel, 1e-6, `${at} cmd accel`);
    assert.equal(b.tracks.length, a.tracks.length, `${at} tracks`);
    a.tracks.forEach((tr, i) => {
      assert.equal(b.tracks[i].id, tr.id);
      close(tr.x, b.tracks[i].x, 1e-6, `${at} track x`);
      close(tr.vx, b.tracks[i].vx, 1e-6, `${at} track vx`);
    });
    assert.equal(b.lights.length, a.lights.length, `${at} lights`);
    if (engage) {
      assert.deepEqual(rsAp.engage(input.t), jsAp.engage(input.t), `${at} engage`);
    }
    modes.add(a.plan.mode);
    maxTracks = Math.max(maxTracks, a.tracks.length);
  }
  assert.deepEqual(rsEv, jsEv, 'safety transitions');
  assert.equal(rsAp.safety.state, jsAp.safety.state);
  // the scenario must actually exercise the interesting behaviour
  for (const m of ['CRUISE', 'FOLLOW', 'STOP_SIGNAL']) assert.ok(modes.has(m), `scenario covers ${m} (got ${[...modes]})`);
  assert.ok(maxTracks >= 2);
  assert.ok(jsEv.some((e) => e.includes('override')));
  rsAp.dispose();
});

test('bandwidth allocation parity', () => {
  const sensors = [
    { id: 'front', priority: 5, width: 1280, height: 720 },
    { id: 'rear', priority: 3, width: 1280, height: 720, calibration: 1.3 },
    { id: 'left', priority: 3, width: 640, height: 480, maxFps: 20 },
    { id: 'cabin', width: 640, height: 480 },
  ];
  for (const kbps of [300, 1500, 4000, 12000]) assert.deepEqual(rs.allocateBandwidth(sensors, kbps), js.allocateBandwidth(sensors, kbps));
});

test('safety facade mirrors the supervisor (watchdog -> MRM -> FAULT)', () => {
  const ap = new rs.Autopilot({ safety: { sensorTimeoutMs: 300 }, criticalSensors: ['front'] });
  assert.equal(ap.engage(0).ok, false);
  ap.setRoute({ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], events: [] });
  ap.tick({ t: 0, pose: { x: 0, y: 0, yaw: 0 }, speed: 0, detections: { front: [] } });
  // camera "front" is not registered, so no heartbeat yet
  assert.equal(ap.engage(10).ok, false);
  ap.addCamera({ id: 'front', width: 640, height: 360, fov: 90, mount: { x: 1.8, z: 1.3 } });
  ap.tick({ t: 20, pose: { x: 0, y: 0, yaw: 0 }, speed: 5, detections: { front: [] } });
  assert.equal(ap.engage(20).ok, true);
  assert.equal(ap.safety.state, 'ENGAGED');
  const c = ap.safety.filter({ steer: 0, accel: 1 }, 900, 5);
  assert.equal(c.state, 'MRM');
  assert.equal(ap.safety.state, 'MRM');
  ap.safety.filter(null, 950, 0);
  assert.equal(ap.safety.state, 'FAULT');
  assert.equal(ap.safety.health(950).ok, false);
  ap.safety.resetFault();
  assert.equal(ap.safety.state, 'DISENGAGED');
  ap.dispose();
});

test('pedestrian yield and emergency braking: Rust matches JavaScript', () => {
  const cam = new js.CameraModel(CAMERAS[0]);
  const path = new js.Path([{ x: 0, y: 0 }, { x: 400, y: 0 }]);
  const run = (Ap, opts) => {
    const ap = new Ap(opts);
    ap.setRoute(path);
    const st = { x: 0, y: 0, yaw: 0, v: 11 };
    const out = [];
    let carX = null;
    for (let k = 0; k < 500; k++) {
      const t = k * 50;
      const actors = [];
      // pedestrian walks into the lane at x=70 from t=1.5 s
      actors.push({ cls: 'person', x: 70, y: t < 1500 ? 7 : Math.max(-7, 7 - ((t - 1500) / 1000) * 1.5), h: 1.7, w: 0.5 });
      // a car appears stopped 16 m ahead at t=14 s (cut-in), stays
      if (t >= 14000) actors.push({ cls: 'car', x: (carX ??= st.x + 16), y: 0, h: 1.5, w: 1.8 });
      const list = [];
      for (const a of actors) {
        const e = js.toEgo(st, a.x, a.y);
        const top = cam.project(e.x, e.y, a.h);
        const bot = cam.project(e.x, e.y, 0);
        if (!top || !bot) continue;
        const w = Math.max(4, (a.w * cam.fx) / bot.depth);
        list.push({ cls: a.cls, score: 0.9, bbox: [bot.u - w / 2, top.v, w, Math.min(cam.height, bot.v) - top.v] });
      }
      const r = ap.tick({ t, pose: { x: st.x, y: st.y, yaw: st.yaw }, speed: st.v, detections: { front: list } });
      if (k === 0) ap.engage(t);
      out.push(r);
      js.bicycleStep(st, r.command.steer, r.command.accel, 0.05);
    }
    return out;
  };
  const opts = { cameras: [CAMERAS[0]], criticalSensors: ['front'] };
  const a = run(js.Autopilot, { ...opts, cameras: [cam] });
  const b = run(rs.Autopilot, opts);
  const modes = new Set();
  a.forEach((x, i) => {
    assert.equal(b[i].plan.mode, x.plan.mode, `tick ${i} mode`);
    close(x.command.accel, b[i].command.accel, 1e-6, `tick ${i} accel`);
    close(x.command.steer, b[i].command.steer, 1e-6, `tick ${i} steer`);
    modes.add(x.plan.mode);
  });
  for (const m of ['YIELD', 'AEB']) assert.ok(modes.has(m), `covers ${m} (got ${[...modes]})`);
});
