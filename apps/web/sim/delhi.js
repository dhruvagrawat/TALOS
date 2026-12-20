import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Autopilot as JsAutopilot } from '../../../packages/autopilot/src/index.js';
import { DriveLog } from '../../../packages/datalog/src/index.js';
import { OsmWorld } from './osm/world.js';
import { OsmTraffic, OsmPedestrians } from './osm/traffic.js';
import { Panels } from './osm/panels.js';
import { createVehicle } from './car.js';
import { SensorRig } from './sensors.js';
import { VehicleDynamics, LongitudinalController } from './dynamics.js';
import { rng } from './textures.js';

/**
 * TALOS on a real map: New Delhi from OpenStreetMap.
 *
 * The ego car is a dynamic vehicle model (tyres, gearbox, ABS/TCS). In manual
 * mode the keyboard or a gamepad drives the pedals and the steering wheel; when
 * the autopilot is engaged its acceleration request goes through a
 * drive-by-wire longitudinal controller, exactly as on a real car. Everything
 * the autopilot sees comes from simulated cameras; everything it decides is
 * the production @talos/autopilot code (Rust/WASM by default).
 */
const params = new URLSearchParams(location.search);
const WORLD = params.get('world') ?? 'delhi';
const WORLD_URL = params.get('worldUrl') ?? `worlds/${WORLD}`;
const rand = rng(Number(params.get('seed') ?? 2024));
const $ = (id) => document.getElementById(id);
const loaderMsg = (m, f) => {
  $('ld-msg').textContent = m;
  if (f != null) $('ld-fill').style.width = `${Math.round(f * 100)}%`;
};

// ============================================================================ renderer, sky, lights
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', logarithmicDepthBuffer: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, params.has('lowres') ? 1 : 1.6));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = !params.has('noshadows');
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.3, 6000);
const sky = new Sky();
sky.scale.setScalar(20000);
scene.add(sky);
const skyU = sky.material.uniforms;
skyU.turbidity.value = 9; // Delhi haze
skyU.rayleigh.value = 1.2;
skyU.mieCoefficient.value = 0.008;
skyU.mieDirectionalG.value = 0.85;
const sun = new THREE.DirectionalLight(0xfff1dc, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -140, right: 140, top: 140, bottom: -140, near: 10, far: 900 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.7;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xdfe9f5, 0x5a4a35, 0.9);
scene.add(hemi);
scene.fog = new THREE.FogExp2(0xc9c3b4, 0.0011);
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene();
const envSky = new Sky();
envSky.scale.setScalar(1000);
envScene.add(envSky);
let envRT = null;

// ============================================================================ world
loaderMsg('Loading the road network…', 0.05);
const world = new OsmWorld({ scene, url: WORLD_URL, radius: Number(params.get('radius') ?? 1000) });
try {
  await world.load((m, f) => loaderMsg(`Loading ${m}…`, 0.05 + f * 0.5));
} catch (err) {
  loaderMsg(`Could not load the ${WORLD} map from ${WORLD_URL} (${err.message}). Build it with: npm run osm:fetch && npm run osm:compile`, 0);
  throw err;
}
const graph = world.graph;
const signals = world.signals;
const panels = new Panels({ world });
$('b-world').textContent = `${world.meta.name ?? WORLD} · ${world.meta.stats.roadsKm} km roads`;

// ============================================================================ ego vehicle
const egoMesh = createVehicle('car', 0xeef1f4, { ego: true });
scene.add(egoMesh);
const spawnAt = (() => {
  if (params.has('lat') && params.has('lon')) {
    const p = world.fromLatLon(Number(params.get('lat')), Number(params.get('lon')));
    return world.findSpawn(p.x, p.y) ?? world.findSpawn();
  }
  return world.findSpawn();
})();
if (!spawnAt) throw new Error('no drivable road near the spawn point');
const dyn = new VehicleDynamics({}, { x: spawnAt.x, y: spawnAt.y, yaw: spawnAt.yaw });
const lon = new LongitudinalController(dyn);
const ego = { id: 'ego', cls: 'car', x: spawnAt.x, y: spawnAt.y, z: spawnAt.z ?? 0, yaw: spawnAt.yaw, v: 0, steer: 0, accel: 0, length: 4.5, width: 1.85 };
const headlights = [];
for (const z of [-0.65, 0.65]) {
  const l = new THREE.SpotLight(0xfff3dd, 0, 70, 0.5, 0.5, 1.2);
  l.position.set(2.2, 0.8, z);
  l.target.position.set(18, -0.6, z * 3);
  egoMesh.add(l, l.target);
  headlights.push(l);
}

// traffic + pedestrians
const traffic = new OsmTraffic({ scene, graph, signals, rand, count: Number(params.get('traffic') ?? 45) });
traffic.extraObstacles = () => [ego];
const peds = new OsmPedestrians({ scene, graph, rand, count: 30 });

