// Shared, deterministic driving scenario used by the parity test and the benchmark.
import * as js from '../../autopilot/src/index.js';

export function city(n = 5, spacing = 90) {
  const g = new js.RoadGraph();
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) g.addNode(`${i},${j}`, i * spacing, j * spacing, { signal: (i + j) % 2 === 0 });
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      if (i + 1 < n) g.addEdge(`${i},${j}`, `${i + 1},${j}`, { speedLimit: j === 2 ? 16 : 12 });
      if (j + 1 < n) g.addEdge(`${i},${j}`, `${i},${j + 1}`);
    }
  return g;
}

export const CAMERAS = [
  { id: 'front', width: 640, height: 360, fov: 90, mount: { x: 1.8, y: 0, z: 1.3, yaw: 0, pitch: 2 } },
  { id: 'front-right', width: 640, height: 360, fov: 100, mount: { x: 1.6, y: 0.8, z: 1.2, yaw: 50, pitch: 4 } },
  { id: 'rear', width: 480, height: 270, fov: 110, mount: { x: -2, y: 0, z: 1.1, yaw: 180, pitch: 5 } },
];

/** Record a closed-loop drive with the JS brain: returns the exact tick inputs it saw. */
/** @param {{extraCars?:number}} [o] extraCars parked along the route = a denser scene */
export function record({ extraCars = 0 } = {}) {
  const g = city();
  const pose = { x: 0, y: 1.75, yaw: 0 };
  const route = g.routeFromPose(pose, { x: 270, y: 270 });
  const path = g.buildLanePath(route);
  const models = CAMERAS.map((c) => new js.CameraModel(c));
  const ap = new js.Autopilot({ cameras: models, criticalSensors: ['front'] });
  ap.setRoute(path);
  const st = { x: path.points[0].x, y: path.points[0].y, yaw: path.headingAt(0), v: 0 };
  // world actors: a slower lead car on our route, a parked car, a pedestrian that crosses
  const lead = { s: 45, v: 6 };
  const parked = { x: 180, y: 6.5 };
  const lights = path.events.filter((e) => e.signal).map((e) => ({ ev: e, pos: path.pointAt(e.s + 13) }));
  const inputs = [];
  for (let k = 0; k < 1400; k++) {
    const t = k * 50;
    lead.s += lead.v * 0.05;
    const lp = path.pointAt(Math.min(path.length, lead.s));
    const pedY = t < 15000 ? 9 : Math.max(-9, 9 - ((t - 15000) / 1000) * 1.3);
    const actors = [
      { cls: 'car', x: lp.x, y: lp.y, h: 1.5 },
      { cls: 'car', x: parked.x, y: parked.y, h: 1.5 },
      { cls: 'person', x: 270 - 1.75 - 30, y: pedY + 120, h: 1.7 },
    ];
    for (let i = 0; i < extraCars; i++) {
      const p = path.pointAt((i * 37) % path.length);
      actors.push({ cls: i % 4 ? 'car' : 'truck', x: p.x + (i % 2 ? 4.8 : -4.8), y: p.y + (i % 3 ? 4.8 : -4.8), h: i % 4 ? 1.5 : 3.2 });
    }
    for (const l of lights) actors.push({ cls: 'traffic_light', x: l.pos.x, y: l.pos.y, h: 1, state: (Math.floor(t / 9000) % 2 ? 'green' : 'red'), lift: 3.5 });
    const detections = {};
    for (const cam of models) {
      const list = [];
      for (const a of actors) {
        const e = js.toEgo(st, a.x, a.y);
        const z0 = a.lift ?? 0;
        const top = cam.project(e.x, e.y, z0 + a.h);
        const bot = cam.project(e.x, e.y, a.lift ? z0 : 0);
        if (!top || !bot) continue;
        const w = Math.max(4, (a.cls === 'person' ? 0.5 : 1.8) * cam.fx / bot.depth);
        if (bot.u + w / 2 < 0 || bot.u - w / 2 > cam.width || bot.v < 0 || top.v > cam.height) continue;
        const det = { cls: a.cls, score: 0.5 + ((k * 7 + list.length) % 5) / 10, bbox: [bot.u - w / 2, top.v, w, Math.min(cam.height, bot.v) - top.v] };
        if (a.state) det.state = a.state;
        // a deterministic 1-in-9 miss so tracks age, re-associate and lights flicker
        if ((k + list.length) % 9 !== 0) list.push(det);
      }
      // the rear camera drops out for a while -> degraded/critical paths exercised
      if (cam.id === 'rear' && t > 20000 && t < 23000) continue;
      detections[cam.id] = list;
    }
    const input = { t, pose: { x: st.x, y: st.y, yaw: st.yaw }, speed: st.v, detections, override: k === 900 ? 'steering' : null };
    inputs.push({ input, engage: k === 1 || k === 950 });
    const out = ap.tick(input);
    if (k === 1 || k === 950) ap.engage(t);
    js.bicycleStep(st, out.command.steer, out.command.accel, 0.05);
  }
  return { path, inputs };
}

