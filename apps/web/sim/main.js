import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Autopilot as JsAutopilot, Path, bicycleStep } from '../../../packages/autopilot/src/index.js';
import { buildCity, CITY } from './city.js';
import { Signals, Traffic, Pedestrians } from './traffic.js';
import { createVehicle } from './car.js';
import { SensorRig } from './sensors.js';
import { Hud } from './hud.js';
import { CoreBridge } from './bridge.js';
import { rng } from './textures.js';

// ============================================================================ setup
const params = new URLSearchParams(location.search);
const rand = rng(Number(params.get('seed') ?? 1337));
const GEO = { lat0: 37.7749, lon0: -122.4194 }; // where the virtual city is anchored on the real map

const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, params.has('lowres') ? 1 : 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false; // updated once per frame, reused by the sensor cameras

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.3, 4000);

// sky, sun, ambient
const sky = new Sky();
sky.scale.setScalar(10000);
scene.add(sky);
const skyU = sky.material.uniforms;
skyU.turbidity.value = 6;
skyU.rayleigh.value = 1.6;
skyU.mieCoefficient.value = 0.004;
skyU.mieDirectionalG.value = 0.82;
const sun = new THREE.DirectionalLight(0xfff1dc, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const S = 110;
Object.assign(sun.shadow.camera, { left: -S, right: S, top: S, bottom: -S, near: 10, far: 700 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x4a4035, 0.9);
scene.add(hemi);
scene.fog = new THREE.FogExp2(0xbfd1e5, 0.0012);
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene();
const envSky = new Sky();
envSky.scale.setScalar(1000);
envScene.add(envSky);
let envRT = null;

// world
const city = buildCity(scene, { seed: 42 });
const signals = new Signals(city, rand);
scene.add(signals.group);
const traffic = new Traffic({ scene, city, signals, rand, count: Number(params.get('traffic') ?? 26) });
const peds = new Pedestrians({ scene, city, signals, rand, count: 46 });

// ego vehicle
const egoMesh = createVehicle('car', 0xe9ecef, { ego: true });
scene.add(egoMesh);
const startNode = city.graph.nodes.get('1,2');
const ego = { id: 'ego', cls: 'car', x: startNode.x + 30, y: startNode.y + 1.75, yaw: 0, v: 0, steer: 0, accel: 0, length: 4.5, width: 1.85 };
traffic.extraObstacles = () => [ego];
traffic.clearAround(ego, 35); // NPCs were spawned before the ego existed: never start with one about to hit it
const headlights = [];
for (const z of [-0.65, 0.65]) {
  const l = new THREE.SpotLight(0xfff3dd, 0, 60, 0.5, 0.5, 1.2);
  l.position.set(2.2, 0.8, z);
  l.target.position.set(18, -0.6, z * 3);
  egoMesh.add(l, l.target);
  headlights.push(l);
}

// sensors + brain
const rig = new SensorRig({ ego: egoMesh, renderScale: params.has('lowres') ? 0.35 : 0.5 });
// Brain engine: the Rust brain compiled to WebAssembly by default (?engine=js for the JS reference).
// Loaded dynamically so that a missing/blocked .wasm can never stop the simulator.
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
if (params.get('engine') !== 'js' && !rustBrain.available) console.warn('Rust/WASM brain unavailable, using JavaScript:', rustBrain.loadError);
const autopilot = useRust ? new rustBrain.Autopilot(apOpts) : Object.assign(new JsAutopilot(apOpts), { engine: 'js' });
const ENGINE_LABEL = useRust ? 'Rust → WebAssembly' : 'JavaScript';
const hud = new Hud();

// HUD pass: camera feed thumbnails drawn by WebGL from the sensor render targets
const hudScene = new THREE.Scene();
const hudCam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
const hudPlanes = rig.cams.map((c) => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: c.target.texture, toneMapped: false }));
  m.userData.id = c.id;
  hudScene.add(m);
  return m;
});
function layoutHud() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  hudCam.right = w;
  hudCam.top = h;
  hudCam.updateProjectionMatrix();
  for (const { id, rect, visible } of hud.tileRects()) {
    const m = hudPlanes.find((p) => p.userData.id === id);
    m.visible = visible && rect.width > 0;
    m.scale.set(rect.width, rect.height, 1);
    m.position.set(rect.left + rect.width / 2, h - (rect.top + rect.height / 2), 0);
  }
}

