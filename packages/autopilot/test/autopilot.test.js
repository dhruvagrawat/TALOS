import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Path, RoadGraph, CameraModel, Tracker, Planner, PlannerMode, SafetySupervisor, SafetyState,
  allocateBandwidth, Autopilot, bicycleStep, toEgo, toWorld, LocalProjection, idmAccel,
} from '../src/index.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}±${tol}, got ${a}`);

function grid(n = 4, spacing = 100) {
  const g = new RoadGraph();
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) g.addNode(`${i},${j}`, i * spacing, j * spacing, { signal: true });
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      if (i + 1 < n) g.addEdge(`${i},${j}`, `${i + 1},${j}`);
      if (j + 1 < n) g.addEdge(`${i},${j}`, `${i},${j + 1}`);
    }
  return g;
}

test('ego/world transforms are inverse and right-handed (y = right)', () => {
  const pose = { x: 10, y: 5, yaw: 0.7 };
  const w = toWorld(pose, 3, -2);
  const e = toEgo(pose, w.x, w.y);
  near(e.x, 3, 1e-9);
  near(e.y, -2, 1e-9);
  // facing +x, a point at +y is on the right
  near(toEgo({ x: 0, y: 0, yaw: 0 }, 0, 5).y, 5, 1e-9);
});

test('local projection round-trips lat/lon', () => {
  const p = new LocalProjection(37.7749, -122.4194);
  const xy = p.toLocal(37.7759, -122.4180);
  const ll = p.toLatLon(xy.x, xy.y);
  near(ll.lat, 37.7759, 1e-9);
  near(ll.lon, -122.418, 1e-9);
  assert.ok(xy.y < 0, 'north is -y');
  near(p.yawToHeading(p.headingToYaw(37)), 37, 1e-9);
});

