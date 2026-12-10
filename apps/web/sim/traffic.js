import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Planner, bicycleStep, toEgo } from '../../../packages/autopilot/src/index.js';
import { CITY } from './city.js';
import { createVehicle, DIMS } from './car.js';

// ======================================================================== signals
// Actuated signals: each light keeps a minimum green, rests on its current phase,
// and changes early when the car approaches on the red street (like a loop detector
// or camera in the road). Without demand it still alternates on a max-green timer.
const CYCLE = { minGreen: 7, maxGreen: 22, extendGreen: 35, yellow: 3, allRed: 1 };
const DETECT_RANGE = 75; // m before the junction at which the approaching car is sensed

/**
 * Signal controller for every signalised intersection. Alternates between the
 * east-west (EW) and north-south (NS) phases; see CYCLE for the timing rules.
 */
export class Signals {
  constructor(city, rand) {
    this.city = city;
    this.nodes = [...city.graph.nodes.values()].filter((n) => n.signal);
    this.ctl = new Map(
      this.nodes.map((n) => [n.id, { axis: rand() < 0.5 ? 'EW' : 'NS', stage: 'green', since: -rand() * CYCLE.maxGreen }]),
    );
    this.heads = [];
    this.t = 0;
    this.#buildHeads();
  }

  phase(nodeId) {
    const c = this.ctl.get(nodeId);
    if (!c) return { axis: 'EW', state: 'green', elapsed: 0 };
    return { axis: c.axis, state: c.stage === 'allRed' ? 'red' : c.stage, elapsed: this.t - c.since };
  }

  /** Light state seen by traffic travelling in direction (dx, dy) into node. */
  stateFor(nodeId, dx, dy) {
    if (!this.ctl.has(nodeId)) return 'green';
    const { axis, state } = this.phase(nodeId);
    const myAxis = Math.abs(dx) > Math.abs(dy) ? 'EW' : 'NS';
    return myAxis === axis ? state : 'red';
  }

  /** Can a pedestrian start crossing while walking along `axis` (parallel to that traffic)? */
  canWalk(nodeId, axis) {
    if (!this.ctl.has(nodeId)) return true;
    const ph = this.phase(nodeId);
    return ph.axis === axis && ph.state === 'green' && ph.elapsed < CYCLE.minGreen - 1;
  }