// ============================================================================ sensors + brain
const rig = new SensorRig({ ego: egoMesh, renderScale: params.has('lowres') ? 0.35 : 0.5 });
let rustBrain = { available: false, loadError: new Error('not requested') };
if (params.get('engine') !== 'js') {
  try {
    rustBrain = await import('../../../packages/brain/src/index.js');
  } catch (err) {
    rustBrain = { available: false, loadError: err };
  }
}
const apOpts = { cameras: rig.cams.map((c) => c.model), criticalSensors: ['front'] };
const useRust = params.get('engine') !== 'js' && rustBrain.available;
const autopilot = useRust ? new rustBrain.Autopilot(apOpts) : Object.assign(new JsAutopilot(apOpts), { engine: 'js' });
autopilot.planner?.setCruiseSpeed?.(Number(params.get('cruise') ?? 70) / 3.6);
$('b-engine').textContent = useRust ? 'Rust → WebAssembly' : 'JavaScript';

// WebGL pass that draws the sensor render targets into the right-rail tiles
const hudScene = new THREE.Scene();
const hudCam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
const hudPlanes = rig.cams.map((c) => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: c.target.texture, toneMapped: false }));
  m.userData.id = c.id;
  hudScene.add(m);
  return m;
});
function layoutHud() {
  hudCam.right = innerWidth;
  hudCam.top = innerHeight;
  hudCam.updateProjectionMatrix();
  for (const { id, rect, visible } of panels.feedRects()) {
    const m = hudPlanes.find((p) => p.userData.id === id);
    m.visible = visible && rect.width > 0 && rect.bottom > 0 && rect.top < innerHeight;
    m.scale.set(rect.width, rect.height, 1);
    m.position.set(rect.left + rect.width / 2, innerHeight - (rect.top + rect.height / 2), 0);
  }
}

// route ribbon (follows the road's height: flyovers, underpasses)
const routeMat = new THREE.MeshBasicMaterial({ color: 0x2ee6d6, transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6 });
let routeMesh = null;
function drawRoute(path) {
  if (routeMesh) {
    scene.remove(routeMesh);
    routeMesh.geometry.dispose();
    routeMesh = null;
  }
  if (!path) return;
  const pos = [];
  const idx = [];
  let k = 0;
  for (let s = 0; s <= path.length; s += 2, k++) {
    const p = path.pointAt(Math.min(s, path.length));
    const h = path.headingAt(Math.min(s, path.length - 0.1));
    const z = (path.zAt?.(s) ?? 0) + 0.16;
    const nx = -Math.sin(h) * 0.8;
    const ny = Math.cos(h) * 0.8;
    pos.push(p.x - nx, z, p.y - ny, p.x + nx, z, p.y + ny);
    if (k) idx.push(2 * k - 2, 2 * k - 1, 2 * k, 2 * k - 1, 2 * k + 1, 2 * k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  routeMesh = new THREE.Mesh(g, routeMat);
  routeMesh.renderOrder = 3;
  scene.add(routeMesh);
}

// ============================================================================ state
const state = {
  t: 0,
  paused: false,
  timeScale: 1,
  camMode: params.get('cam') ?? 'chase',
  keys: new Set(),
  pad: null,
  route: null,
  destination: null,
  cmd: { steer: 0, accel: 0, active: false, state: 'DISENGAGED', reason: 'startup' },
  plan: null,
  tracks: [],
  detections: {},
  detCount: 0,
  override: null,
  autoplay: params.get('autoplay') === '1',
  stats: { distance: 0, engaged: 0, disengagements: 0, collisions: 0 },
  lastCollision: -10,
  hour: Number(params.get('hour') ?? 16.5),
  haze: 0.25,
  envDirty: true,
  manual: { throttle: 0, brake: 0, steer: 0, reverse: false },
  tickMs: 0,
  rec: null,
};

function isActive() {
  return state.cmd.active || ['ENGAGED', 'DEGRADED', 'MRM'].includes(state.cmd.state);
}

// ============================================================================ routing
function setDestination(target, label) {
  const r = graph.route({ x: ego.x, y: ego.y, yaw: ego.yaw }, target, { z: ego.z });
  if (!r) {
    panels.log('warn', 'No drivable route to that point', state.t);
    return false;
  }
  autopilot.setRoute(r.path);
  state.route = { path: r.path, km: r.km, minutes: r.minutes, label, startS: 0, total: r.path.length };
  state.destination = r.path.pointAt(r.path.length);
  drawRoute(r.path);
  panels.log('route', `Route${label ? ` to ${label}` : ''}: ${r.km.toFixed(1)} km, ~${Math.round(r.minutes)} min, ${r.path.events.filter((e) => e.signal).length} signals`, state.t);
  return true;
}
function randomDestination() {
  for (let k = 0; k < 30; k++) {
    const a = rand() * Math.PI * 2;
    const d = 800 + rand() * 2200;
    const near = graph.nearestEdge(ego.x + Math.cos(a) * d, ego.y + Math.sin(a) * d, 200);
    if (!near || graph.rank(near.k) > 6) continue;
    if (setDestination({ x: near.x, y: near.y })) return;
  }
}
/** reroute from where the car is now (after a manual detour) */
function reroute() {
  if (state.destination) setDestination(state.destination, state.route?.label);
}

function engage(on = true) {
  if (!on) {
    autopilot.disengage('driver request');
    return;
  }
  if (!state.route) {
    panels.log('warn', 'Set a destination first (click the map or pick a place)', state.t);
    return;
  }
  // the route must start where the car is: replan if the driver wandered off it
  const pr = state.route.path.project(ego.x, ego.y);
  if (pr.distance > 6 || Math.abs(wrap(pr.heading - ego.yaw)) > 0.9) reroute();
  const res = autopilot.engage(state.t * 1000);
  if (!res.ok) panels.log('warn', `Cannot engage: ${res.reason}`, state.t);
  else lon.reset();
}
autopilot.safety.onChange(({ state: st, prev, reason }) => {
  panels.log(st === 'DISENGAGED' ? 'disengage' : st === 'ENGAGED' ? 'engage' : 'warn', `${prev} → ${st}: ${reason}`, state.t);
  if (prev !== 'DISENGAGED' && st === 'DISENGAGED' && /override/.test(reason)) state.stats.disengagements++;
  state.rec?.event(st === 'DISENGAGED' ? 'disengage' : st === 'ENGAGED' ? 'engage' : 'note', `${prev} → ${st}: ${reason}`);
  document.body.classList.toggle('engaged', st !== 'DISENGAGED' && st !== 'FAULT');
});

// ============================================================================ time of day & weather
function applyTimeOfDay() {
  const h = state.hour;
  const elev = Math.sin(((h - 6) / 12) * Math.PI) * 70;
  const azim = ((h - 6) / 12) * 180 - 90;
  const dir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elev), THREE.MathUtils.degToRad(azim));
  skyU.sunPosition.value.copy(dir);
  envSky.material.uniforms.sunPosition.value.copy(dir);
  for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) envSky.material.uniforms[k].value = skyU[k].value;
  const day = THREE.MathUtils.smoothstep(elev, -4, 14);
  const golden = THREE.MathUtils.smoothstep(elev, 4, 28);
  const night = 1 - day;
  state.day = day;
  state.lightDir = elev > 0 ? dir.clone() : new THREE.Vector3(-dir.x, 1.4, -dir.z).normalize();
  sun.intensity = 3.0 * day * (1 - state.haze * 0.4) + 0.35 * night;
  sun.color.setHSL(0.08 + 0.04 * golden, 0.8 - 0.45 * golden, 0.7 + 0.2 * golden).lerp(new THREE.Color(0x9fb4ff), night);
  hemi.intensity = 0.3 + 0.7 * day;
  hemi.groundColor.setHex(0x5a4a35).lerp(new THREE.Color(0x1a1d2a), night);
  const fogDay = new THREE.Color(0xcfc6b2).lerp(new THREE.Color(0xbcc9d6), 1 - state.haze);
  scene.fog.color.copy(new THREE.Color(0x0a0f18)).lerp(new THREE.Color(0xd2aa80), day).lerp(fogDay, golden);
  scene.fog.density = 0.0005 + state.haze * 0.0028 + night * 0.0004;
  rig.visibility = Math.max(0.2, 1 - state.haze * 0.6 - night * 0.25);
  renderer.toneMappingExposure = 0.6 + night * 0.35;
  world.setNight(night);
  for (const l of headlights) l.intensity = night * 70;
  state.envDirty = true;
  $('clock').textContent = fmtHour(h);
}
function refreshEnv() {
  if (!state.envDirty) return;
  state.envDirty = false;
  envRT?.dispose();
  envRT = pmrem.fromScene(envScene, 0.03);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.25 + 0.75 * (state.day ?? 1);
}