test('path projection, lateral sign and arc length', () => {
  const path = new Path([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  const p = path.project(30, 2);
  near(p.s, 30, 1e-9);
  near(p.lateral, 2, 1e-9, 'point at +y is right of a +x path');
  near(path.pointAt(55).x, 55, 1e-9);
});

test('A* finds the shortest grid route and lane path stays on the right', () => {
  const g = grid();
  const route = g.shortestPath('0,0', '3,3');
  assert.equal(route.length, 7);
  const path = g.buildLanePath(['0,0', '1,0', '2,0'], { laneOffset: 1.75 });
  // heading +x, right side is +y
  near(path.project(50, 1.75).lateral, 0, 1e-6);
  assert.ok(path.events.some((e) => e.nodeId === '1,0'), 'intersection annotated');
  const turn = g.buildLanePath(['0,0', '1,0', '1,1']);
  near(turn.length, 200, 15, 'turn path length');
});

test('camera ground-plane ranging recovers object distance', () => {
  const cam = new CameraModel({ id: 'front', width: 640, height: 360, fov: 90, mount: { x: 1.8, y: 0, z: 1.3, yaw: 0, pitch: 0 } });
  for (const [x, y] of [[20, 0], [35, -3], [12, 2.5]]) {
    const top = cam.project(x, y, 1.5);
    const bottom = cam.project(x, y, 0);
    const bbox = [bottom.u - 20, top.v, 40, bottom.v - top.v];
    const loc = cam.locate({ bbox, cls: 'car' });
    near(loc.x, x, 0.05, 'x');
    near(loc.y, y, 0.05, 'y');
    assert.equal(loc.method, 'ground-plane');
  }
});

test('camera ranging works for side and pitched cameras, and object-height fallback', () => {
  const right = new CameraModel({ id: 'right', width: 640, height: 480, fov: 100, mount: { x: 0.5, y: 0.9, z: 1.2, yaw: 90, pitch: 6 } });
  const top = right.project(3, 8, 1.7);
  const bottom = right.project(3, 8, 0);
  const loc = right.locate({ bbox: [bottom.u - 10, top.v, 20, bottom.v - top.v], cls: 'person' });
  near(loc.x, 3, 0.05);
  near(loc.y, 8, 0.05);
  // clipped bottom -> object height method
  const front = new CameraModel({ id: 'f', width: 640, height: 360, fov: 90, mount: { x: 0, y: 0, z: 1.3 } });
  const t2 = front.project(6, 0, 1.5);
  const b2 = front.project(6, 0, 0);
  const loc2 = front.locate({ bbox: [300, t2.v, 40, 360 - t2.v], cls: 'car' });
  assert.equal(loc2.method, 'object-height');
  assert.ok(loc2.x > 2 && loc2.x < 12, `rough range ${loc2.x}`);
  assert.ok(b2.v > 0);
});

test('tracker fuses two cameras into one track and estimates velocity', () => {
  const tracker = new Tracker();
  const camA = new CameraModel({ id: 'a', width: 640, height: 360, fov: 90, mount: { x: 1.8, y: 0, z: 1.3 } });
  const camB = new CameraModel({ id: 'b', width: 640, height: 360, fov: 90, mount: { x: 1.6, y: 0.8, z: 1.2, yaw: 45 } });
  const pose = { x: 0, y: 0, yaw: 0 };
  const det = (cam, x, y) => {
    const t = cam.project(x, y, 1.5);
    const b = cam.project(x, y, 0);
    return { cls: 'car', score: 0.9, bbox: [b.u - 20, t.v, 40, b.v - t.v] };
  };
  let res;
  for (let k = 0; k < 20; k++) {
    const x = 20 + k * 0.5; // 10 m/s at 20 Hz
    const y = 5;
    res = tracker.update(pose, [
      { camera: camA, detections: [det(camA, x, y)] },
      { camera: camB, detections: [det(camB, x, y)] },
    ], k * 50);
  }
  assert.equal(res.tracks.length, 1);
  near(res.tracks[0].vx, 10, 1.0, 'vx');
  near(res.tracks[0].vy, 0, 0.5, 'vy');
});

test('IDM brakes for a stopped lead and cruises on a free road', () => {
  assert.ok(idmAccel(10, 15, null) > 0);
  assert.ok(idmAccel(10, 15, { gap: 10, v: 0 }) < -2);
});

function driveScenario({ objects = () => [], lights = () => [], seconds = 30, path, startSpeed = 0 }) {
  const planner = new Planner();
  planner.setCruiseSpeed(13);
  planner.setPath(path);
  const st = { x: path.points[0].x, y: path.points[0].y, yaw: path.headingAt(0), v: startSpeed };
  const log = [];
  for (let t = 0; t < seconds; t += 0.05) {
    const out = planner.step({ pose: st, speed: st.v, objects: objects(t, st), lights: lights(t, st) });
    bicycleStep(st, out.steer, out.accel, 0.05);
    log.push({ t, ...st, mode: out.mode, lat: out.lateralError, out });
  }
  return log;
}

test('planner follows a route with turns, keeps the lane and stops at the destination', () => {
  const g = grid();
  const path = g.buildLanePath(g.shortestPath('0,0', '2,2'));
  // green lights everywhere
  const lights = (t, st) => path.events.map((e) => ({ ...path.pointAt(e.s + 12), state: 'green', range: 30 }));
  const log = driveScenario({ path, lights, seconds: 70 });
  const maxLat = Math.max(...log.slice(20).map((l) => Math.abs(l.lat)));
  assert.ok(maxLat < 1.2, `lane keeping error ${maxLat}`);
  const end = log[log.length - 1];
  assert.equal(end.mode, PlannerMode.ARRIVED);
  assert.ok(end.v < 0.3);
});

test('planner stops for a red light and goes on green', () => {
  const g = grid();
  const path = g.buildLanePath(['0,0', '1,0', '2,0']);
  const ev = path.events[0];
  const lightPos = path.pointAt(ev.s + 14);
  let stoppedAt = null;
  const log = driveScenario({
    path,
    seconds: 40,
    lights: (t) => [{ ...lightPos, range: 20, state: t < 20 ? 'red' : 'green' }],
  });
  for (const l of log) if (l.t > 12 && l.t < 20 && l.v < 0.05) stoppedAt = path.project(l.x, l.y).s;
  assert.ok(stoppedAt !== null, 'should be stopped while red');
  assert.ok(stoppedAt < ev.s + 0.5, `stopped before line (${stoppedAt.toFixed(1)} vs ${ev.s.toFixed(1)})`);
  assert.ok(log[log.length - 1].x > 120, 'proceeds after green');
});

test('planner yields to a crossing pedestrian and triggers AEB for a sudden obstacle', () => {
  const path = new Path([{ x: 0, y: 0 }, { x: 300, y: 0 }]);
  path.events = [];
  // pedestrian crossing from the right side at x=60, starting at t=2 s
  const ped = (t) => {
    const y = t < 2 ? 6 : 6 - (t - 2) * 1.4;
    return [{ id: 1, cls: 'person', x: 60, y, vx: 0, vy: t < 2 ? 0 : -1.4, length: 0.6 }];
  };
  const log = driveScenario({ path, objects: (t) => ped(t), seconds: 20, startSpeed: 10 });
  // while the pedestrian is in (or about to enter) our lane we must stay well clear of them
  const inLane = log.filter((l) => {
    const y = ped(l.t)[0].y;
    return y < 3.5 && y > -2.5;
  });
  assert.ok(inLane.length > 0);
  const minGap = Math.min(...inLane.map((l) => 60 - (l.x + 2.3)));
  assert.ok(minGap > 1.5, `kept distance from pedestrian: ${minGap}`);
  assert.ok(log.some((l) => l.mode === PlannerMode.YIELD));

  // stopped car appears 14 m ahead at 13 m/s -> AEB
  const planner = new Planner();
  planner.setPath(path);
  const out = planner.step({ pose: { x: 0, y: 0, yaw: 0 }, speed: 13, objects: [{ id: 2, cls: 'car', x: 18, y: 0, vx: 0, vy: 0, length: 4.5 }] });
  assert.equal(out.mode, PlannerMode.AEB);
  assert.ok(out.accel <= -7.9);
});

test('safety supervisor: overrides, watchdogs, MRM and rate limits', () => {
  const sup = new SafetySupervisor({ criticalSensors: ['front'], sensorTimeoutMs: 300 });
  assert.equal(sup.engage(0).ok, false, 'cannot engage without front camera');
  sup.heartbeatSensor('front', 0);
  assert.equal(sup.engage(10).ok, true);
  // steering snaps are rate limited
  const c1 = sup.filter({ steer: 0.5, accel: 1 }, 60, 5);
  assert.ok(c1.steer < 0.1, `steer rate limited: ${c1.steer}`);
  // braking is never rate limited
  const c2 = sup.filter({ steer: 0, accel: -8 }, 110, 5);
  assert.equal(c2.accel, -8);
  // driver override wins
  sup.override('brake pedal');
  assert.equal(sup.state, SafetyState.DISENGAGED);
  assert.equal(sup.filter({ steer: 0.2, accel: 2 }, 150, 5).active, false);
  // lose the front camera while engaged -> MRM -> FAULT when stopped
  sup.heartbeatSensor('front', 200);
  sup.engage(200);
  const m = sup.filter({ steer: 0, accel: 1 }, 800, 8);
  assert.equal(m.state, SafetyState.MRM);
  assert.ok(m.accel < 0);
  sup.filter(null, 850, 0);
  assert.equal(sup.state, SafetyState.FAULT);
  assert.equal(sup.engage(900).ok, false);
});

test('bandwidth allocator respects the budget and favours the front camera', () => {
  const sensors = [
    { id: 'front', priority: 5, width: 1280, height: 720 },
    { id: 'rear', priority: 3, width: 1280, height: 720 },
    { id: 'left', priority: 3, width: 640, height: 480 },
    { id: 'cabin', priority: 1, width: 640, height: 480 },
  ];
  const alloc = allocateBandwidth(sensors, 4000);
  const total = Object.values(alloc).reduce((a, b) => a + b.kbps, 0);
  assert.ok(total <= 4000 * 1.05, `total ${total}`);
  assert.ok(alloc.front.kbps > alloc.rear.kbps && alloc.rear.kbps > alloc.cabin.kbps);
  assert.ok(alloc.front.fps >= alloc.cabin.fps);
});

test('Autopilot end-to-end: camera detections -> tracking -> planning -> safe command', () => {
  const g = grid();
  const path = g.buildLanePath(['0,0', '1,0', '2,0']);
  const cam = new CameraModel({ id: 'front', width: 640, height: 360, fov: 90, mount: { x: 1.8, y: 0, z: 1.3 } });
  const ap = new Autopilot({ cameras: [cam], criticalSensors: ['front'] });
  assert.equal(ap.engage(0).ok, false, 'needs a route');
  ap.setRoute(path);
  const st = { x: path.points[0].x, y: path.points[0].y, yaw: 0, v: 8 };
  // a stopped car 40 m ahead in our lane
  const car = { x: st.x + 40, y: st.y };
  ap.tick({ t: 0, pose: st, speed: st.v, detections: { front: [] } });
  assert.equal(ap.engage(0).ok, true);
  let last;
  for (let k = 1; k < 200; k++) {
    const t = k * 50;
    const e = toEgo(st, car.x, car.y);
    const top = cam.project(e.x, e.y, 1.5);
    const bot = cam.project(e.x, e.y, 0);
    const dets = top && bot ? [{ cls: 'car', score: 0.9, bbox: [bot.u - 30, top.v, 60, bot.v - top.v] }] : [];
    last = ap.tick({ t, pose: st, speed: st.v, detections: { front: dets } });
    bicycleStep(st, last.command.steer, last.command.accel, 0.05);
  }
  const gap = car.x - st.x;
  assert.ok(st.v < 0.2, `stopped behind car (v=${st.v})`);
  assert.ok(gap > 4.6 + 1.5 && gap < 12, `gap ${gap}`);
  assert.equal(last.command.active, true);
});

test('routeFromPose starts on the current edge and never U-turns at the first node', () => {
  const g = grid();
  // driving +x between 0,0 and 1,0, goal is behind us at 0,1
  const route = g.routeFromPose({ x: 50, y: 1.75, yaw: 0 }, { x: 0, y: 100 });
  assert.deepEqual(route.slice(0, 2), ['0,0', '1,0']);
  assert.notEqual(route[2], '0,0', 'no immediate U-turn');
  assert.equal(route[route.length - 1], '0,1');
  const path = g.buildLanePath(route);
  assert.ok(path.project(50, 1.75).distance < 0.5, 'vehicle starts on the path');
});

test('a flickering red-light detection does not release a stopped vehicle', () => {
  const g = grid();
  const path = g.buildLanePath(['0,0', '1,0', '2,0']);
  const ev = path.events[0];
  const lightPos = path.pointAt(ev.s + 14);
  let k = 0;
  // the light is red the whole time, but the detector misses it on 2 of every 3 frames
  const log = driveScenario({ path, seconds: 30, lights: () => (k++ % 3 === 0 ? [{ ...lightPos, range: 20, state: 'red' }] : []) });
  const maxS = Math.max(...log.map((l) => path.project(l.x, l.y).s));
  assert.ok(maxS < ev.s + 0.5, `never crossed the stop line (${maxS.toFixed(1)} vs ${ev.s.toFixed(1)})`);
});