  /** Which axis the car is approaching `node` on, if it is close and heading for it. */
  #demand(node, car) {
    if (!car) return null;
    const c = Math.cos(car.yaw);
    const s = Math.sin(car.yaw);
    const dx = node.x - car.x;
    const dy = node.y - car.y;
    const ahead = dx * c + dy * s;
    if (ahead < 4 || ahead > DETECT_RANGE) return null;
    if (Math.abs(dx * -s + dy * c) > CITY.ROAD_HALF + 2) return null; // not on the street that leads in
    if (Math.abs(c) > 0.85) return 'EW';
    if (Math.abs(s) > 0.85) return 'NS';
    return null;
  }

  #step(node, car) {
    const c = this.ctl.get(node.id);
    const el = this.t - c.since;
    const want = this.#demand(node, car);
    if (c.stage === 'green') {
      const other = want && want !== c.axis;
      const hold = want === c.axis;
      if ((other && el >= CYCLE.minGreen) || (!hold && el >= CYCLE.maxGreen) || el >= CYCLE.extendGreen) {
        c.stage = 'yellow';
        c.since = this.t;
      }
    } else if (c.stage === 'yellow') {
      if (el >= CYCLE.yellow) {
        c.stage = 'allRed';
        c.since = this.t;
      }
    } else if (el >= CYCLE.allRed) {
      c.stage = 'green';
      c.axis = c.axis === 'EW' ? 'NS' : 'EW';
      c.since = this.t;
    }
  }

  #buildHeads() {
    const { ROAD_HALF } = CITY;
    const poleGeo = new THREE.CylinderGeometry(0.1, 0.12, 6.2, 6);
    poleGeo.translate(0, 3.1, 0);
    const armGeo = new THREE.BoxGeometry(0.1, 0.1, 3.4);
    armGeo.translate(0, 6.05, -1.7);
    const boxGeo = new THREE.BoxGeometry(0.34, 1.05, 0.34);
    boxGeo.translate(0, 5.5, -3.3);
    const housing = mergeGeometries([poleGeo, armGeo, boxGeo]);
    const metal = new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.6, metalness: 0.5 });
    const lampGeo = new THREE.SphereGeometry(0.11, 10, 8);
    const approaches = [];
    for (const n of this.nodes) {
      for (const e of this.city.graph.adj.get(n.id)) {
        const from = this.city.graph.nodes.get(e.to);
        const dx = Math.sign(n.x - from.x);
        const dy = Math.sign(n.y - from.y);
        approaches.push({ node: n, dx, dy });
      }
    }
    this.poles = new THREE.InstancedMesh(housing, metal, approaches.length);
    this.lamps = new THREE.InstancedMesh(lampGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), approaches.length * 3);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    approaches.forEach((a, k) => {
      // pole on the far-right corner for traffic travelling (dx,dy); arm reaches over the lane
      const rx = -a.dy;
      const ry = a.dx;
      const px = a.node.x + a.dx * (ROAD_HALF + 1.2) + rx * (ROAD_HALF + 1.0);
      const py = a.node.y + a.dy * (ROAD_HALF + 1.2) + ry * (ROAD_HALF + 1.0);
      // local -z of the housing must point to the left of travel (over the road): yaw so that -z -> (-rx,-ry)
      const yaw = Math.atan2(-a.dy, a.dx);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      m.compose(new THREE.Vector3(px, CITY.CURB, py), q, one);
      this.poles.setMatrixAt(k, m);
      // the head hangs 3.3 m over the road towards the left, facing oncoming (-dx,-dy) traffic
      const hx = px - rx * 3.3;
      const hy = py - ry * 3.3;
      a.head = { x: hx, y: hy, z: 5.5 + CITY.CURB, faceX: -a.dx, faceY: -a.dy };
      for (let l = 0; l < 3; l++) {
        const lamp = new THREE.Vector3(hx - a.dx * 0.18, 5.5 + CITY.CURB + 0.32 - l * 0.32, hy - a.dy * 0.18);
        m.compose(lamp, q, one);
        this.lamps.setMatrixAt(k * 3 + l, m);
        this.lamps.setColorAt(k * 3 + l, new THREE.Color(0x111111));
      }
      a.last = null;
    });
    this.poles.castShadow = true;
    this.approaches = approaches;
    this.group = new THREE.Group();
    this.group.add(this.poles, this.lamps);
  }

  /** Advance every controller to time t; `car` (the ego) is what the in-road sensors see. */
  update(t, car) {
    this.t = t;
    for (const n of this.nodes) this.#step(n, car);
    const colors = { red: [0xff2a1a, 0x2a0a08, 0x0a1a0c], yellow: [0x2a0a08, 0xffb21a, 0x0a1a0c], green: [0x2a0a08, 0x2a1d08, 0x24ff6a] };
    const dark = [0x2a0a08, 0x2a1d08, 0x0a1a0c];
    const c = new THREE.Color();
    let dirty = false;
    for (let k = 0; k < this.approaches.length; k++) {
      const a = this.approaches[k];
      const st = this.stateFor(a.node.id, a.dx, a.dy, t);
      if (st === a.last) continue;
      a.last = st;
      a.state = st;
      const set = colors[st] ?? dark;
      for (let l = 0; l < 3; l++) this.lamps.setColorAt(k * 3 + l, c.setHex(set[l]));
      dirty = true;
    }
    if (dirty) this.lamps.instanceColor.needsUpdate = true;
  }
}

// ======================================================================== NPC traffic
export class Traffic {
  constructor({ scene, city, signals, rand, count = 26 }) {
    Object.assign(this, { scene, city, signals, rand });
    this.vehicles = [];
    this.group = new THREE.Group();
    scene.add(this.group);
    this.setCount(count);
  }

  setCount(n) {
    while (this.vehicles.length > n) {
      const v = this.vehicles.pop();
      this.group.remove(v.mesh);
    }
    let guard = 0;
    while (this.vehicles.length < n && guard++ < 500) this.#spawn();
  }

  /** Respawn every vehicle within `radius` m of `pos` (e.g. the ego's start position). */
  clearAround(pos, radius = 30) {
    for (const v of this.vehicles) if (Math.hypot(v.x - pos.x, v.y - pos.y) < radius) this.#spawn(v);
  }