// ============================================================================ input (keyboard + gamepad)
const DRIVE_KEYS = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (DRIVE_KEYS.has(e.code)) {
    e.preventDefault();
    state.keys.add(e.code);
    if (isActive()) state.override = ['Space', 'KeyS', 'ArrowDown'].includes(e.code) ? 'brake pedal' : ['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight'].includes(e.code) ? 'steering wheel' : 'accelerator';
    setAutoplay(false);
  }
  switch (e.code) {
    case 'KeyE':
      engage(!isActive());
      break;
    case 'KeyR':
      setAutoplay(false);
      randomDestination();
      break;
    case 'KeyJ':
      hazard();
      break;
    case 'KeyC':
      cycleCamera();
      break;
    case 'KeyP':
      state.paused = !state.paused;
      break;
    case 'KeyM':
      document.body.classList.toggle('bigmap');
      break;
    case 'KeyH':
      document.body.classList.toggle('help');
      break;
    case 'KeyF':
      document.body.classList.toggle('nofeeds');
      layoutHud();
      break;
    case 'KeyL':
      toggleRecording();
      break;
    case 'KeyT':
      state.timeScale = state.timeScale === 1 ? 2 : state.timeScale === 2 ? 4 : 1;
      panels.log('info', `Sim speed ×${state.timeScale}`, state.t);
      break;
    case 'Escape':
      document.body.classList.remove('help', 'bigmap');
      break;
    default:
  }
});
addEventListener('keyup', (e) => state.keys.delete(e.code));
addEventListener('blur', () => state.keys.clear()); // never keep a pedal pressed when the tab loses focus

function readGamepad() {
  const pads = navigator.getGamepads?.() ?? [];
  for (const p of pads) {
    if (!p || p.mapping !== 'standard') continue;
    const thr = p.buttons[7]?.value ?? 0;
    const brk = p.buttons[6]?.value ?? 0;
    const st = Math.abs(p.axes[0]) > 0.06 ? p.axes[0] : 0;
    return { throttle: thr, brake: brk, steer: st, any: thr > 0.05 || brk > 0.05 || st !== 0 };
  }
  return null;
}

