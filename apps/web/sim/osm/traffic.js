import * as THREE from 'three';
import { createVehicle, DIMS, DET_CLASS } from '../car.js';

/**
 * Background traffic for a real city: vehicles live in a bubble around the
 * ego car (spawned 120–380 m away, removed beyond 480 m), wander the road
 * graph on the correct side of the road, follow lanes with the Intelligent
 * Driver Model, obey signals (stop on red, stop on amber when they can),
 * slow for curves and junctions, and yield to anything in front of them,
 * including the ego car.
 *
 * The mix is Delhi's: cars and SUVs, green-and-yellow CNG autos, motorbikes
 * (which drift within their lane), DTC buses and the odd truck.
 */
const MIX = [
  ['car', 40],
  ['suv', 12],
  ['auto', 16],
  ['bike', 18],
  ['bus', 6],
  ['van', 5],
  ['truck', 3],
];
const BUS_COLOURS = [0xc62828, 0x2e7d32, 0x1565c0];
const SPAWN_MIN = 70;
const SPAWN_MAX = 380;
const DESPAWN = 480;
const LOOKAHEAD_EDGES = 4;

export class OsmTraffic {
  constructor({ scene, graph, signals, rand, count = 40 }) {
    Object.assign(this, { scene, graph, signals, rand });
    this.target = count;
    this.vehicles = [];
    this.nextId = 1;
    this.extraObstacles = () => [];
    this.t = 0;
  }

  setCount(n) {
    this.target = n;
  }