  #spawn(existing) {
    const g = this.city.graph;
    const ids = [...g.nodes.keys()];
    for (let tries = 0; tries < 40; tries++) {
      const a = ids[Math.floor(this.rand() * ids.length)];
      const edges = g.adj.get(a);
      const e = edges[Math.floor(this.rand() * edges.length)];
      const na = g.nodes.get(a);
      const nb = g.nodes.get(e.to);
      const t = 0.25 + this.rand() * 0.5;
      const yaw = Math.atan2(nb.y - na.y, nb.x - na.x);
      const x = na.x + (nb.x - na.x) * t - Math.sin(yaw) * 1.75;
      const y = na.y + (nb.y - na.y) * t + Math.cos(yaw) * 1.75;
      // 14 m from other NPCs; 40 m from the ego so a fresh NPC never appears right behind it at speed
      const clear = this.vehicles.every((v) => v === existing || Math.hypot(v.x - x, v.y - y) > 14) &&
        (this.extraObstacles?.() ?? []).every((o) => Math.hypot(o.x - x, o.y - y) > 40);
      if (!clear) continue;
      const kindRoll = this.rand();
      const kind = kindRoll < 0.06 ? 'bus' : kindRoll < 0.16 ? 'van' : kindRoll < 0.38 ? 'suv' : 'car';
      const v = existing ?? { mesh: createVehicle(kind), kind, id: `npc${this.vehicles.length}-${Math.floor(this.rand() * 1e6)}` };
      if (!existing) this.group.add(v.mesh);
      Object.assign(v, { x, y, yaw, v: 6 + this.rand() * 4, steer: 0, accel: 0, stuck: 0, length: DIMS[v.kind].length, width: DIMS[v.kind].width });
      v.planner = new Planner({ maxAccel: 1.6 + this.rand() * 0.6, timeHeadway: 1.2 + this.rand() * 0.6, egoHalfLength: v.length / 2 });
      v.planner.setCruiseSpeed(10 + this.rand() * 5);
      v.cls = v.kind === 'bus' ? 'bus' : v.kind === 'van' ? 'truck' : 'car';
      this.#newRoute(v, [a, e.to]);
      if (!existing) this.vehicles.push(v);
      return v;
    }
    return null;
  }

  #newRoute(v, firstEdge) {
    const g = this.city.graph;
    const ids = [...g.nodes.keys()];
    for (let k = 0; k < 10; k++) {
      const goal = g.nodes.get(ids[Math.floor(this.rand() * ids.length)]);
      const route = firstEdge && k === 0 ? (() => {
        const rest = g.shortestPath(firstEdge[1], goal.id, { avoid: [`${firstEdge[1]}>${firstEdge[0]}`] });
        return rest ? [firstEdge[0], ...rest] : null;
      })() : g.routeFromPose(v, goal);
      if (route && route.length >= 3) {
        v.path = g.buildLanePath(route);
        v.planner.setPath(v.path);
        return;
      }
    }
  }

  /**
   * Plan every NPC with ground-truth perception (other NPCs, the ego, pedestrians
   * and the actual light states). Uses the very same Planner as the ego vehicle.
   */
  plan(t, others) {
    const all = [...this.vehicles, ...others];
    for (const v of this.vehicles) {
      const near = [];
      for (const o of all) {
        if (o === v) continue;
        const dx = o.x - v.x;
        const dy = o.y - v.y;
        if (dx * dx + dy * dy > 70 * 70) continue;
        const e = toEgo(v, o.x, o.y);
        if (e.x < -2) continue;
        near.push({ id: o.id, cls: o.cls ?? 'car', x: o.x, y: o.y, vx: (o.v ?? 0) * Math.cos(o.yaw ?? 0) + (o.vx ?? 0), vy: (o.v ?? 0) * Math.sin(o.yaw ?? 0) + (o.vy ?? 0), length: o.length ?? 0.6 });
      }
      const lights = [];
      const ev = v.path.events.find((e) => e.signal && e.s > v.planner.path.project(v.x, v.y, v.planner.hint).s - 2);
      if (ev) {
        const node = this.city.graph.nodes.get(ev.nodeId);
        const p = v.path.pointAt(ev.s);
        lights.push({ x: node.x, y: node.y, range: Math.hypot(p.x - v.x, p.y - v.y), state: this.signals.stateFor(ev.nodeId, ev.approach.x, ev.approach.y, t) });
      }
      const out = v.planner.step({ pose: v, speed: v.v, objects: near, lights });
      v.steer = out.steer;
      v.accel = out.accel;
      v.mode = out.mode;
      if (out.mode === 'ARRIVED' || out.remaining < 4) this.#newRoute(v);
      // unstick: a vehicle that has not moved for a long time (not at a red light) is respawned
      v.stuck = v.v < 0.2 && out.mode !== 'STOP_SIGNAL' ? v.stuck + 0.05 : 0;
    }
  }

  step(dt, egoPos) {
    for (const v of this.vehicles) {
      bicycleStep(v, v.steer, v.accel, dt, v.length * 0.6);
      if (v.stuck > 25 && (!egoPos || Math.hypot(v.x - egoPos.x, v.y - egoPos.y) > 90)) this.#spawn(v);
    }
  }

  sync() {
    for (const v of this.vehicles) {
      v.mesh.position.set(v.x, 0, v.y);
      v.mesh.rotation.y = -v.yaw;
      v.mesh.userData.tail.emissiveIntensity = v.accel < -0.6 ? 2.2 : 0.25;
    }
  }
}