/** human driver: pedals ramp like a foot does, steering wheel at a human rate */
function manualControl(dt) {
  const k = state.keys;
  const pad = readGamepad();
  const m = state.manual;
  const up = k.has('KeyW') || k.has('ArrowUp');
  const down = k.has('KeyS') || k.has('ArrowDown');
  const hard = k.has('Space');
  const left = k.has('KeyA') || k.has('ArrowLeft');
  const right = k.has('KeyD') || k.has('ArrowRight');
  const v = dyn.s.vx;
  // reverse: hold brake at a standstill to engage R; throttle at a standstill returns to D
  if (Math.abs(v) < 0.3) {
    if (down && !up) m.revHold = (m.revHold ?? 0) + dt;
    else m.revHold = 0;
    if (m.revHold > 0.6 && !m.reverse) {
      m.reverse = true;
      panels.log('info', 'Reverse gear', state.t);
    }
    if (up && m.reverse) m.reverse = false;
  }
  let thrT;
  let brkT;
  if (m.reverse) {
    thrT = down ? 0.35 : 0;
    brkT = up || hard ? 1 : 0;
  } else {
    thrT = up ? 1 : 0;
    brkT = hard ? 1 : down ? 0.55 : 0;
  }
  let steerT = ((right ? 1 : 0) - (left ? 1 : 0)) * 0.6 / (1 + Math.abs(v) * 0.07);
  if (pad?.any) {
    thrT = pad.throttle;
    brkT = pad.brake;
    steerT = pad.steer * 0.6 / (1 + Math.abs(v) * 0.05);
    if (isActive() && (pad.brake > 0.15 || pad.throttle > 0.25 || Math.abs(pad.steer) > 0.25)) state.override = pad.brake > 0.15 ? 'brake pedal' : pad.throttle > 0.25 ? 'accelerator' : 'steering wheel';
  }
  m.throttle += clamp(thrT - m.throttle, -4 * dt, 2.2 * dt);
  m.brake += clamp(brkT - m.brake, -5 * dt, 4 * dt);
  // self-centring wheel when released
  m.steer += clamp(steerT - m.steer, -1.4 * dt, 1.4 * dt);
  return { throttle: m.throttle, brake: m.brake, steer: m.steer, reverse: m.reverse };
}

// ============================================================================ perception + brain
const LIGHT = { red: 'red', amber: 'yellow', redamber: 'red', green: 'green' };
function perceive() {
  const zE = ego.z;
  const actors = [];
  for (const v of traffic.vehicles) {
    if (Math.abs((v.z ?? 0) - zE) > 3) continue; // another deck: hidden by the slab
    actors.push({ id: v.id, cls: v.cls, x: v.x, y: v.y, yaw: v.yaw, length: v.length, width: v.width, height: v.height, z0: (v.z ?? 0) - zE });
  }
  for (const p of peds.list) actors.push({ id: p.id, cls: 'person', x: p.x, y: p.y, yaw: p.heading ?? 0, length: 0.5, width: 0.5, height: 1.7, z0: -zE });
  const heads = world
    .headsNear(ego.x, ego.y, 110)
    .filter((h) => Math.abs(h.z - 4 - zE) < 4)
    .map((h) => ({ x: h.x, y: h.y, z: h.z - zE, faceX: h.faceX, faceY: h.faceY, state: LIGHT[h.state] ?? 'unknown' }));
  const t0 = performance.now();
  const detections = rig.detect(ego, actors, heads, (ax, ay, bx, by) => world.occluded(ax, ay, bx, by), rand);
  state.detections = detections;
  state.detCount = Object.values(detections).reduce((n, d) => n + d.length, 0);
  const override = state.override;
  state.override = null;
  const out = autopilot.tick({ t: state.t * 1000, pose: ego, speed: ego.v, detections, override });
  state.tickMs = state.tickMs * 0.9 + (performance.now() - t0) * 0.1;
  state.cmd = out.command;
  state.plan = out.plan;
  state.tracks = out.tracks ?? [];
  state.truth = actors;
}