  #pickKind() {
    const total = MIX.reduce((a, m) => a + m[1], 0);
    let x = this.rand() * total;
    for (const [k, w] of MIX) if ((x -= w) <= 0) return k;
    return 'car';
  }

  /** try to spawn one vehicle somewhere in the ring around the ego */
  #spawn(ego) {
    const g = this.graph;
    for (let attempt = 0; attempt < 12; attempt++) {
      const ang = this.rand() * Math.PI * 2;
      const r = SPAWN_MIN + this.rand() * (SPAWN_MAX - SPAWN_MIN);
      const near = g.nearestEdge(ego.x + Math.cos(ang) * r, ego.y + Math.sin(ang) * r, 120);
      if (!near) continue;
      const k = near.edge ?? near.k ?? near;
      const cls = g.className(k);
      if (cls === 'service' || cls === 'living_street') continue;
      const canFwd = g.dir[k] & 1;
      const canRev = g.dir[k] & 2;
      const rev = canFwd && canRev ? this.rand() < 0.5 : !canFwd;
      const kind = this.#pickKind();
      if ((kind === 'bus' || kind === 'truck') && g.rank(k) > 4) continue;
      const v = this.#make(kind, [[k, rev]], this.rand() * g.len[k] * 0.8);
      if (!v) continue;
      // never spawn on top of someone or right in front of the ego
      const others = [...this.vehicles, ...this.extraObstacles()];
      if (others.some((o) => Math.hypot(o.x - v.x, o.y - v.y) < 12)) {
        this.#dispose(v);
        continue;
      }
      if (Math.hypot(v.x - ego.x, v.y - ego.y) < SPAWN_MIN * 0.8) {
        this.#dispose(v);
        continue;
      }
      this.vehicles.push(v);
      return v;
    }
    return null;
  }

  #make(kind, edges, startS) {
    const v = {
      id: `npc${this.nextId++}`,
      kind,
      cls: DET_CLASS[kind] ?? 'car',
      edges,
      v: 0,
      s: 0,
      lane: null,
      aggress: 0.85 + this.rand() * 0.3,
      weave: kind === 'bike' ? (this.rand() - 0.5) * 1.4 : 0,
      length: DIMS[kind].length,
      width: DIMS[kind].width,
      brake: false,
    };
    if (!this.#extend(v)) return null;
    v.path = this.graph.buildPath(v.edges, { startS, lane: v.weave ? 0 : null });
    v.startS = startS;
    if (!v.path || v.path.length < 10) return null;
    v.s = 0;
    const p = v.path.pointAt(0);
    v.x = p.x;
    v.y = p.y;
    v.z = v.path.zAt(0);
    v.yaw = v.path.headingAt(0);
    v.v = Math.min(this.#limit(v, 0), 8 + this.rand() * 6);
    v.mesh = createVehicle(kind, kind === 'bus' ? BUS_COLOURS[Math.floor(this.rand() * BUS_COLOURS.length)] : undefined);
    v.mesh.matrixAutoUpdate = true;
    v.height = v.mesh.userData.height;
    this.scene.add(v.mesh);
    return v;
  }

  /** append onward edges so the path always reaches a few junctions ahead */
  #extend(v) {
    while (v.edges.length < LOOKAHEAD_EDGES) {
      const [k, rev] = v.edges[v.edges.length - 1];
      const node = this.graph.to(k, rev);
      const nxt = this.graph.randomNext(node, [k, rev], this.rand, { allow: (e) => !(v.kind === 'bus' && this.graph.rank(e) > 5) });
      if (!nxt) return v.edges.length >= 1;
      v.edges.push(nxt);
    }
    return true;
  }

  /** drop finished edges and rebuild the lane path from the current position */
  #replan(v) {
    const g = this.graph;
    let along = v.s + (v.startS ?? 0); // distance along the first edge's centre line (approx.)
    while (v.edges.length > 1 && along > g.len[v.edges[0][0]]) {
      along -= g.len[v.edges[0][0]];
      v.edges.shift();
    }
    if (!this.#extend(v)) return false;
    const startS = Math.max(0, Math.min(along - 4, g.len[v.edges[0][0]] - 0.5));
    const path = g.buildPath(v.edges, { startS, lane: v.weave ? 0 : null });
    if (!path || path.length < 5) return false;
    v.path = path;
    v.startS = startS;
    v.s = path.project(v.x, v.y).s;
    return true;
  }

  #limit(v, s) {
    const lim = v.path.speedLimitAt ? v.path.speedLimitAt(s) : 13;
    const base = lim * v.aggress * (v.kind === 'bus' || v.kind === 'truck' ? 0.8 : v.kind === 'auto' ? 0.75 : 1);
    // curvature ahead: v² κ ≤ 2.2 m/s² lateral
    let vc = base;
    for (let d = 0; d <= 40; d += 8) {
      const k = Math.max(1e-4, v.path.curvatureAt(Math.min(v.path.length - 1, s + d)));
      const vmax = Math.sqrt(2.2 / k + 2 * 2.0 * d);
      vc = Math.min(vc, vmax);
    }
    return Math.max(2, vc);
  }

  /** vehicle / ego / pedestrian gap ahead in this vehicle's corridor */
  #leaderGap(v, all, peds) {
    const c = Math.cos(v.yaw);
    const s = Math.sin(v.yaw);
    let gap = Infinity;
    let lv = 0;
    const consider = (o, isPed) => {
      if (o === v) return;
      const dx = o.x - v.x;
      const dy = o.y - v.y;
      if (Math.abs(dx) > 60 || Math.abs(dy) > 60) return;
      if (o.z != null && v.z != null && Math.abs(o.z - v.z) > 3) return; // on another deck
      const lon = dx * c + dy * s;
      const lat = -dx * s + dy * c;
      if (lon <= 0 || lon > 55) return;
      // corridor follows the path's curvature a little: widen with distance
      const half = (v.width + (o.width ?? 0.6)) / 2 + 0.35 + lon * 0.02;
      // predicted lateral position of the other in 1 s
      const ovx = Math.cos(o.yaw ?? 0) * (o.v ?? 0);
      const ovy = Math.sin(o.yaw ?? 0) * (o.v ?? 0);
      const latF = lat + (-ovx * s + ovy * c) * 1.0;
      if (Math.abs(lat) > half && Math.abs(latF) > half && Math.sign(lat) === Math.sign(latF)) return;
      const dh = Math.abs(wrap((o.yaw ?? v.yaw) - v.yaw));
      if (!isPed && dh > 2.4 && lon > 8) return; // oncoming in its own lane
      if (!isPed && dh > 0.8 && dh <= 2.4) {
        // crossing traffic: yield only if it is not also yielding to us (tie-break by id)
        const oc = Math.cos(o.yaw), os = Math.sin(o.yaw);
        const olon = -dx * oc - dy * os;
        const olat = dx * os - dy * oc;
        const theySeeUs = olon > 0 && olon < 55 && Math.abs(olat) < half;
        if (theySeeUs && (o.id ?? '') > v.id && lon > 6) return;
      }
      const g = lon - (v.length + (o.length ?? 0.6)) / 2;
      if (g < gap) {
        gap = g;
        lv = (o.v ?? 0) * Math.cos(dh);
      }
    };
    for (const o of all) consider(o, false);
    for (const p of peds) consider({ ...p, v: 0, length: 0.6, width: 0.6 }, true);
    return { gap, lv };
  }

  step(dt, ego, peds = []) {
    this.t += dt;
    const g = this.graph;
    // population management
    for (let k = this.vehicles.length - 1; k >= 0; k--) {
      const v = this.vehicles[k];
      if (Math.hypot(v.x - ego.x, v.y - ego.y) > DESPAWN || v.dead) {
        this.#dispose(v);
        this.vehicles.splice(k, 1);
      }
    }
    if (this.vehicles.length < this.target) this.#spawn(ego);
    if (this.vehicles.length > this.target) {
      const far = this.vehicles.reduce((a, b) => (Math.hypot(b.x - ego.x, b.y - ego.y) > Math.hypot(a.x - ego.x, a.y - ego.y) ? b : a));
      far.dead = true;
    }
    const all = [...this.vehicles, ...this.extraObstacles()];
    for (const v of this.vehicles) {
      if (v.s > v.path.length - 45 && !this.#replan(v)) {
        v.dead = true;
        continue;
      }
      const v0 = this.#limit(v, v.s);
      // signals and junctions ahead on our path
      let stopAt = Infinity;
      for (const ev of v.path.events) {
        const d = ev.s - v.s;
        if (d < -1 || d > 70) continue;
        if (ev.signal) {
          const ctl = this.signals.controllerAt(ev.node);
          if (!ctl) continue;
          const st = this.signals.stateAt(ctl, ev.approach.x, ev.approach.y, this.t);
          const canStop = v.v * v.v / (2 * 3.5) < d - 1;
          if (st === 'red' || (st === 'amber' && canStop)) stopAt = Math.min(stopAt, d - 1.5);
        }
      }
      const { gap, lv } = this.#leaderGap(v, all, peds);
      // IDM
      const aMax = v.kind === 'bike' ? 2.6 : v.kind === 'bus' || v.kind === 'truck' ? 1.0 : 1.8;
      const b = 2.4;
      const s0 = 2.2;
      const T = v.kind === 'bike' ? 0.9 : 1.3;
      let acc = aMax * (1 - (v.v / Math.max(1, v0)) ** 4);
      const idm = (gp, vl) => {
        const dv = v.v - vl;
        const sStar = s0 + Math.max(0, v.v * T + (v.v * dv) / (2 * Math.sqrt(aMax * b)));
        return -aMax * (sStar / Math.max(0.1, gp)) ** 2;
      };
      if (gap < 80) acc += idm(gap, lv);
      if (stopAt < 80) acc = Math.min(acc, aMax * (1 - (v.v / Math.max(1, v0)) ** 4) + idm(Math.max(0.1, stopAt), 0));
      acc = Math.max(-8, Math.min(aMax, acc));
      v.brake = acc < -0.8;
      v.v = Math.max(0, v.v + acc * dt);
      v.accel = acc;
      v.s += v.v * dt;
      const p = v.path.pointAt(Math.min(v.s, v.path.length));
      let h = v.path.headingAt(Math.min(v.s, v.path.length - 0.5));
      // motorbikes drift within the lane
      const wv = v.weave ? v.weave * Math.sin(this.t * 0.25 + v.aggress * 40) * 0.6 : 0;
      v.x = p.x + Math.cos(h + Math.PI / 2) * -wv;
      v.y = p.y + Math.sin(h + Math.PI / 2) * -wv;
      v.z = v.path.zAt(Math.min(v.s, v.path.length));
      // smooth yaw
      v.yaw += wrap(h - v.yaw) * Math.min(1, dt * 8);
      void g;
    }
  }

  /** remove NPCs close to a point (e.g. around the ego after a teleport) */
  clearAround(p, r) {
    for (const v of this.vehicles) if (Math.hypot(v.x - p.x, v.y - p.y) < r) v.dead = true;
  }

  clear() {
    for (const v of this.vehicles) this.#dispose(v);
    this.vehicles = [];
  }

  sync(day = 1) {
    for (const v of this.vehicles) {
      v.mesh.position.set(v.x, v.z ?? 0, v.y);
      v.mesh.rotation.y = -v.yaw;
      v.mesh.userData.tail.emissiveIntensity = v.brake ? 2.2 : 0.25 + (1 - day) * 0.6;
    }
  }

  #dispose(v) {
    if (!v.mesh) return;
    this.scene.remove(v.mesh);
    v.mesh.userData.paint?.dispose();
    v.mesh.userData.tail?.dispose();
  }
}