// route ribbon in 3D
const routeMat = new THREE.MeshBasicMaterial({ color: 0x2ee6d6, transparent: true, opacity: 0.38, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
let routeMesh = null;
function drawRoute(points) {
  if (routeMesh) {
    scene.remove(routeMesh);
    routeMesh.geometry.dispose();
    routeMesh = null;
  }
  if (!points || points.length < 2) return;
  const pos = [];
  const idx = [];
  for (let k = 0; k < points.length; k++) {
    const a = points[Math.max(0, k - 1)];
    const b = points[Math.min(points.length - 1, k + 1)];
    const h = Math.atan2(b.y - a.y, b.x - a.x);
    const nx = -Math.sin(h) * 0.9;
    const ny = Math.cos(h) * 0.9;
    pos.push(points[k].x - nx, 0.035, points[k].y - ny, points[k].x + nx, 0.035, points[k].y + ny);
    if (k) idx.push(2 * k - 2, 2 * k - 1, 2 * k, 2 * k - 1, 2 * k + 1, 2 * k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  routeMesh = new THREE.Mesh(g, routeMat);
  routeMesh.renderOrder = 2;
  scene.add(routeMesh);
}

// ============================================================================ state
const state = {
  t: 0, // sim time (s)
  paused: false,
  timeScale: 1,
  camMode: 'chase',
  keys: new Set(),
  route: null, // {path, points}
  destination: null,
  cmd: { steer: 0, accel: 0, active: false, state: 'DISENGAGED', reason: 'startup' },
  plan: null,
  tracks: [],
  detCount: 0,
  overrideKind: null,
  autoplay: params.get('autoplay') !== '0',
  arrivedAt: null,
  stats: { distance: 0, engaged: 0, disengagements: 0, collisions: 0 },
  lastCollision: -10,
  brainMode: 'local',
  hour: Number(params.get('hour') ?? 16.5),
  envDirty: true,
};
const bridge = new CoreBridge({
  onControl: (m) => {
    state.cmd = { steer: m.steer, accel: m.accel, active: m.active, state: m.state, reason: m.reason };
    state.plan = m.plan;
    state.tracks = m.tracks ?? [];
  },
  onRoute: (m) => {
    const pts = m.points.map(([x, y]) => ({ x, y }));
    state.route = { points: pts, path: new Path(pts), remote: true };
    state.destination = pts[pts.length - 1];
    drawRoute(pts);
  },
  onEvent: (m) => {
    if (m.event) hud.log(m.event.type, `[core] ${m.event.message}`, state.t);
    else if (m.reply && m.ok === false) hud.log('warn', `[core] ${m.reply}: ${m.reason}`, state.t);
  },
  onStatus: (s) => {
    hud.log('bridge', s === 'connected' ? 'Connected to TALOS Core — the server is now driving' : 'TALOS Core disconnected — back to in-browser brain', state.t);
    if (s === 'disconnected') setBrain('local');
  },
});

// ============================================================================ routing / engagement
function setDestination(target) {
  state.arrivedAt = null;
  if (bridge.connected) {
    bridge.send({ type: 'destination', x: target.x, y: target.y });
    return;
  }
  const route = city.graph.routeFromPose(ego, target);
  if (!route || route.length < 2) {
    hud.log('warn', 'No route to that point', state.t);
    return;
  }
  const path = mergeFromPose(city.graph.buildLanePath(route), ego);
  autopilot.setRoute(path);
  const points = path.sample(3);
  state.route = { path, points };
  state.destination = points[points.length - 1];
  drawRoute(points);
  hud.log('route', `Route planned: ${(path.length / 1000).toFixed(2)} km via ${route.length} intersections`, state.t);
}

/**
 * If the car is not on the lane the route starts with (say the driver parked it on
 * the pavement or stopped mid-junction), begin the route at the car and blend onto the
 * lane a little further ahead, instead of aiming for a lane point that may be behind
 * the car or across a kerb. Stop lines and speed limits are carried over.
 */
function mergeFromPose(path, pose) {
  const pr = path.project(pose.x, pose.y);
  if (pr.distance < 2) return path;
  const sJoin = Math.min(path.length - 1, pr.s + Math.max(10, Math.min(30, pr.distance * 1.5)));
  const join = path.pointAt(sJoin);
  const jh = path.headingAt(sJoin);
  const d = Math.hypot(join.x - pose.x, join.y - pose.y);
  const p1 = { x: pose.x + Math.cos(pose.yaw) * d * 0.35, y: pose.y + Math.sin(pose.yaw) * d * 0.35 };
  const p2 = { x: join.x - Math.cos(jh) * d * 0.35, y: join.y - Math.sin(jh) * d * 0.35 };
  const pts = [];
  for (let k = 0; k <= 12; k++) {
    const t = k / 12;
    const u = 1 - t;
    pts.push({
      x: u * u * u * pose.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * join.x,
      y: u * u * u * pose.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * join.y,
    });
  }
  for (let i = 0; i < path.points.length; i++) if (path.s[i] > sJoin + 0.5) pts.push(path.points[i]);
  const merged = new Path(pts);
  let lead = 0;
  for (let k = 1; k <= 12; k++) lead += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y);
  const shift = lead - sJoin;
  merged.route = path.route;
  merged.events = (path.events ?? []).filter((e) => e.s + shift > 0).map((e) => ({ ...e, s: e.s + shift }));
  const limits = path.speedLimits ?? [];
  const startLimit = path.speedLimitAt ? path.speedLimitAt(sJoin) : 13.9;
  merged.speedLimits = [{ s: 0, limit: startLimit }, ...limits.filter((e) => e.s + shift > 0).map((e) => ({ ...e, s: e.s + shift }))];
  merged.speedLimitAt = (s) => {
    let lim = merged.speedLimits[0].limit;
    for (const e of merged.speedLimits) if (e.s <= s) lim = e.limit;
    return lim;
  };
  return merged;
}

function randomDestination() {
  const nodes = [...city.graph.nodes.values()];
  for (let k = 0; k < 20; k++) {
    const a = nodes[Math.floor(rand() * nodes.length)];
    const nbrs = city.graph.adj.get(a.id);
    const b = city.graph.nodes.get(nbrs[Math.floor(rand() * nbrs.length)].to);
    const tgt = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (Math.hypot(tgt.x - ego.x, tgt.y - ego.y) > 220) return setDestination(tgt);
  }
}

/** How far the car is from the planned route: distance (m) and heading mismatch (rad). */
function offRoute() {
  const path = state.route?.path;
  if (!path || state.route.remote) return null;
  const p = path.project(ego.x, ego.y);
  let dh = Math.abs(((ego.yaw - p.heading + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI);
  return { distance: p.distance, heading: dh };
}

/**
 * Plan again from where the car is now to the same destination. Used when the
 * driver hands control back after driving somewhere else: following the old line
 * would cut across lanes, kerbs and other traffic to get back onto it.
 */
function rerouteFromHere(why) {
  if (bridge.connected) return;
  if (!state.destination) return randomDestination();
  const dest = { ...state.destination };
  hud.log('route', `Rerouting from here (${why})`, state.t);
  setDestination(dest);
  state.lastReroute = state.t;
}

function engage(on = true) {
  if (bridge.connected) {
    bridge.send({ type: 'engage', on });
    return;
  }
  if (!on) {
    autopilot.disengage('driver request');
    return;
  }
  const off = offRoute();
  if (!state.route || (off && (off.distance > 2.5 || off.heading > Math.PI / 4))) rerouteFromHere('off the planned route');
  const res = autopilot.engage(state.t * 1000);
  if (!res.ok) hud.log('warn', `Cannot engage: ${res.reason}`, state.t);
}

autopilot.safety.onChange(({ state: st, prev, reason }) => {
  hud.log(st === 'DISENGAGED' ? 'disengage' : st === 'ENGAGED' ? 'engage' : 'warn', `${prev} → ${st}: ${reason}`, state.t);
  if (prev !== 'DISENGAGED' && st === 'DISENGAGED' && /override/.test(reason)) state.stats.disengagements++;
});

function setBrain(mode, url) {
  if (mode === 'core') {
    const target = url || document.getElementById('core-url').value;
    hud.log('bridge', `Connecting to ${target}…`, state.t);
    autopilot.disengage('switching brain');
    bridge
      .connect(target, {
        geo: GEO,
        graph: city.graph.toJSON(),
        cameras: rig.cams.map((c) => ({ id: c.id, position: c.position, width: c.width, height: c.height, fov: c.fov, mount: c.mount, name: `sim ${c.id}` })),
      })
      .then(() => {
        setTimeScale(1);
        state.brainMode = 'core';
        document.getElementById('brain-core').classList.add('on');
        document.getElementById('brain-local').classList.remove('on');
        if (state.destination) setTimeout(() => setDestination(state.destination), 150);
      })
      .catch((err) => hud.log('warn', `Could not reach TALOS Core (${err.message}). Start it with "npm run dev".`, state.t));
  } else {
    bridge.disconnect();
    state.brainMode = 'local';
    state.cmd = { steer: 0, accel: 0, active: false, state: 'DISENGAGED', reason: 'in-browser brain' };
    document.getElementById('brain-local').classList.add('on');
    document.getElementById('brain-core').classList.remove('on');
    if (state.destination) setDestination(state.destination);
  }
}

// ============================================================================ time of day
function applyTimeOfDay() {
  const h = state.hour;
  const elev = Math.sin(((h - 6) / 12) * Math.PI) * 62; // degrees
  const azim = ((h - 6) / 12) * 180 - 60;
  const phi = THREE.MathUtils.degToRad(90 - elev);
  const theta = THREE.MathUtils.degToRad(azim);
  const dir = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
  skyU.sunPosition.value.copy(dir);
  envSky.material.uniforms.sunPosition.value.copy(dir);
  for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) envSky.material.uniforms[k].value = skyU[k].value;
  const day = THREE.MathUtils.smoothstep(elev, -4, 14);
  const golden = THREE.MathUtils.smoothstep(elev, 4, 25);
  state.day = day;
  state.sunDir = dir;
  // the directional light doubles as moonlight after sunset (cool, dim, from high up)
  const night = 1 - day;
  state.lightDir = elev > 0 ? dir.clone() : new THREE.Vector3(-dir.x, 1.4, -dir.z).normalize();
  sun.intensity = 3.2 * day + 0.45 * night;
  sun.color.setHSL(0.09 + 0.04 * golden, 0.8 - 0.5 * golden, 0.72 + 0.2 * golden).lerp(new THREE.Color(0x9fb4ff), night);
  hemi.intensity = 0.32 + 0.65 * day;
  hemi.color.setHSL(0.6, 0.5, 0.35 + 0.45 * day);
  hemi.groundColor.setHex(0x4a4035).lerp(new THREE.Color(0x1a1d2a), night);
  const fogDay = new THREE.Color(0xbcd0e2);
  const fogDusk = new THREE.Color(0xd7b48f);
  const fogNight = new THREE.Color(0x0b1220);
  scene.fog.color.copy(fogNight).lerp(fogDusk, day).lerp(fogDay, golden);
  renderer.toneMappingExposure = 0.55 + (1 - day) * 0.35;
  for (const m of city.facadeMats) m.emissiveIntensity = (1 - day) * 0.6;
  city.lampMaterial.emissiveIntensity = (1 - day) * 2.5;
  for (const l of headlights) l.intensity = (1 - day) * 60;
  sky.visible = true;
  state.envDirty = true;
}

function refreshEnv() {
  if (!state.envDirty) return;
  state.envDirty = false;
  if (envRT) envRT.dispose();
  envRT = pmrem.fromScene(envScene, 0.03);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.25 + 0.75 * (state.day ?? 1);
}

function applyVisibility(v) {
  rig.visibility = v;
  scene.fog.density = 0.0009 + (1 - v) * 0.016;
}

// ============================================================================ input
const MANUAL_KEYS = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (MANUAL_KEYS.has(e.code)) {
    e.preventDefault();
    state.keys.add(e.code);
    if (isActive()) state.overrideKind = e.code === 'Space' || e.code === 'KeyS' || e.code === 'ArrowDown' ? 'brake pedal' : e.code.includes('A') || e.code.includes('D') || e.code.includes('Left') || e.code.includes('Right') ? 'steering wheel' : 'accelerator';
    state.autoplay = false;
    syncToggles();
  }
  switch (e.code) {
    case 'KeyE':
      engage(!isActive());
      break;
    case 'KeyR':
      randomDestination();
      break;
    case 'KeyJ':
      spawnJaywalker();
      break;
    case 'KeyC':
      cycleCamera();
      break;
    case 'KeyP':
      state.paused = !state.paused;
      break;
    case 'KeyM':
      document.body.classList.toggle('bigmap');
      layoutHud();
      break;
    case 'KeyH':
      document.body.classList.toggle('help');
      break;
    case 'KeyF':
      document.body.classList.toggle('nofeeds');
      layoutHud();
      break;
    case 'KeyT':
      setTimeScale(state.timeScale === 1 ? 2 : state.timeScale === 2 ? 4 : 1);
      break;
    default:
  }
});
window.addEventListener('keyup', (e) => state.keys.delete(e.code));
function isActive() {
  return state.cmd.active || ['ENGAGED', 'DEGRADED', 'MRM'].includes(state.cmd.state);
}
function setTimeScale(v) {
  // TALOS Core runs on wall-clock time, so a bridged simulation must run in real time
  state.timeScale = bridge.connected ? 1 : v;
  document.getElementById('speed-scale').value = String(state.timeScale);
}

const orbit = new OrbitControls(camera, canvas);
orbit.enabled = false;
orbit.enableDamping = true;
orbit.maxPolarAngle = Math.PI * 0.48;
const CAM_MODES = ['chase', 'orbit', 'hood', 'top', 'cinematic'];
function cycleCamera() {
  setCamera(CAM_MODES[(CAM_MODES.indexOf(state.camMode) + 1) % CAM_MODES.length]);
}
function setCamera(mode) {
  state.camMode = mode;
  orbit.enabled = mode === 'orbit';
  if (mode === 'orbit') {
    orbit.target.set(ego.x, 1, ego.y);
    camera.position.set(ego.x - 18, 12, ego.y + 18);
  }
  document.getElementById('cam-mode').textContent = mode;
}

hud.map.addEventListener('click', (e) => {
  const r = hud.map.getBoundingClientRect();
  const dpr = hud.map.width / r.width;
  const w = hud.mapTransform().toWorld((e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr);
  state.autoplay = false;
  syncToggles();
  setDestination(w);
});

function spawnJaywalker() {
  if (!state.route) {
    hud.log('warn', 'Set a route first so the pedestrian steps out in front of you', state.t);
    return;
  }
  state.route.path ??= new Path(state.route.points);
  const ahead = Math.max(22, ego.v * 2.6);
  peds.spawnJaywalker(ego, state.route.path, ahead);
  hud.log('hazard', `Pedestrian stepping into the road ~${ahead.toFixed(0)} m ahead`, state.t);
}

// UI wiring
const $ = (id) => document.getElementById(id);
$('btn-engage').onclick = () => engage(!isActive());
$('btn-dest').onclick = () => {
  state.autoplay = false;
  syncToggles();
  randomDestination();
};
$('btn-jay').onclick = spawnJaywalker;
$('btn-cam').onclick = cycleCamera;
$('btn-help').onclick = () => document.body.classList.toggle('help');
$('btn-map').onclick = () => {
  document.body.classList.toggle('bigmap');
  layoutHud();
};
$('hour').oninput = (e) => {
  state.hour = Number(e.target.value);
  $('hour-val').textContent = fmtHour(state.hour);
  applyTimeOfDay();
};
$('visibility').oninput = (e) => applyVisibility(Number(e.target.value));
$('traffic').oninput = (e) => traffic.setCount(Number(e.target.value));
$('speed-scale').onchange = (e) => setTimeScale(Number(e.target.value));
$('autoplay').onchange = (e) => {
  state.autoplay = e.target.checked;
};
$('brain-local').onclick = () => setBrain('local');
$('brain-core').onclick = () => setBrain('core');
$('panel-toggle').onclick = () => document.body.classList.toggle('panel-closed');
function syncToggles() {
  $('autoplay').checked = state.autoplay;
}
function fmtHour(h) {
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
$('hour').value = state.hour;
$('hour-val').textContent = fmtHour(state.hour);
$('core-url').value = params.get('core') ?? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname || 'localhost'}:8080/ws/sim`;

// ============================================================================ simulation
const PERCEPTION_HZ = 20;
let perceptionAcc = 0;
let lastFrame = performance.now();
let fpsAcc = 0;
let fpsFrames = 0;
let fps = 60;

function manualControl(dt) {
  const k = state.keys;
  const up = k.has('KeyW') || k.has('ArrowUp');
  const down = k.has('KeyS') || k.has('ArrowDown') || k.has('Space');
  const left = k.has('KeyA') || k.has('ArrowLeft');
  const right = k.has('KeyD') || k.has('ArrowRight');
  const accel = up ? 2.8 * (1 - ego.v / 30) : down ? -7 : -0.25;
  const steerTarget = ((right ? 1 : 0) - (left ? 1 : 0)) * (0.55 / (1 + ego.v * 0.09));
  void dt;
  return { steer: steerTarget, accel };
}

function perceive() {
  const actors = [
    ...traffic.vehicles.map((v) => ({ id: v.id, cls: v.cls, x: v.x, y: v.y, yaw: v.yaw, length: v.length, width: v.width, height: v.mesh.userData.height })),
    ...peds.list.map((p) => ({ id: p.id, cls: 'person', x: p.x, y: p.y, yaw: p.heading ?? 0, length: 0.5, width: 0.5, height: 1.75 })),
  ];
  const heads = signals.approaches.map((a) => ({ ...a.head, state: a.state ?? 'red' }));
  const detections = rig.detect(ego, actors, heads, city.occluded, rand);
  state.detCount = Object.values(detections).reduce((n, d) => n + d.length, 0);
  const override = state.overrideKind;
  state.overrideKind = null;
  if (bridge.connected) {
    bridge.sendState({ pose: { x: ego.x, y: ego.y, yaw: ego.yaw }, speed: ego.v, detections, override });
    return;
  }
  const out = autopilot.tick({ t: state.t * 1000, pose: ego, speed: ego.v, detections, override });
  state.cmd = out.command;
  state.plan = out.plan;
  state.tracks = out.tracks;
}

function physics(dt) {
  state.t += dt;
  signals.update(state.t, ego);
  // control: autopilot when active, else the human
  let target;
  if (isActive() && state.cmd.active) target = { steer: state.cmd.steer, accel: state.cmd.accel };
  else target = manualControl(dt);
  // actuator dynamics: steering rate limit + longitudinal lag
  const maxDs = 1.2 * dt;
  ego.steer += Math.max(-maxDs, Math.min(maxDs, target.steer - ego.steer));
  ego.accel += (target.accel - ego.accel) * Math.min(1, dt / 0.15);
  const px = ego.x;
  const py = ego.y;
  bicycleStep(ego, ego.steer, ego.accel, dt);
  const moved = Math.hypot(ego.x - px, ego.y - py);
  state.stats.distance += moved;
  if (isActive()) state.stats.engaged += moved;

  traffic.step(dt, ego);
  peds.update(dt, state.t);
  collisions();
}

function collisions() {
  const circles = (o, n = 3) => {
    const out = [];
    const c = Math.cos(o.yaw);
    const s = Math.sin(o.yaw);
    for (let k = 0; k < n; k++) {
      const f = (k / (n - 1) - 0.5) * (o.length - o.width);
      out.push([o.x + c * f, o.y + s * f]);
    }
    return out;
  };
  const egoC = circles(ego);
  const hit = (pts, r) => egoC.some(([x, y]) => pts.some(([a, b]) => Math.hypot(a - x, b - y) < r));
  for (const v of traffic.vehicles) {
    if (Math.abs(v.x - ego.x) > 12 || Math.abs(v.y - ego.y) > 12) continue;
    if (hit(circles(v), (v.width + ego.width) / 2 * 0.95)) return onCollision(v);
  }
  for (const p of peds.list) {
    if (Math.abs(p.x - ego.x) > 6 || Math.abs(p.y - ego.y) > 6) continue;
    if (hit([[p.x, p.y]], ego.width / 2 + 0.3)) return onCollision(p);
  }
}

function onCollision(o) {
  if (state.t - state.lastCollision < 3) return;
  state.lastCollision = state.t;
  if (ego.v < 0.5 && (o.v ?? 0) > 0.5) {
    hud.log('warn', `Rear-ended by ${o.cls} while stationary`, state.t);
    return;
  }
  state.stats.collisions++;
  hud.log('collision', `COLLISION with ${o.cls} at ${(ego.v * 3.6).toFixed(0)} km/h`, state.t);
  ego.v = 0;
  document.body.classList.add('flash');
  setTimeout(() => document.body.classList.remove('flash'), 400);
}

const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3();
function updateCamera(dt) {
  const c = Math.cos(ego.yaw);
  const s = Math.sin(ego.yaw);
  const desired = new THREE.Vector3();
  const look = new THREE.Vector3();
  switch (state.camMode) {
    case 'orbit':
      orbit.target.lerp(new THREE.Vector3(ego.x, 1, ego.y), 0.2);
      orbit.update();
      return;
    case 'hood':
      desired.set(ego.x + c * 0.4, 1.32, ego.y + s * 0.4).add(new THREE.Vector3(-s * -0.35, 0, c * -0.35));
      look.set(ego.x + c * 30, 1.0, ego.y + s * 30);
      camera.position.copy(desired);
      camera.lookAt(look);
      return;
    case 'top':
      desired.set(ego.x - c * 0.1, 95, ego.y - s * 0.1);
      look.set(ego.x, 0, ego.y);
      break;
    case 'cinematic': {
      const a = state.t * 0.12;
      desired.set(ego.x + Math.cos(a) * 16, 4.5 + Math.sin(a * 0.7) * 2, ego.y + Math.sin(a) * 16);
      look.set(ego.x, 1.2, ego.y);
      break;
    }
    default:
      desired.set(ego.x - c * 10.5, 4.2, ego.y - s * 10.5);
      look.set(ego.x + c * 6, 1.2, ego.y + s * 6);
  }
  const k = 1 - Math.exp(-dt * 6);
  camPos.lerp(desired, camPos.lengthSq() ? k : 1);
  camLook.lerp(look, camLook.lengthSq() ? k : 1);
  camera.position.copy(camPos);
  camera.lookAt(camLook);
}

function syncScene() {
  egoMesh.position.set(ego.x, 0, ego.y);
  egoMesh.rotation.y = -ego.yaw;
  egoMesh.userData.tail.emissiveIntensity = ego.accel < -0.6 ? 2.4 : 0.3 + (1 - (state.day ?? 1)) * 0.6;
  const glow = egoMesh.userData.glow;
  if (glow) glow.emissive.setHex(isActive() ? 0x2ee6d6 : 0x40505a);
  traffic.sync();
  peds.sync();
  // the shadow camera follows the ego vehicle
  const d = state.lightDir ?? new THREE.Vector3(0, 1, 0);
  sun.position.set(ego.x + d.x * 300, Math.max(30, d.y * 300), ego.y + d.z * 300);
  sun.target.position.set(ego.x, 0, ego.y);
  sun.target.updateMatrixWorld();
}

function frame(now) {
  requestAnimationFrame(frame);
  const realDt = Math.max(0, Math.min(0.1, (now - lastFrame) / 1000)); // never negative: the frame clock can jump back
  lastFrame = now;
  fpsAcc += realDt;
  fpsFrames++;
  if (fpsAcc > 0.5) {
    fps = Math.round(fpsFrames / fpsAcc);
    fpsAcc = 0;
    fpsFrames = 0;
  }
  let rendersSensors = false;
  if (!state.paused) {
    let remaining = realDt * state.timeScale;
    if (bridge.connected) state.timeScale = 1;
    while (remaining > 1e-6) {
      const dt = Math.min(1 / 60, remaining);
      remaining -= dt;
      perceptionAcc += dt;
      if (perceptionAcc >= 1 / PERCEPTION_HZ) {
        perceptionAcc -= 1 / PERCEPTION_HZ;
        syncScene();
        traffic.plan(state.t, [ego, ...peds.list]);
        perceive();
        rendersSensors = true;
      }
      physics(dt);
    }
    routeWatchdog();
    autoplayTick();
  }
  syncScene();
  refreshEnv();
  updateCamera(realDt);

  renderer.shadowMap.needsUpdate = true;
  renderer.autoClear = true; // (the HUD pass below leaves it false)
  if (rendersSensors && !document.body.classList.contains('nofeeds')) {
    rig.render(renderer, scene);
    bridge.maybeSendVideo(rig, renderer);
  }
  renderer.render(scene, camera);
  renderer.autoClear = false;
  renderer.clearDepth();
  renderer.render(hudScene, hudCam);

  if (rendersSensors || state.paused) hud.drawFeeds(rig);
  hud.drawMap({ city, ego, route: state.route?.points, npcs: traffic.vehicles, peds: peds.list, tracks: state.tracks, destination: state.destination, signals, t: state.t });
  const total = Math.max(1, state.stats.distance);
  hud.update({
    ego,
    safety: { state: state.cmd.state ?? autopilot.safety.state, reason: state.cmd.reason ?? autopilot.safety.reason },
    plan: state.plan,
    route: state.route,
    tracks: state.tracks,
    detCount: state.detCount,
    fps,
    timeScale: state.timeScale,
    brain: bridge.connected ? `TALOS Core · ${bridge.latencyMs ?? '…'} ms RTT` : `In-browser · ${ENGINE_LABEL}`,
    stats: { distance: state.stats.distance, engagedPct: Math.round((state.stats.engaged / total) * 100), disengagements: state.stats.disengagements, collisions: state.stats.collisions },
  });
}

/** While engaged, never chase a route the car has drifted away from: plan a fresh one. */
function routeWatchdog() {
  if (!isActive() || bridge.connected) return;
  if (state.t - (state.lastReroute ?? -10) < 3) return;
  const off = offRoute();
  if (off && (off.distance > 6 || (off.distance > 2.5 && off.heading > Math.PI / 2))) rerouteFromHere('drifted off route');
}

/** Self-driving showcase: pick destinations and engage automatically. */
function autoplayTick() {
  if (!state.autoplay) return;
  const mode = state.plan?.mode;
  if (!state.route) {
    randomDestination();
    return;
  }
  if (mode === 'ARRIVED' || (state.route && !isActive() && state.plan?.remaining < 4)) {
    state.arrivedAt ??= state.t;
    if (state.t - state.arrivedAt > 2.5) {
      state.arrivedAt = null;
      randomDestination();
    }
    return;
  }
  if (state.cmd.state === 'FAULT') {
    // a human would acknowledge the fault by taking over; the demo does the same, then re-engages
    if (!state.engageCooldown || state.t > state.engageCooldown) {
      state.engageCooldown = state.t + 2;
      engage(false);
    }
    return;
  }
  if (!isActive() && state.t > 1.5) {
    if (!state.engageCooldown || state.t > state.engageCooldown) {
      state.engageCooldown = state.t + 2;
      engage(true);
    }
  }
  // demo hazard every ~40 s of driving
  if (isActive() && ego.v > 7 && state.t - (state.lastJay ?? 0) > 40) {
    state.lastJay = state.t;
    spawnJaywalker();
  }
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  layoutHud();
});
new ResizeObserver(() => layoutHud()).observe(document.getElementById('feeds'));

applyTimeOfDay();
applyVisibility(1);
setCamera(params.get('cam') ?? 'chase');
layoutHud();
hud.log('info', 'TALOS simulator ready — autopilot demo starting. Press H for controls.', 0);
document.body.classList.add('ready');
requestAnimationFrame(frame);

// expose for debugging / automated tests
window.talos = { renderer, scene, state, ego, autopilot, traffic, peds, city, rig, setDestination, engage, setBrain, signals };
if (params.get('brain') === 'core') setTimeout(() => setBrain('core'), 500);