// ======================================================================== pedestrians
export class Pedestrians {
  constructor({ scene, city, signals, rand, count = 46 }) {
    Object.assign(this, { scene, city, signals, rand });
    this.list = [];
    this.max = 120;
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
    for (let k = 0; k < count; k++) this.spawnWalker();
  }

  #corner(bi, bj, c) {
    const off = CITY.ROAD_HALF + 2.5;
    const x0 = CITY.coord(bi) + off;
    const x1 = CITY.coord(bi + 1) - off;
    const y0 = CITY.coord(bj) + off;
    const y1 = CITY.coord(bj + 1) - off;
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]][((c % 4) + 4) % 4];
  }

  #add(p) {
    const k = this.list.length;
    if (k >= this.max) return null;
    p.id = `ped${Math.floor(this.rand() * 1e9)}`;
    p.cls = 'person';
    p.phase = this.rand() * 6;
    p.vx = 0;
    p.vy = 0;
    p.length = 0.6;
    p.width = 0.6;
    const c = new THREE.Color().setHSL(this.rand(), 0.55, 0.35 + this.rand() * 0.25);
    this.torso.setColorAt(k, c);
    this.head.setColorAt(k, new THREE.Color().setHSL(0.07, 0.45, 0.3 + this.rand() * 0.4));
    this.torso.instanceColor.needsUpdate = true;
    this.head.instanceColor.needsUpdate = true;
    this.list.push(p);
    return p;
  }

  spawnWalker() {
    const N = CITY.N;
    const bi = Math.floor(this.rand() * (N - 1));
    const bj = Math.floor(this.rand() * (N - 1));
    const c = Math.floor(this.rand() * 4);
    const [x, y] = this.#corner(bi, bj, c);
    const [tx, ty] = this.#corner(bi, bj, c + 1);
    const t = this.rand();
    return this.#add({ kind: 'walker', bi, bj, c: c + 1, x: x + (tx - x) * t, y: y + (ty - y) * t, speed: 1.1 + this.rand() * 0.5, wait: 0 });
  }

  /** A pedestrian who steps into the road in front of the ego vehicle. */
  spawnJaywalker(ego, path, sAhead = 32) {
    if (!path) return null;
    const proj = path.project(ego.x, ego.y);
    const s = Math.min(path.length - 5, proj.s + sAhead);
    const p = path.pointAt(s);
    const h = path.headingAt(s);
    const rx = -Math.sin(h);
    const ry = Math.cos(h);
    // start on the right kerb, walk to the far side
    const start = { x: p.x + rx * 5.5, y: p.y + ry * 5.5 };
    const end = { x: p.x - rx * 9, y: p.y - ry * 9 };
    return this.#add({ kind: 'jaywalker', x: start.x, y: start.y, tx: end.x, ty: end.y, speed: 1.7, delay: 0.3 });
  }

  update(dt, t) {
    const N = CITY.N;
    for (let k = this.list.length - 1; k >= 0; k--) {
      const p = this.list[k];
      let tx;
      let ty;
      if (p.kind === 'jaywalker') {
        if (p.delay > 0) {
          p.delay -= dt;
          p.vx = p.vy = 0;
          continue;
        }
        tx = p.tx;
        ty = p.ty;
        if (Math.hypot(tx - p.x, ty - p.y) < 0.3) {
          this.list.splice(k, 1);
          this.#compact();
          continue;
        }
      } else {
        [tx, ty] = p.crossing ?? this.#corner(p.bi, p.bj, p.c);
        if (Math.hypot(tx - p.x, ty - p.y) < 0.25) {
          if (p.crossing) {
            p.crossing = null;
          } else {
            // at a corner: turn, or cross the street straight ahead (only on a walk signal)
            const [px, py] = this.#corner(p.bi, p.bj, p.c - 1);
            const dirx = Math.sign(tx - px);
            const diry = Math.sign(ty - py);
            const nbi = p.bi + dirx;
            const nbj = p.bj + diry;
            const canCross = nbi >= 0 && nbj >= 0 && nbi < N - 1 && nbj < N - 1;
            if (canCross && (p.wantCross ?? (p.wantCross = this.rand() < 0.55))) {
              const nodeI = p.bi + ([0, 1, 1, 0][((p.c % 4) + 4) % 4]);
              const nodeJ = p.bj + ([0, 0, 1, 1][((p.c % 4) + 4) % 4]);
              const axis = dirx !== 0 ? 'EW' : 'NS';
              if (!this.signals.canWalk(`${nodeI},${nodeJ}`, axis, t)) {
                p.vx = p.vy = 0;
                continue; // wait at the kerb
              }
              p.bi = nbi;
              p.bj = nbj;
              // corner of the new block that we are walking towards, then continue along its edge
              const entry = [tx + dirx * (2 * (CITY.ROAD_HALF + 2.5)), ty + diry * (2 * (CITY.ROAD_HALF + 2.5))];
              p.crossing = entry;
              for (let c = 0; c < 4; c++) {
                const [cx, cy] = this.#corner(nbi, nbj, c);
                if (Math.hypot(cx - entry[0], cy - entry[1]) < 0.5) {
                  // next target: the corner after `entry` along the walking direction
                  for (const nc of [c + 1, c - 1]) {
                    const [qx, qy] = this.#corner(nbi, nbj, nc);
                    if (Math.sign(qx - cx) === dirx && Math.sign(qy - cy) === diry) p.c = nc;
                  }
                }
              }
            } else p.c = p.c + 1;
            p.wantCross = undefined;
          }
          continue;
        }
      }
      const d = Math.hypot(tx - p.x, ty - p.y);
      p.vx = ((tx - p.x) / d) * p.speed;
      p.vy = ((ty - p.y) / d) * p.speed;
      const stepLen = Math.min(d, p.speed * dt);
      p.x += ((tx - p.x) / d) * stepLen;
      p.y += ((ty - p.y) / d) * stepLen;
      p.heading = Math.atan2(p.vy, p.vx);
      p.phase += dt * p.speed * 4.2;
    }
  }

  #compact() {
    // instance colours follow list order; re-randomise is fine visually
    this.torso.instanceColor.needsUpdate = true;
  }

  sync() {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const qLeg = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    this.list.forEach((p, k) => {
      const moving = Math.hypot(p.vx, p.vy) > 0.1;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -(p.heading ?? 0));
      const bob = moving ? Math.abs(Math.sin(p.phase)) * 0.04 : 0;
      const base = onRoad(p.x, p.y) ? 0 : CITY.CURB;
      m.compose(new THREE.Vector3(p.x, base + bob, p.y), q, one);
      this.torso.setMatrixAt(k, m);
      this.head.setMatrixAt(k, m);
      for (let l = 0; l < 2; l++) {
        const swing = moving ? Math.sin(p.phase + l * Math.PI) * 0.5 : 0;
        qLeg.setFromEuler(new THREE.Euler(0, -(p.heading ?? 0), swing, 'YXZ'));
        const side = l ? 0.1 : -0.1;
        const h = p.heading ?? 0;
        m.compose(new THREE.Vector3(p.x - Math.sin(h) * side, base + 0.84 + bob, p.y + Math.cos(h) * side), qLeg, one);
        this.legs.setMatrixAt(k * 2 + l, m);
      }
    });
    this.torso.count = this.head.count = this.list.length;
    this.legs.count = this.list.length * 2;
    for (const im of [this.torso, this.head, this.legs]) im.instanceMatrix.needsUpdate = true;
  }
}

/** true if (x, y) lies on the carriageway rather than a sidewalk */
export function onRoad(x, y) {
  const near = (v) => {
    const k = Math.round((v - CITY.ORIGIN) / CITY.SPACING);
    return k >= 0 && k < CITY.N && Math.abs(v - CITY.coord(k)) < CITY.ROAD_HALF;
  };
  const inside = (v) => v > CITY.ORIGIN - CITY.ROAD_HALF && v < CITY.coord(CITY.N - 1) + CITY.ROAD_HALF;
  return (near(x) && inside(y)) || (near(y) && inside(x));
}