/**
 * Pedestrians: people walking along the footpaths of nearby roads, crossing at
 * zebra crossings, and on demand a jaywalker who steps out in front of the ego.
 */
export class OsmPedestrians {
  constructor({ scene, graph, rand, count = 30 }) {
    Object.assign(this, { scene, graph, rand });
    this.target = count;
    this.list = [];
    this.max = 160;
    const torso = new THREE.CapsuleGeometry(0.2, 0.55, 3, 8);
    torso.translate(0, 1.15, 0);
    const head = new THREE.SphereGeometry(0.13, 10, 8);
    head.translate(0, 1.66, 0);
    const leg = new THREE.BoxGeometry(0.14, 0.82, 0.16);
    leg.translate(0, -0.41, 0);
    this.torso = new THREE.InstancedMesh(torso, new THREE.MeshStandardMaterial({ roughness: 0.9 }), this.max);
    this.head = new THREE.InstancedMesh(head, new THREE.MeshStandardMaterial({ roughness: 0.8 }), this.max);
    this.legs = new THREE.InstancedMesh(leg, new THREE.MeshStandardMaterial({ color: 0x2b2f3a, roughness: 0.9 }), this.max * 2);
    for (const m of [this.torso, this.head, this.legs]) {
      m.castShadow = true;
      m.count = 0;
      m.frustumCulled = false;
      scene.add(m);
    }
    const SAREE = [0xc2185b, 0xf57c00, 0x7b1fa2, 0x00897b, 0xfbc02d, 0x1976d2, 0xe0e0e0, 0x5d4037, 0x455a64, 0xd32f2f];
    this.colors = SAREE.map((c) => new THREE.Color(c));
  }