// ============================================================================ physics
let lastGroundZ = ego.z;
function physics(dt) {
  state.t += dt;
  // control source
  let u;
  const human = manualControl(dt);
  if (isActive() && state.cmd.active) {
    const pd = lon.update(state.cmd.accel, dt);
    u = { throttle: pd.throttle, brake: pd.brake, steer: state.cmd.steer, reverse: false };
    state.manual.reverse = false;
  } else u = human;
  // grade from the road under the car
  const prev = { x: dyn.s.x, y: dyn.s.y, yaw: dyn.s.yaw };
  const grade = Math.atan(ego.gradeSlope ?? 0);
  dyn.step(u, dt, grade);
  // ground / deck under the new position
  const g = world.groundAt(dyn.s.x, dyn.s.y, ego.z);
  if (g.levelMismatch && ego.z > 2.5) {
    // left a raised deck sideways: the parapet stops the car
    Object.assign(dyn.s, prev);
    const hit = Math.abs(dyn.s.vx);
    dyn.s.vx *= 0.2;
    dyn.s.vy = 0;
    dyn.s.r = 0;
    if (hit > 3) onCollision({ cls: 'crash barrier', v: 0 });
  } else if (!g.onRoad && world.insideBuilding(dyn.s.x, dyn.s.y)) {
    Object.assign(dyn.s, prev);
    const hit = Math.abs(dyn.s.vx);
    dyn.s.vx = 0;
    dyn.s.vy = 0;
    dyn.s.r = 0;
    if (hit > 2) onCollision({ cls: 'building', v: 0 });
  }
  const targetZ = g.onRoad ? g.z : g.tileLoaded ? 0 : ego.z;
  const moved = Math.hypot(dyn.s.x - prev.x, dyn.s.y - prev.y);
  const newZ = ego.z + clamp(targetZ - ego.z, -0.35 * Math.max(moved, 0.05) - 0.02, 0.35 * Math.max(moved, 0.05) + 0.02);
  if (moved > 0.01) ego.gradeSlope = clamp((newZ - lastGroundZ) / moved, -0.15, 0.15) * Math.sign(dyn.s.vx || 1);
  lastGroundZ = newZ;
  ego.z = newZ;
  ego.x = dyn.s.x;
  ego.y = dyn.s.y;
  ego.yaw = dyn.s.yaw;
  ego.v = dyn.s.vx;
  ego.steer = dyn.s.steer;
  ego.accel = dyn.s.ax;
  state.stats.distance += moved;
  if (isActive()) state.stats.engaged += moved;
  traffic.step(dt, ego, peds.list);
  peds.update(dt, ego);
  collisions();
  record(dt);
}

function collisions() {
  const circles = (o, n = 3) => {
    const out = [];
    const c = Math.cos(o.yaw);
    const s = Math.sin(o.yaw);
    for (let k = 0; k < n; k++) {
      const f = (k / (n - 1) - 0.5) * Math.max(0, o.length - o.width);
      out.push([o.x + c * f, o.y + s * f]);
    }
    return out;
  };
  const egoC = circles(ego);
  const hit = (pts, r) => egoC.some(([x, y]) => pts.some(([a, b]) => Math.hypot(a - x, b - y) < r));
  for (const v of traffic.vehicles) {
    if (Math.abs(v.x - ego.x) > 14 || Math.abs(v.y - ego.y) > 14 || Math.abs((v.z ?? 0) - ego.z) > 2) continue;
    if (hit(circles(v), ((v.width + ego.width) / 2) * 0.95)) return onCollision(v);
  }
  for (const p of peds.list) {
    if (Math.abs(p.x - ego.x) > 6 || Math.abs(p.y - ego.y) > 6 || ego.z > 1.5) continue;
    if (hit([[p.x, p.y]], ego.width / 2 + 0.3)) return onCollision(p);
  }
}
function onCollision(o) {
  if (state.t - state.lastCollision < 3) return;
  state.lastCollision = state.t;
  if (Math.abs(ego.v) < 0.5 && (o.v ?? 0) > 0.5) {
    panels.log('warn', `Hit by a ${o.kind ?? o.cls} while stationary`, state.t);
    return;
  }
  state.stats.collisions++;
  panels.log('collision', `COLLISION with ${o.kind ?? o.cls} at ${Math.abs(ego.v * 3.6).toFixed(0)} km/h`, state.t);
  state.rec?.event('collision', `collision with ${o.kind ?? o.cls}`, { value: Math.abs(ego.v) });
  dyn.s.vx = 0;
  dyn.s.vy = 0;
  dyn.s.r = 0;
  document.body.classList.add('flash');
  setTimeout(() => document.body.classList.remove('flash'), 350);
}

function hazard() {
  if (!state.route) {
    panels.log('warn', 'Set a route first so the pedestrian steps out ahead of you', state.t);
    return;
  }
  const ahead = Math.max(24, ego.v * 2.6);
  const info = world.roadInfo(ego);
  peds.spawnJaywalker(ego, state.route.path, ahead, info ? graph.w[info.edge] / 2 : 5);
  panels.log('hazard', `Pedestrian stepping out ~${ahead.toFixed(0)} m ahead`, state.t);
  state.rec?.event('hazard', 'pedestrian steps into the road');
}

// ============================================================================ recorder (TALOS Drive Log)
function toggleRecording() {
  if (state.rec) return stopRecording();
  const front = rig.cams.find((c) => c.id === 'front');
  state.rec = DriveLog.recorder(
    {
      source: { kind: 'simulator', app: 'talos-sim', version: '0.2', world: WORLD },
      vehicle: { kind: 'car', name: 'TALOS sim hatchback', massKg: dyn.p.mass, wheelbaseM: dyn.p.wheelbase },
      cameras: [{ id: 'front', position: 'front', width: front.target.width, height: front.target.height, fovDeg: front.fov, fps: 2, mount: { heightM: front.mount.z, pitchDeg: front.mount.pitch, yawDeg: front.mount.yaw } }],
      sensors: { gps: { rateHz: 10, accuracyM: 2.5 }, imu: { rateHz: 50, orientation: 'vehicle' } },
      region: { name: world.meta.name, city: 'Delhi', country: 'IN', drivingSide: 'left' },
      license: 'CC-BY-4.0',
      notes: 'Recorded in the TALOS simulator (synthetic data).',
    },
    { now: () => state.t * 1000 },
  );
  state.recAcc = { gps: 0, imu: 0, state: 0, frame: 0, obj: 0 };
  document.body.classList.add('recording');
  panels.log('info', 'Recording a drive log — press L again to stop', state.t);
}
function record(dt) {
  const r = state.rec;
  if (!r) return;
  const a = state.recAcc;
  for (const k in a) a[k] += dt;
  if (a.imu >= 0.02) {
    a.imu = 0;
    // vehicle frame: x forward, y left, z up (gravity included); gyro z = yaw rate counter-clockwise
    r.push('imu', { ax: round(dyn.s.ax + 9.80665 * Math.sin(ego.gradeSlope ?? 0), 3), ay: round(-dyn.s.ay, 3), az: round(9.80665 + (rand() - 0.5) * 0.04, 3), gx: 0, gy: 0, gz: round(-dyn.s.r, 4) });
  }
  if (a.gps >= 0.1) {
    a.gps = 0;
    const ll = world.toLatLon(ego.x + (rand() - 0.5) * 1.2, ego.y + (rand() - 0.5) * 1.2);
    const hdg = (Math.atan2(Math.cos(ego.yaw), -Math.sin(ego.yaw)) * 180) / Math.PI;
    r.push('gps', { lat: round(ll.lat, 7), lon: round(ll.lon, 7), alt: round(216 + ego.z, 1), acc: 2.5, speed: round(Math.abs(ego.v), 2), heading: round((hdg + 360) % 360, 1) });
  }
  if (a.state >= 0.1) {
    a.state = 0;
    const tm = dyn.telemetry();
    r.push('state', { speed: round(ego.v, 2), steer: round(ego.steer, 4), throttle: round(dyn.s.throttle, 3), brake: round(dyn.s.brake, 3), gear: tm.gear, rpm: Math.round(tm.rpm), yawRate: round(-dyn.s.r, 4), x: round(ego.x, 2), y: round(ego.y, 2), z: round(ego.z, 2), yaw: round(ego.yaw, 4), odometer: round(dyn.s.odometer, 1) });
    if (isActive()) r.push('control', { steer: round(state.cmd.steer, 4), accel: round(state.cmd.accel, 3), mode: state.plan?.mode, safety: state.cmd.state });
  }
  if (a.obj >= 0.2 && state.truth) {
    a.obj = 0;
    r.push('objects', { source: 'truth', list: state.truth.filter((o) => Math.hypot(o.x - ego.x, o.y - ego.y) < 80).slice(0, 40).map((o) => ({ id: o.id, cls: o.cls, x: round(o.x, 2), y: round(o.y, 2), yaw: round(o.yaw ?? 0, 3) })) });
  }
  if (a.frame >= 0.5 && !state.capturing) {
    a.frame = 0;
    state.capturing = true;
    const t = state.t;
    rig
      .capture(renderer, 'front', 0.7)
      .then(async ({ blob, width, height }) => {
        if (state.rec !== r) return;
        r.frame('front', new Uint8Array(await blob.arrayBuffer()), { w: width, h: height, simT: round(t, 2) });
      })
      .catch(() => {})
      .finally(() => (state.capturing = false));
  }
  if (r.full) {
    panels.log('warn', 'Recording size limit reached — stopping', state.t);
    stopRecording();
  }
}
function stopRecording() {
  const r = state.rec;
  state.rec = null;
  document.body.classList.remove('recording');
  if (!r) return;
  const log = r.finish();
  const zip = log.toZip();
  const blob = new Blob([zip], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const name = `talos-delhi-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.talos.zip`;
  panels.showLog(log, { url, name, bytes: zip.length, blob });
}

// ============================================================================ camera
const orbit = new OrbitControls(camera, canvas);
orbit.enabled = false;
orbit.enableDamping = true;
orbit.maxPolarAngle = Math.PI * 0.49;
const CAM_MODES = ['chase', 'hood', 'orbit', 'top', 'heli', 'cinematic'];
function cycleCamera() {
  setCamera(CAM_MODES[(CAM_MODES.indexOf(state.camMode) + 1) % CAM_MODES.length]);
}
function setCamera(mode) {
  state.camMode = mode;
  orbit.enabled = mode === 'orbit';
  if (mode === 'orbit') {
    orbit.target.set(ego.x, ego.z + 1, ego.y);
    camera.position.set(ego.x - 20, ego.z + 14, ego.y + 20);
  }
  $('cam-mode').textContent = mode;
}
const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3();
const vDes = new THREE.Vector3();
const vLook = new THREE.Vector3();
function updateCamera(dt) {
  const c = Math.cos(ego.yaw);
  const s = Math.sin(ego.yaw);
  const z = egoMesh.position.y;
  switch (state.camMode) {
    case 'orbit':
      orbit.target.lerp(vLook.set(ego.x, z + 1, ego.y), 0.2);
      orbit.update();
      return;
    case 'hood':
      camera.position.set(ego.x + c * 0.3 + s * 0.35, z + 1.3, ego.y + s * 0.3 - c * 0.35);
      camera.lookAt(ego.x + c * 30, z + 1.0, ego.y + s * 30);
      return;
    case 'top':
      vDes.set(ego.x - c * 0.1, z + 110, ego.y - s * 0.1);
      vLook.set(ego.x, z, ego.y);
      break;
    case 'heli':
      vDes.set(ego.x - c * 55, z + 42, ego.y - s * 55);
      vLook.set(ego.x + c * 30, z, ego.y + s * 30);
      break;
    case 'cinematic': {
      const a = state.t * 0.1;
      vDes.set(ego.x + Math.cos(a) * 18, z + 5 + Math.sin(a * 0.7) * 2.5, ego.y + Math.sin(a) * 18);
      vLook.set(ego.x, z + 1.2, ego.y);
      break;
    }
    default: {
      const back = 10 + Math.min(4, Math.abs(ego.v) * 0.12);
      vDes.set(ego.x - c * back, z + 3.9, ego.y - s * back);
      vLook.set(ego.x + c * 7, z + 1.3, ego.y + s * 7);
    }
  }
  const k = 1 - Math.exp(-dt * 5);
  camPos.lerp(vDes, camPos.lengthSq() ? k : 1);
  camLook.lerp(vLook, camLook.lengthSq() ? k : 1);
  camera.position.copy(camPos);
  camera.lookAt(camLook);
}

function syncScene() {
  egoMesh.position.set(ego.x, ego.z, ego.y);
  egoMesh.rotation.set(0, -ego.yaw, 0);
  // body pitch from the grade, a little squat/dive and roll from the accelerations
  egoMesh.rotation.order = 'YZX';
  egoMesh.rotation.z = Math.atan(ego.gradeSlope ?? 0) - clamp(dyn.s.ax, -9, 4) * 0.004;
  egoMesh.rotation.x = clamp(dyn.s.ay, -9, 9) * 0.006;
  egoMesh.userData.tail.emissiveIntensity = dyn.s.brake > 0.05 ? 2.4 : 0.3 + (1 - (state.day ?? 1)) * 0.6;
  egoMesh.userData.glow?.emissive.setHex(isActive() ? 0x2ee6d6 : 0x40505a);
  traffic.sync(state.day ?? 1);
  peds.sync((x, y) => world.groundAt(x, y, 0).z);
  const d = state.lightDir ?? new THREE.Vector3(0, 1, 0);
  sun.position.set(ego.x + d.x * 400, ego.z + Math.max(40, d.y * 400), ego.y + d.z * 400);
  sun.target.position.set(ego.x, ego.z, ego.y);
  sun.target.updateMatrixWorld();
}

// ============================================================================ UI wiring
function setAutoplay(v) {
  state.autoplay = v;
  $('autoplay').checked = v;
}
$('btn-engage').onclick = () => engage(!isActive());
$('btn-rand').onclick = () => {
  setAutoplay(false);
  randomDestination();
};
$('btn-jay').onclick = hazard;
$('btn-cam').onclick = cycleCamera;
$('btn-help').onclick = () => document.body.classList.toggle('help');
$('btn-rec').onclick = toggleRecording;
$('hour').value = state.hour;
$('hour-val').textContent = fmtHour(state.hour);
$('hour').oninput = (e) => {
  state.hour = Number(e.target.value);
  $('hour-val').textContent = fmtHour(state.hour);
  applyTimeOfDay();
};
$('haze').oninput = (e) => {
  state.haze = Number(e.target.value);
  applyTimeOfDay();
};
$('traffic').value = traffic.target;
$('traffic').oninput = (e) => traffic.setCount(Number(e.target.value));
$('autoplay').checked = state.autoplay;
$('autoplay').onchange = (e) => setAutoplay(e.target.checked);
$('m-close').onclick = () => ($('modal').hidden = true);
panels.onMapClick = (p) => {
  setAutoplay(false);
  setDestination(p);
};
panels.fillPois($('poi'), (poi) => {
  setAutoplay(false);
  setDestination(world.fromLatLon(poi.lat, poi.lon), poi.name);
});
panels.onContribute = async (blob) => {
  const fleet = params.get('fleet') ?? localStorage.getItem('talos.fleet') ?? 'http://localhost:8090';
  const res = await fetch(`${fleet.replace(/\/$/, '')}/v1/contributions`, { method: 'POST', headers: { 'content-type': 'application/zip' }, body: blob });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
};

// ============================================================================ main loop
const PERCEPTION_HZ = 20;
let perceptionAcc = 0;
let signalAcc = 0;
let lastFrame = performance.now();
let fps = 60;
let fpsAcc = 0;
let fpsN = 0;
let uiAcc = 0;

function frame(now) {
  requestAnimationFrame(frame);
  // clamp to [0, 0.1 s]: the frame clock can jump backwards (clock changes, timer virtualisation)
  // and a negative step would freeze the HUD accumulators and corrupt the camera smoothing
  const realDt = Math.max(0, Math.min(0.1, (now - lastFrame) / 1000));
  lastFrame = now;
  fpsAcc += realDt;
  fpsN++;
  if (fpsAcc > 0.5) {
    fps = Math.round(fpsN / fpsAcc);
    fpsAcc = 0;
    fpsN = 0;
  }
  world.update(ego.x, ego.y);
  let rendersSensors = false;
  if (!state.paused && document.body.classList.contains('ready')) {
    let remaining = realDt * state.timeScale;
    while (remaining > 1e-6) {
      const dt = Math.min(1 / 120, remaining);
      remaining -= dt;
      perceptionAcc += dt;
      if (perceptionAcc >= 1 / PERCEPTION_HZ) {
        perceptionAcc -= 1 / PERCEPTION_HZ;
        syncScene();
        perceive();
        rendersSensors = true;
      }
      physics(dt);
    }
    signalAcc += realDt;
    if (signalAcc > 0.25) {
      signalAcc = 0;
      world.updateSignals(state.t);
    }
    autoplayTick();
  }
  syncScene();
  refreshEnv();
  updateCamera(realDt);
  renderer.shadowMap.needsUpdate = true;
  renderer.autoClear = true;
  if (rendersSensors && !document.body.classList.contains('nofeeds')) rig.render(renderer, scene);
  renderer.render(scene, camera);
  renderer.autoClear = false;
  renderer.clearDepth();
  layoutHud();
  renderer.render(hudScene, hudCam);
  if (rendersSensors) panels.drawFeeds(rig);
  uiAcc += realDt;
  if (uiAcc > 1 / 15) {
    uiAcc = 0;
    const ctx = uiContext();
    panels.update(ctx);
    panels.drawMap(ctx);
  }
}

function uiContext() {
  const route = state.route;
  let progress = null;
  if (route) {
    const pr = route.path.project(ego.x, ego.y);
    const remaining = Math.max(0, route.path.length - pr.s);
    progress = { s: pr.s, remaining, frac: pr.s / route.path.length, etaMin: (remaining / 1000 / Math.max(15, Math.abs(ego.v) * 3.6 || 25)) * 60 };
    // next signal and next manoeuvre from the route's events
    const sigEv = route.path.events.find((e) => e.signal && e.s > pr.s - 1);
    if (sigEv) {
      const ctl = signals.controllerAt(sigEv.node);
      if (ctl) {
        const ttc = signals.timeToChange(ctl, sigEv.approach.x, sigEv.approach.y, state.t);
        progress.signal = { state: ttc.now, dist: sigEv.s - pr.s, change: ttc.seconds, next: ttc.next };
      }
    }
    const man = route.path.maneuvers.find((m) => m.s > pr.s);
    if (man) progress.maneuver = { ...man, dist: man.s - pr.s };
  }
  return {
    t: state.t,
    ego,
    dyn,
    tele: dyn.telemetry(),
    road: world.roadInfo(ego),
    latlon: world.toLatLon(ego.x, ego.y),
    safety: { state: state.cmd.state ?? autopilot.safety.state, reason: state.cmd.reason ?? autopilot.safety.reason },
    active: isActive(),
    plan: state.plan,
    tracks: state.tracks,
    detections: state.detections,
    detCount: state.detCount,
    route,
    progress,
    npcs: traffic.vehicles,
    peds: peds.list,
    destination: state.destination,
    fps,
    tickMs: state.tickMs,
    timeScale: state.timeScale,
    stats: state.stats,
    recording: !!state.rec,
    recBytes: state.rec?.bytes ?? 0,
    tiles: world.readyCount,
    headlights: (state.day ?? 1) < 0.5,
  };
}

/** self-driving showcase: pick destinations and engage automatically */
function autoplayTick() {
  if (!state.autoplay) return;
  if (!state.route) return randomDestination();
  const remaining = state.route.path.length - state.route.path.project(ego.x, ego.y).s;
  if (state.plan?.mode === 'ARRIVED' || remaining < 6) {
    state.arrivedAt ??= state.t;
    if (state.t - state.arrivedAt > 3) {
      state.arrivedAt = null;
      randomDestination();
    }
    return;
  }
  if (state.cmd.state === 'FAULT') {
    if (!state.cool || state.t > state.cool) {
      state.cool = state.t + 2;
      engage(false);
    }
    return;
  }
  if (!isActive() && state.t > 2 && (!state.cool || state.t > state.cool)) {
    state.cool = state.t + 2.5;
    engage(true);
  }
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ============================================================================ start
applyTimeOfDay();
setCamera(state.camMode);
world.update(ego.x, ego.y);
loaderMsg('Building the city around you…', 0.6);
requestAnimationFrame(frame);
await new Promise((resolve) => {
  const started = performance.now();
  const check = () => {
    const r = world.readiness(ego.x, ego.y, 700);
    loaderMsg(`Building the city around you… ${Math.round(r * 100)}%`, 0.6 + r * 0.4);
    if (r >= 0.999 || performance.now() - started > 25000) resolve();
    else setTimeout(check, 120);
  };
  check();
});
// the ground under the spawn point (could be a deck)
ego.z = world.groundAt(ego.x, ego.y, spawnAt.z ?? 0).z;
lastGroundZ = ego.z;
traffic.clearAround(ego, 40);
document.body.classList.add('ready');
panels.log('info', `${world.meta.name ?? 'Delhi'}: ${world.meta.stats.signals} signals, ${world.meta.stats.flyoverWays} flyover segments, ${world.meta.lines.length} metro lines. Press H for controls.`, 0);
if (params.get('dest')) {
  const [la, lo] = params.get('dest').split(',').map(Number);
  setDestination(world.fromLatLon(la, lo));
} else if (state.autoplay) randomDestination();

window.talos = { renderer, scene, camera, state, ego, dyn, autopilot, traffic, peds, world, graph, signals, rig, setDestination, engage, setCamera, toggleRecording };

// ============================================================================ helpers
function fmtHour(h) {
  const hh = Math.floor(h) % 24;
  const mm = Math.round((h - Math.floor(h)) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
function wrap(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
function round(v, d) {
  const f = 10 ** d;
  return Math.round(v * f) / f;
}