  setCount(n) {
    this.target = n;
  }

  #add(p) {
    if (this.list.length >= this.max) return null;
    p.id = `ped${Math.floor(this.rand() * 1e9)}`;
    p.cls = 'person';
    p.phase = this.rand() * 6;
    p.vx = p.vy = 0;
    p.length = p.width = 0.6;
    p.color = this.colors[Math.floor(this.rand() * this.colors.length)];
    p.skin = new THREE.Color().setHSL(0.07, 0.45, 0.25 + this.rand() * 0.25);
    this.list.push(p);
    return p;
  }

  /** a walker on the footpath of a road near the ego, heading along it */
  #spawnWalker(ego) {
    const g = this.graph;
    const ang = this.rand() * Math.PI * 2;
    const r = 25 + this.rand() * 140;
    const near = g.nearestEdge(ego.x + Math.cos(ang) * r, ego.y + Math.sin(ang) * r, 60);
    if (!near) return;
    const k = near.edge ?? near.k ?? near;
    if (g.br[k] || g.rank(k) <= 1) return; // no footpaths on flyovers / expressways
    const pts = g.points(k, this.rand() < 0.5);
    if (pts.length < 2 || pts.some((p) => Math.abs(p.z) > 0.5)) return;
    const side = this.rand() < 0.5 ? 1 : -1;
    const off = g.w[k] / 2 + 1.2 + this.rand() * 0.8;
    const route = pts.map((p, i) => {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: p.x + ((b.y - a.y) / L) * off * side, y: p.y - ((b.x - a.x) / L) * off * side };
    });
    this.#add({ kind: 'walker', route, i: 1, x: route[0].x, y: route[0].y, speed: 1.0 + this.rand() * 0.5 });
  }

  /** a pedestrian who steps into the road in front of the ego vehicle */
  spawnJaywalker(ego, path, sAhead = 32, roadHalf = 5) {
    if (!path) return null;
    const proj = path.project(ego.x, ego.y);
    const s = Math.min(path.length - 5, proj.s + sAhead);
    const p = path.pointAt(s);
    const h = path.headingAt(s);
    // step out from the kerb on the near side (left in left-hand traffic) and cross
    const lx = Math.sin(h);
    const ly = -Math.cos(h);
    const start = { x: p.x + lx * 3.2, y: p.y + ly * 3.2 };
    const end = { x: p.x - lx * (roadHalf * 2 + 2), y: p.y - ly * (roadHalf * 2 + 2) };
    return this.#add({ kind: 'jaywalker', route: [start, end], i: 1, x: start.x, y: start.y, speed: 1.6, delay: 0.3 });
  }

  update(dt, ego) {
    while (this.list.filter((p) => p.kind === 'walker').length < this.target && this.list.length < this.max) {
      const before = this.list.length;
      this.#spawnWalker(ego);
      if (this.list.length === before) break;
    }
    for (let k = this.list.length - 1; k >= 0; k--) {
      const p = this.list[k];
      if (p.kind === 'walker' && Math.hypot(p.x - ego.x, p.y - ego.y) > 260) {
        this.list.splice(k, 1);
        continue;
      }
      if (p.delay > 0) {
        p.delay -= dt;
        p.vx = p.vy = 0;
        continue;
      }
      const tgt = p.route[p.i];
      if (!tgt) {
        this.list.splice(k, 1);
        continue;
      }
      const d = Math.hypot(tgt.x - p.x, tgt.y - p.y);
      if (d < 0.3) {
        p.i++;
        continue;
      }
      p.vx = ((tgt.x - p.x) / d) * p.speed;
      p.vy = ((tgt.y - p.y) / d) * p.speed;
      const st = Math.min(d, p.speed * dt);
      p.x += ((tgt.x - p.x) / d) * st;
      p.y += ((tgt.y - p.y) / d) * st;
      p.heading = Math.atan2(p.vy, p.vx);
      p.v = p.speed;
      p.yaw = p.heading;
      p.phase += dt * p.speed * 4.2;
    }
  }

  sync(groundAt) {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const qLeg = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const up = new THREE.Vector3(0, 1, 0);
    const eul = new THREE.Euler();
    const pos = new THREE.Vector3();
    this.list.forEach((p, k) => {
      const moving = Math.hypot(p.vx, p.vy) > 0.1;
      q.setFromAxisAngle(up, -(p.heading ?? 0));
      const bob = moving ? Math.abs(Math.sin(p.phase)) * 0.04 : 0;
      const base = (groundAt ? groundAt(p.x, p.y, 0) : 0) + (p.kind === 'walker' ? 0.12 : 0);
      m.compose(pos.set(p.x, base + bob, p.y), q, one);
      this.torso.setMatrixAt(k, m);
      this.head.setMatrixAt(k, m);
      this.torso.setColorAt(k, p.color);
      this.head.setColorAt(k, p.skin);
      for (let l = 0; l < 2; l++) {
        const swing = moving ? Math.sin(p.phase + l * Math.PI) * 0.5 : 0;
        qLeg.setFromEuler(eul.set(0, -(p.heading ?? 0), swing, 'YXZ'));
        const side = l ? 0.1 : -0.1;
        const h = p.heading ?? 0;
        m.compose(pos.set(p.x - Math.sin(h) * side, base + 0.84 + bob, p.y + Math.cos(h) * side), qLeg, one);
        this.legs.setMatrixAt(k * 2 + l, m);
      }
    });
    this.torso.count = this.head.count = this.list.length;
    this.legs.count = this.list.length * 2;
    for (const im of [this.torso, this.head, this.legs]) im.instanceMatrix.needsUpdate = true;
    if (this.torso.instanceColor) this.torso.instanceColor.needsUpdate = true;
    if (this.head.instanceColor) this.head.instanceColor.needsUpdate = true;
  }
}

function wrap(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}
