import * as THREE from 'three';
import { decodePts } from './decode.js';
import { offsetPolyline } from './graph.js';
import { materials, AREA_COLORS, WALLS } from './materials.js';

/**
 * Builds the three.js meshes for one compiled 512 m tile of a real city.
 *
 * World coordinates are (x east, y south, z up) in metres; the scene uses
 * (x, z, y). Everything of one material in a tile is merged into a single
 * geometry (or one InstancedMesh for repeated objects) so a tile costs a few
 * dozen draw calls even with thousands of buildings and lamps.
 *
 * Besides meshes the builder returns query data the simulator needs:
 *  - roadSegs: drivable surface segments with elevation (for groundAt and
 *    staying on the right deck of a flyover),
 *  - footprints: building outlines (line-of-sight occlusion for perception),
 *  - heads: traffic-signal heads (position, facing, graph node) whose colours
 *    the signal controllers drive.
 */
const RANK = [0, 1, 2, 3, 4, 5, 6, 7, 8, 0.5, 1.5, 2.5, 3.5, 4.5, 6];
const AREA_ORDER = { water: 7, park: 3, forest: 4, scrub: 2, sand: 1, pitch: 5, golf: 3, cemetery: 2, farmland: 1 };
const DECK_T = 1.2; // bridge deck thickness
const PARAPET = 0.95;

/** merged geometry accumulator with automatic face orientation */
class Geo {
  constructor(colors = false) {
    this.pos = [];
    this.uv = [];
    this.col = colors ? [] : null;
    this.idx = [];
  }
  get count() {
    return this.pos.length / 3;
  }
  /** add a vertex at world (x, y, z): scene (x, z, y) */
  v(x, y, z, u = 0, w = 0, c) {
    this.pos.push(x, z, y);
    this.uv.push(u, w);
    if (this.col) this.col.push(c ? c.r : 1, c ? c.g : 1, c ? c.b : 1);
    return this.count - 1;
  }
  /** triangle whose front face points along hint (scene axes) */
  tri(a, b, c, hx, hy, hz) {
    const P = this.pos;
    const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
    const ux = P[b * 3] - ax, uy = P[b * 3 + 1] - ay, uz = P[b * 3 + 2] - az;
    const vx = P[c * 3] - ax, vy = P[c * 3 + 1] - ay, vz = P[c * 3 + 2] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * hx + ny * hy + nz * hz < 0) this.idx.push(a, c, b);
    else this.idx.push(a, b, c);
  }
  quad(a, b, c, d, hx, hy, hz) {
    this.tri(a, b, c, hx, hy, hz);
    this.tri(a, c, d, hx, hy, hz);
  }
  /** axis-aligned-in-plan box rotated by heading ang (world), from z0 to z1 */
  box(cx, cy, z0, z1, len, wid, ang, c, uvScale = 0.25) {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const hl = len / 2, hw = wid / 2;
    const corners = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([a, b]) => [cx + a * ca - b * sa, cy + a * sa + b * ca]);
    for (let k = 0; k < 4; k++) {
      const [x1, y1] = corners[k];
      const [x2, y2] = corners[(k + 1) % 4];
      const L = Math.hypot(x2 - x1, y2 - y1);
      const a = this.v(x1, y1, z0, 0, 0, c);
      const b = this.v(x2, y2, z0, L * uvScale, 0, c);
      const cc = this.v(x2, y2, z1, L * uvScale, (z1 - z0) * uvScale, c);
      const d = this.v(x1, y1, z1, 0, (z1 - z0) * uvScale, c);
      const mx = (x1 + x2) / 2 - cx, my = (y1 + y2) / 2 - cy;
      this.quad(a, b, cc, d, mx, 0, my);
    }
    const top = corners.map(([x, y]) => this.v(x, y, z1, x * uvScale, y * uvScale, c));
    this.quad(top[0], top[1], top[2], top[3], 0, 1, 0);
    const bot = corners.map(([x, y]) => this.v(x, y, z0, x * uvScale, y * uvScale, c));
    this.quad(bot[0], bot[1], bot[2], bot[3], 0, -1, 0);
  }
  build() {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.col) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

function hash(n) {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const cumLen = (pts) => {
  const s = [0];
  for (let k = 1; k < pts.length; k++) s.push(s[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y));
  return s;
};
/** points every `step` metres along a polyline (with heading and z) */
function* along(pts, step, start = step / 2) {
  let acc = 0;
  let next = start;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1];
    const b = pts[k];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1e-6) continue;
    while (next <= acc + L) {
      const t = (next - acc) / L;
      yield { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, ux: (b.x - a.x) / L, uy: (b.y - a.y) / L, s: next };
      next += step;
    }
    acc += L;
  }
}

/** strip of constant width between two offsets of a centre line */
function ribbon(geo, pts, offL, offR, zOff, { uvAcross = 1, uvAlong = 0.125, c, s0, face = 1 } = {}) {
  const L = offsetPolyline(pts, offL);
  const R = offsetPolyline(pts, offR);
  const s = s0 ?? cumLen(pts);
  let prevL = -1;
  let prevR = -1;
  for (let k = 0; k < pts.length; k++) {
    const l = geo.v(L[k].x, L[k].y, (pts[k].z ?? 0) + zOff, 0, s[k] * uvAlong, c);
    const r = geo.v(R[k].x, R[k].y, (pts[k].z ?? 0) + zOff, uvAcross, s[k] * uvAlong, c);
    if (prevL >= 0) geo.quad(prevL, prevR, r, l, 0, face, 0);
    prevL = l;
    prevR = r;
  }
}
/** vertical wall along an offset of a centre line, from z(pt)+za to z(pt)+zb (zb may be absolute when abs) */
function wall(geo, pts, off, za, zb, outward, { absB = false, c } = {}) {
  const P = offsetPolyline(pts, off);
  const s = cumLen(pts);
  let pa = -1;
  let pb = -1;
  for (let k = 0; k < P.length; k++) {
    const z = pts[k].z ?? 0;
    const a = geo.v(P[k].x, P[k].y, z + za, s[k] * 0.25, 0, c);
    const b = geo.v(P[k].x, P[k].y, absB ? zb : z + zb, s[k] * 0.25, Math.abs((absB ? zb : z + zb) - (z + za)) * 0.25, c);
    if (pa >= 0) {
      const ux = pts[k].x - pts[k - 1].x;
      const uy = pts[k].y - pts[k - 1].y;
      // left normal (uy, -ux) × outward sign (+1 left side, -1 right side)
      geo.quad(pa, a, b, pb, uy * outward, 0, -ux * outward);
    }
    pa = a;
    pb = b;
  }
}
/** dashed (or solid when dash=0) line markings at a lateral offset */
function markLine(geo, pts, off, width, zOff, dash, gap) {
  const P = offsetPolyline(pts, off);
  if (!dash) return ribbon(geo, P, width / 2, -width / 2, zOff, { uvAlong: 0 });
  const s = cumLen(P);
  const total = s[s.length - 1];
  let k = 0;
  for (let d0 = gap / 2; d0 < total; d0 += dash + gap) {
    const d1 = Math.min(total, d0 + dash);
    const seg = [];
    while (k < P.length - 1 && s[k + 1] < d0) k++;
    for (let q = k; q < P.length - 1 && s[q] < d1; q++) {
      const a = P[q];
      const b = P[q + 1];
      const L = s[q + 1] - s[q] || 1;
      const t0 = Math.max(0, (d0 - s[q]) / L);
      const t1 = Math.min(1, (d1 - s[q]) / L);
      if (!seg.length) seg.push({ x: a.x + (b.x - a.x) * t0, y: a.y + (b.y - a.y) * t0, z: a.z + (b.z - a.z) * t0 });
      seg.push({ x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1, z: a.z + (b.z - a.z) * t1 });
    }
    if (seg.length >= 2) ribbon(geo, seg, width / 2, -width / 2, zOff, { uvAlong: 0 });
  }
}
function flatQuad(geo, cx, cy, z, len, wid, ux, uy) {
  // rectangle centred at (cx, cy): len along (ux, uy), wid across
  const nx = uy, ny = -ux;
  const p = [
    [cx - ux * len / 2 - nx * wid / 2, cy - uy * len / 2 - ny * wid / 2],
    [cx + ux * len / 2 - nx * wid / 2, cy + uy * len / 2 - ny * wid / 2],
    [cx + ux * len / 2 + nx * wid / 2, cy + uy * len / 2 + ny * wid / 2],
    [cx - ux * len / 2 + nx * wid / 2, cy - uy * len / 2 + ny * wid / 2],
  ].map(([x, y]) => geo.v(x, y, z));
  geo.quad(p[0], p[1], p[2], p[3], 0, 1, 0);
}

/** InstancedMesh from a list of {x, y, z, rot, sx, sy, sz, color} */
function instanced(geom, mat, list, { colors = false, shadow = false } = {}) {
  if (!list.length) return null;
  const m = new THREE.InstancedMesh(geom, mat, list.length);
  const M = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  list.forEach((it, k) => {
    e.set(it.rx ?? 0, it.rot ?? 0, 0);
    q.setFromEuler(e);
    p.set(it.x, it.z, it.y);
    s.set(it.sx ?? 1, it.sy ?? 1, it.sz ?? 1);
    M.compose(p, q, s);
    m.setMatrixAt(k, M);
    if (colors && it.color) m.setColorAt(k, it.color);
  });
  m.instanceMatrix.needsUpdate = true;
  if (m.instanceColor) m.instanceColor.needsUpdate = true;
  m.castShadow = shadow;
  m.computeBoundingSphere();
  return m;
}
/** scene rotation about the up axis for a world heading (ux, uy) of an object whose local +x is "forward" */
const yaw = (ux, uy) => -Math.atan2(uy, ux);

// shared primitive geometries
let PRIM = null;
function prims() {
  if (PRIM) return PRIM;
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  unitBox.translate(0, 0.5, 0);
  const pier = new THREE.CylinderGeometry(0.5, 0.55, 1, 10);
  pier.translate(0, 0.5, 0);
  const pole = new THREE.CylinderGeometry(0.07, 0.1, 1, 6);
  pole.translate(0, 0.5, 0);
  const arm = new THREE.BoxGeometry(1, 0.08, 0.08);
  arm.translate(0.5, 0, 0);
  const head = new THREE.BoxGeometry(0.7, 0.12, 0.3);
  const trunk = new THREE.CylinderGeometry(0.14, 0.22, 1, 5);
  trunk.translate(0, 0.5, 0);
  const crown = new THREE.IcosahedronGeometry(1, 1);
  const pool = new THREE.PlaneGeometry(1, 1);
  pool.rotateX(-Math.PI / 2);
  const tank = new THREE.CylinderGeometry(0.6, 0.6, 1.3, 10);
  tank.translate(0, 0.65, 0);
  const dome = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  const housing = new THREE.BoxGeometry(0.34, 1.0, 0.3);
  const lamp = new THREE.SphereGeometry(0.11, 8, 6);
  PRIM = { unitBox, pier, pole, arm, head, trunk, crown, pool, tank, dome, housing, lamp };
  return PRIM;
}

const CROWNS = [0x3f6b2a, 0x4d7a31, 0x5a8236, 0x3a5f2b, 0x6b8a3a, 0x48703a].map((c) => new THREE.Color(c));
const SIG = { red: new THREE.Color(0xff2a1f), amber: new THREE.Color(0xffb000), green: new THREE.Color(0x20e070), off: new THREE.Color(0x1a1a1a) };

/**
 * @param tile  decoded tile JSON
 * @param world world.json
 * @param opts  { names, detail: 'high'|'low' }
 */
export function buildTile(tile, world, { names = [], detail = 'high', mats = null, junctions = [] } = {}) {
  const T = world.tileSize;
  const { i, j } = tile;
  const ox = i * T;
  const oy = j * T;
  const M = mats ?? materials();
  const P = prims();
  const group = new THREE.Group();
  group.name = `tile_${i}_${j}`;
  const rnd = mulberry((i * 73856093) ^ (j * 19349663));
  const add = (obj, { shadow = false, receive = false } = {}) => {
    if (!obj) return;
    if (obj.isBufferGeometry) throw new Error('geometry passed to add');
    obj.castShadow = shadow;
    obj.receiveShadow = receive;
    obj.matrixAutoUpdate = false;
    obj.updateMatrix();
    group.add(obj);
  };
  const mesh = (geo, mat, o) => {
    const g = geo.build();
    if (g) add(new THREE.Mesh(g, mat), o);
  };
  const decode = (p, withZ) => decodePts(p, i, j, T, withZ);
  const classes = world.classes;

  const roadMajor = new Geo();
  const roadMinor = new Geo();
  const marks = new Geo();
  const marksY = new Geo();
  const concrete = new Geo();
  const kerb = new Geo();
  const roadSegs = [];
  const tunnelSegs = [];
  const piers = [];
  const roadsDecoded = [];

  // ---------------------------------------------------------------- roads
  for (const r of tile.roads) {
    const pts = decode(r.p, true);
    if (pts.length < 2) continue;
    const cls = classes[r.c] ?? 'road';
    const rank = RANK[r.c] ?? 6;
    const w = Math.max(3, r.w);
    const hw = w / 2;
    const bias = 0.05 + (8 - rank) * 0.006;
    const minor = rank >= 6;
    roadsDecoded.push({ pts, r, w });
    ribbon(minor ? roadMinor : roadMajor, pts, hw, -hw, bias, { uvAcross: w / 7, uvAlong: 1 / 7 });
    for (let k = 1; k < pts.length; k++) roadSegs.push({ ax: pts[k - 1].x, ay: pts[k - 1].y, az: pts[k - 1].z, bx: pts[k].x, by: pts[k].y, bz: pts[k].z, hw, c: r.c, b: r.b, o: r.o });

    const zMax = Math.max(...pts.map((p) => p.z));
    const zMin = Math.min(...pts.map((p) => p.z));
    // elevated: deck sides, underside, parapets, piers
    if (r.b === 1 || zMax > 0.8) {
      const sides = pts.map((p) => ({ ...p }));
      wall(concrete, sides, hw + 0.25, bias, -DECK_T, 1);
      wall(concrete, sides, -hw - 0.25, bias, -DECK_T, -1);
      // underside
      const L = offsetPolyline(sides, hw + 0.25);
      const R = offsetPolyline(sides, -hw - 0.25);
      let pl = -1;
      let pr = -1;
      for (let k = 0; k < sides.length; k++) {
        if (sides[k].z < 0.4) {
          pl = -1;
          continue;
        }
        const l = concrete.v(L[k].x, L[k].y, sides[k].z - DECK_T, 0, 0);
        const rr = concrete.v(R[k].x, R[k].y, sides[k].z - DECK_T, 1, 0);
        if (pl >= 0) concrete.quad(pl, pr, rr, l, 0, -1, 0);
        pl = l;
        pr = rr;
      }
      // parapets (inner and outer faces + top)
      for (const side of [1, -1]) {
        wall(kerb, sides, side * (hw + 0.05), bias, bias + PARAPET, -side);
        wall(kerb, sides, side * (hw + 0.3), bias, bias + PARAPET, side);
        ribbon(kerb, sides, side * (hw + 0.3), side * (hw + 0.05), bias + PARAPET, { uvAlong: 0.25 });
      }
      for (const q of along(pts, 28, 14)) if (q.z > 3.2) piers.push({ x: q.x, y: q.y, z: 0, sx: 1.4, sy: q.z - DECK_T, sz: Math.min(w * 0.45, 6), rot: yaw(q.ux, q.uy) });
    }
    // underpass / tunnel: retaining walls and a ceiling for covered parts
    if (r.b === 2 || zMin < -0.8) {
      wall(concrete, pts, hw + 0.4, 0, 0.6, -1, { absB: true });
      wall(concrete, pts, -hw - 0.4, 0, 0.6, 1, { absB: true });
      ribbon(concrete, pts.map((p) => ({ ...p, z: 0.6 })), hw + 0.6, hw + 0.4, 0, { uvAlong: 0.25 });
      ribbon(concrete, pts.map((p) => ({ ...p, z: 0.6 })), -hw - 0.4, -hw - 0.6, 0, { uvAlong: 0.25 });
      if (r.b === 2) {
        const ceil = pts.map((p) => ({ ...p, z: -0.25 }));
        const L = offsetPolyline(ceil, hw + 0.4);
        const R = offsetPolyline(ceil, -hw - 0.4);
        let pl = -1;
        let pr = -1;
        for (let k = 0; k < ceil.length; k++) {
          const l = concrete.v(L[k].x, L[k].y, -0.25);
          const rr = concrete.v(R[k].x, R[k].y, -0.25);
          if (pl >= 0) concrete.quad(pl, pr, rr, l, 0, -1, 0);
          pl = l;
          pr = rr;
        }
      }
      for (let k = 1; k < pts.length; k++) if (pts[k].z < -1 || pts[k - 1].z < -1) tunnelSegs.push({ ax: pts[k - 1].x, ay: pts[k - 1].y, bx: pts[k].x, by: pts[k].y, hw: hw + 1 });
    }
    // lane markings (skip narrow lanes and service roads)
    if (detail === 'high' && !minor && w >= 6) {
      const zM = bias + 0.012;
      const lanesF = r.l?.[0] ?? 1;
      const lanesB = r.l?.[1] ?? 0;
      const total = r.o === 1 ? lanesF : lanesF + lanesB;
      markLine(marks, pts, hw - 0.35, 0.15, zM, 0, 0);
      markLine(marks, pts, -hw + 0.35, 0.15, zM, 0, 0);
      if (total >= 2) {
        const lw = (w - 0.7) / total;
        for (let q = 1; q < total; q++) {
          const off = hw - 0.35 - lw * q;
          const isCentre = r.o !== 1 && q === (world.drivingSide === 'left' ? lanesF : lanesB);
          if (isCentre) {
            if (w >= 12) {
              markLine(marksY, pts, off + 0.12, 0.12, zM, 0, 0);
              markLine(marksY, pts, off - 0.12, 0.12, zM, 0, 0);
            } else markLine(marks, pts, off, 0.15, zM, 3, 6);
          } else markLine(marks, pts, off, 0.12, zM, 3, 6);
        }
      }
    }
  }
  // junction plates (see OsmWorld.junctionsIn): a fan just under the ribbons' height
  for (const jn of junctions) {
    const minor = jn.rank >= 6;
    const geo = minor ? roadMinor : roadMajor;
    const z = jn.z + 0.05 + (8 - Math.min(8, jn.rank)) * 0.006 - 0.004;
    const segs = jn.r > 8 ? 24 : 16;
    const c = geo.v(jn.x, jn.y, z, 0.5, 0.5);
    let prev = -1;
    let first = -1;
    for (let q = 0; q <= segs; q++) {
      const a = (q / segs) * Math.PI * 2;
      const idx = q === segs ? first : geo.v(jn.x + Math.cos(a) * jn.r, jn.y + Math.sin(a) * jn.r, z, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
      if (q === 0) first = idx;
      if (prev >= 0) geo.tri(c, prev, idx, 0, 1, 0); // scene axes: y is up
      prev = idx;
    }
  }
  mesh(roadMajor, M.road, { receive: true });
  mesh(roadMinor, M.roadMinor, { receive: true });

  // zebra crossings
  for (const c of tile.crossings) {
    const x = ox + c.x / 10, y = oy + c.y / 10, z = c.z / 100;
    const ux = c.dx / 1000, uy = c.dy / 1000;
    const hw = c.hw / 10;
    for (let t = -hw + 0.5; t <= hw - 0.4; t += 1.0) flatQuad(marks, x + uy * t, y - ux * t, z + 0.09, 3.2, 0.5, ux, uy);
  }

  // ---------------------------------------------------------------- traffic signals: poles, housings, lamps, stop lines
  const heads = [];
  const sigPoles = [];
  const sigArms = [];
  for (const s of tile.signals) {
    const x = ox + s.x / 10, y = oy + s.y / 10, z = s.z / 100;
    const ux = s.dx / 1000, uy = s.dy / 1000;
    const hw = s.hw / 10;
    const dirs = s.o === 1 ? [1] : [1, -1];
    for (const d of dirs) {
      const tx = ux * d, ty = uy * d; // direction of travel of the approach
      // left normal of travel (uy, -ux); LHT: kerb on the left, RHT: right
      const side = world.drivingSide === 'left' ? 1 : -1;
      const nx = ty * side, ny = -tx * side;
      const back = 3.5; // the head stands a little before the junction node
      const px = x - tx * back + nx * (hw + 0.7);
      const py = y - ty * back + ny * (hw + 0.7);
      sigPoles.push({ x: px, y: py, z, sy: 4.2 });
      const wide = hw > 5.5;
      let hx = px, hy = py, hz = z + 3.6;
      if (wide) {
        // cantilever mast over the approach lanes
        const reach = Math.min(hw * (s.o === 1 ? 0.9 : 0.5), 6);
        sigArms.push({ x: px, y: py, z: z + 5.4, sx: reach, rot: yaw(-nx, -ny) });
        sigPoles[sigPoles.length - 1].sy = 5.6;
        hx = px - nx * reach * 0.85;
        hy = py - ny * reach * 0.85;
        hz = z + 4.9;
      }
      heads.push({ x: hx, y: hy, z: hz, faceX: -tx, faceY: -ty, g: s.g, approachX: tx, approachY: ty, state: 'red', kerb: { x: px, y: py } });
      // far-side head across the junction (visible to the first car at the stop line)
      const fx = x + tx * 14 + nx * (hw + 0.9);
      const fy = y + ty * 14 + ny * (hw + 0.9);
      sigPoles.push({ x: fx, y: fy, z, sy: 4.2 });
      heads.push({ x: fx, y: fy, z: z + 3.6, faceX: -tx, faceY: -ty, g: s.g, approachX: tx, approachY: ty, state: 'red', far: true });
      // stop line across the approach half (full width for one-way)
      if (detail === 'high') {
        const halfW = s.o === 1 ? hw : hw / 2;
        const cOff = s.o === 1 ? 0 : hw / 2;
        flatQuad(marks, x - tx * (back + 0.8) + nx * cOff, y - ty * (back + 0.8) + ny * cOff, z + 0.1, 0.4, halfW * 2 - 0.4, tx, ty);
      }
    }
  }
  mesh(marks, M.marking);
  mesh(marksY, M.markingYellow);
  add(instanced(P.pole, M.signalPole, sigPoles.map((p) => ({ ...p, sx: 1.3, sz: 1.3 }))));
  add(instanced(P.arm, M.signalPole, sigArms.map((a) => ({ ...a, sy: 1.6, sz: 1.6 }))));
  const housings = instanced(P.housing, M.signalPole, heads.map((h) => ({ x: h.x, y: h.y, z: h.z, rot: yaw(h.faceX, h.faceY) })));
  add(housings);
  let lampMesh = null;
  if (heads.length) {
    const list = [];
    for (const h of heads) for (let q = 0; q < 3; q++) list.push({ x: h.x + h.faceX * 0.16, y: h.y + h.faceY * 0.16, z: h.z + 0.3 - q * 0.3, color: SIG.off });
    lampMesh = instanced(P.lamp, M.signalLamp, list, { colors: true });
    add(lampMesh);
  }
  /** colour the heads: fn(head) -> 'red' | 'amber' | 'green' | 'off' */
  function setHeadStates(fn) {
    if (!lampMesh) return;
    heads.forEach((h, k) => {
      const st = fn(h) ?? 'off';
      h.state = st;
      lampMesh.setColorAt(k * 3, st === 'red' || st === 'redamber' ? SIG.red : SIG.off);
      lampMesh.setColorAt(k * 3 + 1, st === 'amber' || st === 'redamber' ? SIG.amber : SIG.off);
      lampMesh.setColorAt(k * 3 + 2, st === 'green' ? SIG.green : SIG.off);
    });
    lampMesh.instanceColor.needsUpdate = true;
  }

  // ---------------------------------------------------------------- rails & metro
  const viaduct = new Geo();
  const ballast = new Geo();
  const steel = new Geo();
  const metroPiers = [];
  const railDecoded = [];
  for (const r of tile.rails) {
    const pts = decode(r.p, true);
    if (pts.length < 2) continue;
    railDecoded.push({ pts, r });
    const zMax = Math.max(...pts.map((p) => p.z));
    if (r.b === 2 && zMax < -3) continue; // deep tunnel: invisible
    if (zMax > 1.5) {
      // box-girder viaduct (one track per OSM way)
      const hw = 2.75;
      ribbon(viaduct, pts, hw, -hw, 0, { uvAlong: 0.1 });
      wall(viaduct, pts, hw, 0, -1.9, 1);
      wall(viaduct, pts, -hw, 0, -1.9, -1);
      wall(viaduct, pts, hw, 0, 1.1, -1);
      wall(viaduct, pts, -hw, 0, 1.1, 1);
      const under = pts.map((p) => ({ ...p, z: p.z - 1.9 }));
      ribbon(viaduct, under, hw, -hw, 0, { uvAlong: 0.1, face: -1 });
      for (const q of along(pts, 30, 15)) if (q.z > 4) metroPiers.push({ x: q.x, y: q.y, z: 0, sx: 2.2, sy: q.z - 1.9, sz: 2.2 });
    } else if (r.b !== 2 || zMax > -0.5) {
      ribbon(ballast, pts, 1.7, -1.7, 0.12, { uvAlong: 0.2 });
    }
    // two rails (1.435 m gauge metro; broad gauge 1.676 m for Indian Railways)
    const g = r.k === 2 ? 1.676 : 1.435;
    for (const s of [g / 2, -g / 2]) ribbon(steel, pts, s + 0.04, s - 0.04, zMax > 1.5 ? 0.35 : 0.3, { uvAlong: 0 });
    if (detail === 'high') for (const q of along(pts, 0.65)) flatQuad(ballast, q.x, q.y, q.z + (zMax > 1.5 ? 0.22 : 0.2), 0.25, g + 0.7, q.ux, q.uy);
  }
  mesh(viaduct, M.viaduct, { shadow: true, receive: true });
  mesh(ballast, M.ballast);
  mesh(steel, M.steel);
  add(instanced(P.pier, M.viaduct, metroPiers), { shadow: true });
  add(instanced(P.unitBox, M.concrete, piers.map((p) => ({ ...p, rot: p.rot }))), { shadow: true });

  // stations: elevated boxes aligned with the nearest viaduct; kiosks at entrances
  const stationGeo = new Geo();
  const stationRoof = new Geo();
  const labels = [];
  for (const st of tile.stations) {
    const x = ox + st[0] / 10, y = oy + st[1] / 10;
    let best = null;
    for (const { pts } of railDecoded)
      for (let k = 1; k < pts.length; k++) {
        const a = pts[k - 1], b = pts[k];
        const dx = b.x - a.x, dy = b.y - a.y;
        const L2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / L2));
        const d = Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
        if (!best || d < best.d) best = { d, ang: Math.atan2(dy, dx), z: a.z + (b.z - a.z) * t, x: a.x + dx * t, y: a.y + dy * t };
      }
    const nm = names[st[2]] ?? '';
    if (best && best.d < 80 && best.z > 4) {
      const cx = (best.x + x) / 2, cy = (best.y + y) / 2;
      const z0 = best.z - 2.2;
      stationGeo.box(cx, cy, z0 - 6.5, z0 - 5.8, 150, 26, best.ang); // concourse slab
      stationGeo.box(cx, cy, z0, z0 + 1.1, 150, 22, best.ang); // platform level
      for (let s = -60; s <= 60; s += 20) stationGeo.box(cx + Math.cos(best.ang) * s, cy + Math.sin(best.ang) * s, 0, z0 - 5.8, 2.2, 2.2, best.ang);
      stationRoof.box(cx, cy, z0 + 7.2, z0 + 7.8, 160, 26, best.ang);
      labels.push({ x: cx, y: cy, z: z0 + 9, text: nm, metro: st[3] });
    } else if (nm) labels.push({ x, y, z: 6, text: nm, metro: st[3] });
  }
  for (const e of tile.entrances) {
    const x = ox + e[0] / 10, y = oy + e[1] / 10;
    stationGeo.box(x, y, 0, 3.2, 6, 4, hash(e[0] * 31 + e[1]) * Math.PI);
    stationRoof.box(x, y, 3.2, 3.5, 7, 5, hash(e[0] * 31 + e[1]) * Math.PI);
  }
  mesh(stationGeo, M.station, { shadow: true, receive: true });
  mesh(stationRoof, M.stationRoof, { shadow: true });
  if (typeof document !== 'undefined') for (const l of labels) if (l.text) add(stationLabel(l));

  // ---------------------------------------------------------------- buildings
  const bGeo = new Geo(true);
  const tanks = [];
  const domes = [];
  const footprints = [];
  const col = new THREE.Color();
  for (const b of tile.buildings) {
    const ring = decode(b.p, false);
    if (ring.length < 3) continue;
    const h = b.h;
    const z0 = b.mh ?? 0;
    const rr = (b.r ?? 50) / 100;
    const tag = b.c ? parseColour(b.c) : null;
    if (tag != null) col.setHex(tag);
    else col.setHex(WALLS[Math.floor(rr * WALLS.length) % WALLS.length]);
    if (b.k === 2) col.setHex(0x9a9a96);
    const wallC = col.clone();
    const roofC = col.clone().multiplyScalar(0.78);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, cx = 0, cy = 0, perim = 0;
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k];
      const c = ring[(k + 1) % ring.length];
      const L = Math.hypot(c.x - a.x, c.y - a.y);
      // walls: u in 10 m bays (3 per texture tile), v in 3-floor bands
      const u0 = perim / 10;
      const u1 = (perim + L) / 10;
      perim += L;
      const v0 = z0 / 9.6, v1 = h / 9.6;
      const p0 = bGeo.v(a.x, a.y, z0, u0, v0, wallC);
      const p1 = bGeo.v(c.x, c.y, z0, u1, v0, wallC);
      const p2 = bGeo.v(c.x, c.y, h, u1, v1, wallC);
      const p3 = bGeo.v(a.x, a.y, h, u0, v1, wallC);
      bGeo.quad(p0, p1, p2, p3, c.y - a.y, 0, -(c.x - a.x));
      minX = Math.min(minX, a.x); maxX = Math.max(maxX, a.x); minY = Math.min(minY, a.y); maxY = Math.max(maxY, a.y);
      cx += a.x;
      cy += a.y;
    }
    cx /= ring.length;
    cy /= ring.length;
    // flat roof (plain band of the façade texture)
    const contour = ring.map((p) => new THREE.Vector2(p.x, p.y));
    let tris = [];
    try {
      tris = THREE.ShapeUtils.triangulateShape(contour, []);
    } catch {
      tris = [];
    }
    const base = bGeo.count;
    for (const p of ring) bGeo.v(p.x, p.y, h, 0.5, 0.985, roofC);
    for (const t of tris) bGeo.tri(base + t[0], base + t[1], base + t[2], 0, 1, 0);
    const area = (maxX - minX) * (maxY - minY);
    footprints.push({ minX, minY, maxX, maxY, h, z0, ring: Float32Array.from(ring.flatMap((p) => [p.x, p.y])) });
    if (b.k === 1) {
      const rad = Math.max(2.5, Math.min(9, Math.sqrt(area) / 3.2));
      domes.push({ x: cx, y: cy, z: h, sx: rad, sy: rad * 1.15, sz: rad });
    } else if (h < 22 && area > 50 && area < 1500 && rr > 0.35 && detail === 'high') {
      // the black Sintex tank on every other Delhi roof
      tanks.push({ x: cx + (rr - 0.5) * (maxX - minX) * 0.5, y: cy + (0.5 - rr) * (maxY - minY) * 0.5, z: h, sx: 1, sy: 1, sz: 1 });
    }
  }
  mesh(bGeo, M.building, { shadow: true, receive: true });
  add(instanced(P.tank, M.roofDetail, tanks));
  add(instanced(P.dome, M.dome, domes), { shadow: true });

  // ---------------------------------------------------------------- areas, waterways, ground
  const areaGeo = new Geo(true);
  const waterGeo = new Geo();
  const kinds = world.areaKinds;
  const parks = [];
  for (const a of tile.areas) {
    const kind = kinds[a.k];
    const outer = decode(a.p, false);
    if (outer.length > 1 && outer[0].x === outer[outer.length - 1].x && outer[0].y === outer[outer.length - 1].y) outer.pop();
    if (outer.length < 3) continue;
    const holes = (a.h ?? []).map((h) => {
      const r = decode(h, false);
      if (r.length > 1 && r[0].x === r[r.length - 1].x && r[0].y === r[r.length - 1].y) r.pop();
      return r;
    }).filter((r) => r.length >= 3);
    fillPolygon(kind === 'water' ? waterGeo : areaGeo, outer, holes, 0.012 + (AREA_ORDER[kind] ?? 1) * 0.004, kind === 'water' ? null : new THREE.Color(AREA_COLORS[kind] ?? 0x7c9a4e));
    if (['park', 'forest', 'golf', 'cemetery', 'scrub'].includes(kind)) parks.push({ outer, kind });
  }
  for (const wy of tile.waterways) {
    const pts = decode(wy.p, false);
    if (pts.length >= 2) ribbon(waterGeo, pts, wy.w / 2, -wy.w / 2, 0.03, { uvAlong: 0.02 });
  }
  mesh(areaGeo, M.area, { receive: true });
  mesh(waterGeo, M.water);
  add(groundGrid(ox, oy, T, tunnelSegs, M.ground), { receive: true });

  // ---------------------------------------------------------------- trees (OSM, parks, avenues)
  const trees = [];
  const MAXT = detail === 'high' ? 1400 : 300;
  for (const t of tile.trees) trees.push({ x: ox + t[0] / 10, y: oy + t[1] / 10, r: t[2] / 100 });
  for (const p of parks) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const q of p.outer) {
      minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x); minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y);
    }
    const area = (maxX - minX) * (maxY - minY);
    const n = Math.min(400, Math.floor(area / (p.kind === 'forest' ? 90 : 260)));
    for (let k = 0; k < n; k++) {
      const x = minX + rnd() * (maxX - minX);
      const y = minY + rnd() * (maxY - minY);
      if (inRing(x, y, p.outer)) trees.push({ x, y, r: rnd() });
    }
  }
  for (const { pts, r, w } of roadsDecoded) {
    const rank = RANK[r.c] ?? 6;
    if (r.b || rank > 6 || pts.some((p) => Math.abs(p.z) > 0.5)) continue;
    const step = rank <= 4 ? 16 : 22;
    for (const q of along(pts, step, rnd() * step)) {
      for (const side of r.o === 1 ? [world.drivingSide === 'left' ? 1 : -1] : [1, -1]) {
        if (rnd() < 0.35) continue;
        const off = w / 2 + 2.2 + rnd() * 1.2;
        trees.push({ x: q.x + q.uy * off * side, y: q.y - q.ux * off * side, r: rnd() });
      }
    }
  }
  // keep trees off building footprints (cheap bbox test) and cap per tile
  const fpGrid = gridIndex(footprints, ox, oy, T, 32);
  const kept = [];
  for (const t of trees) {
    if (kept.length >= MAXT) break;
    if (insideAnyFootprint(fpGrid, t.x, t.y, ox, oy)) continue;
    if (t.x < ox || t.y < oy || t.x >= ox + T || t.y >= oy + T) continue;
    kept.push(t);
  }
  add(instanced(P.trunk, M.trunk, kept.map((t) => ({ x: t.x, y: t.y, z: 0, sy: 2.4 + t.r * 2, sx: 1 + t.r * 0.6, sz: 1 + t.r * 0.6 }))));
  add(instanced(P.crown, M.crown, kept.map((t) => {
    const s = 1.9 + t.r * 2.1;
    return { x: t.x, y: t.y, z: 2.2 + t.r * 1.6 + s * 0.75, sx: s, sy: s * 0.85, sz: s, rot: t.r * 6, color: CROWNS[Math.floor(t.r * 997) % CROWNS.length] };
  }), { colors: true }), { shadow: true });

  // ---------------------------------------------------------------- street lamps (+ night light pools)
  const poles = [];
  const arms = [];
  const lheads = [];
  const pools = [];
  const lampsOut = [];
  for (const l of tile.lamps) {
    const x = ox + l[0] / 10, y = oy + l[1] / 10, z = (l[2] ?? 0) / 100;
    const ax = (l[4] ?? 0) / 1000, ay = (l[5] ?? 0) / 1000;
    const H = 9;
    poles.push({ x, y, z, sy: H });
    const hasArm = Math.hypot(ax, ay) > 0.5;
    const reach = hasArm ? 1.9 : 0;
    if (hasArm) arms.push({ x, y, z: z + H - 0.1, sx: reach, rot: yaw(ax, ay) });
    const hx = x + ax * reach, hy = y + ay * reach;
    lheads.push({ x: hx, y: hy, z: z + H - 0.2, rot: yaw(ax || 1, ay) });
    pools.push({ x: hx + ax * 1.5, y: hy + ay * 1.5, z: z + 0.1, sx: 16, sz: 16 });
    lampsOut.push({ x: hx, y: hy, z: z + H - 0.2 });
  }
  add(instanced(P.pole, M.pole, poles));
  add(instanced(P.arm, M.pole, arms));
  add(instanced(P.head, M.lampHead, lheads));
  const poolMesh = instanced(P.pool, M.pool, pools);
  if (poolMesh) {
    poolMesh.renderOrder = 2;
    add(poolMesh);
  }

  // ---------------------------------------------------------------- bus stops
  const shelters = new Geo();
  for (const s of tile.stops) {
    const x = ox + s[0] / 10, y = oy + s[1] / 10;
    // align with the nearest road
    let ang = 0;
    let bd = Infinity;
    for (const seg of roadSegs) {
      const d = segDist(x, y, seg);
      if (d < bd) {
        bd = d;
        ang = Math.atan2(seg.by - seg.ay, seg.bx - seg.ax);
      }
    }
    shelters.box(x, y, 2.5, 2.7, 6, 2.2, ang);
    shelters.box(x - Math.sin(ang) * -1, y + Math.cos(ang) * -1, 0, 2.5, 6, 0.08, ang);
  }
  mesh(shelters, M.shelter, { shadow: true });

  mesh(concrete, M.concrete, { shadow: true, receive: true });
  mesh(kerb, M.kerb);

  return {
    group,
    heads,
    setHeadStates,
    roadSegs,
    footprints,
    fpGrid,
    lamps: lampsOut,
    stats: { roads: tile.roads.length, buildings: footprints.length, trees: kept.length, lamps: poles.length, heads: heads.length },
    dispose() {
      group.traverse((o) => {
        if (o.geometry && !Object.values(P).includes(o.geometry)) o.geometry.dispose();
        if (o.isSprite) {
          o.material.map?.dispose();
          o.material.dispose();
        }
        if (o.isInstancedMesh) o.dispose();
      });
    },
  };
}

// ------------------------------------------------------------------ helpers
const EXTRA_COLOURS = { saffron: 0xf4c430, cream: 0xf3e5c0, beige: 0xd9c7a8, maroon: 0x800000, terracotta: 0xc8643c, sandstone: 0xd2a679, brick: 0xa0522d };
/** OSM building:colour → hex (first of 'a;b' lists; bare hex; CSS names; a few Delhi extras) */
function parseColour(v) {
  let c = String(v).split(';')[0].trim().toLowerCase();
  if (/^[0-9a-f]{6}$/.test(c)) c = `#${c}`;
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/.test(c)) return new THREE.Color(c).getHex();
  if (EXTRA_COLOURS[c] != null) return EXTRA_COLOURS[c];
  if (THREE.Color.NAMES[c] != null) return THREE.Color.NAMES[c];
  return null;
}
function fillPolygon(geo, outer, holes, z, c) {
  let tris;
  try {
    tris = THREE.ShapeUtils.triangulateShape(outer.map((p) => new THREE.Vector2(p.x, p.y)), holes.map((h) => h.map((p) => new THREE.Vector2(p.x, p.y))));
  } catch {
    return;
  }
  const base = geo.count;
  const all = outer.concat(...holes);
  for (const p of all) geo.v(p.x, p.y, z, p.x / 12, p.y / 12, c);
  for (const t of tris) geo.tri(base + t[0], base + t[1], base + t[2], 0, 1, 0);
}

/** ground of one tile as a 16 m grid, leaving holes over open underpasses */
function groundGrid(ox, oy, T, tunnelSegs, mat) {
  const C = 16;
  const n = T / C;
  const geo = new Geo();
  const skip = new Uint8Array(n * n);
  for (const s of tunnelSegs) {
    const minI = Math.max(0, Math.floor((Math.min(s.ax, s.bx) - s.hw - ox) / C));
    const maxI = Math.min(n - 1, Math.floor((Math.max(s.ax, s.bx) + s.hw - ox) / C));
    const minJ = Math.max(0, Math.floor((Math.min(s.ay, s.by) - s.hw - oy) / C));
    const maxJ = Math.min(n - 1, Math.floor((Math.max(s.ay, s.by) + s.hw - oy) / C));
    for (let a = minI; a <= maxI; a++)
      for (let b = minJ; b <= maxJ; b++) {
        const cx = ox + (a + 0.5) * C, cy = oy + (b + 0.5) * C;
        if (segDist(cx, cy, s) < s.hw + C * 0.2) skip[b * n + a] = 1;
      }
  }
  // merge runs of full cells per row into long quads
  for (let b = 0; b < n; b++) {
    let a = 0;
    while (a < n) {
      if (skip[b * n + a]) {
        a++;
        continue;
      }
      let e = a;
      while (e + 1 < n && !skip[b * n + e + 1]) e++;
      const x0 = ox + a * C, x1 = ox + (e + 1) * C, y0 = oy + b * C, y1 = oy + (b + 1) * C;
      const p = [geo.v(x0, y0, 0, x0 / 40, y0 / 40), geo.v(x1, y0, 0, x1 / 40, y0 / 40), geo.v(x1, y1, 0, x1 / 40, y1 / 40), geo.v(x0, y1, 0, x0 / 40, y1 / 40)];
      geo.quad(p[0], p[1], p[2], p[3], 0, 1, 0);
      a = e + 1;
    }
  }
  const g = geo.build();
  return g ? new THREE.Mesh(g, mat) : null;
}

export function segDist(x, y, s) {
  const dx = s.bx - s.ax, dy = s.by - s.ay;
  const L2 = dx * dx + dy * dy || 1e-9;
  const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / L2));
  return Math.hypot(s.ax + dx * t - x, s.ay + dy * t - y);
}
function inRing(x, y, ring) {
  let inside = false;
  for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
    const p = ring[a], q = ring[b];
    if (p.y > y !== q.y > y && x < ((q.x - p.x) * (y - p.y)) / (q.y - p.y) + p.x) inside = !inside;
  }
  return inside;
}
export function inFlatRing(x, y, ring) {
  let inside = false;
  const n = ring.length / 2;
  for (let a = 0, b = n - 1; a < n; b = a++) {
    const px = ring[a * 2], py = ring[a * 2 + 1], qx = ring[b * 2], qy = ring[b * 2 + 1];
    if (py > y !== qy > y && x < ((qx - px) * (y - py)) / (qy - py) + px) inside = !inside;
  }
  return inside;
}
/** bucket footprints into a coarse grid for fast point / segment queries */
export function gridIndex(footprints, ox, oy, T, C) {
  const n = Math.ceil(T / C);
  const cells = Array.from({ length: n * n }, () => []);
  footprints.forEach((f, k) => {
    const a0 = Math.max(0, Math.floor((f.minX - ox) / C)), a1 = Math.min(n - 1, Math.floor((f.maxX - ox) / C));
    const b0 = Math.max(0, Math.floor((f.minY - oy) / C)), b1 = Math.min(n - 1, Math.floor((f.maxY - oy) / C));
    for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) cells[b * n + a].push(k);
  });
  return { cells, n, C, ox, oy, footprints };
}
function insideAnyFootprint(grid, x, y) {
  const a = Math.floor((x - grid.ox) / grid.C), b = Math.floor((y - grid.oy) / grid.C);
  if (a < 0 || b < 0 || a >= grid.n || b >= grid.n) return false;
  for (const k of grid.cells[b * grid.n + a]) {
    const f = grid.footprints[k];
    if (x >= f.minX - 1 && x <= f.maxX + 1 && y >= f.minY - 1 && y <= f.maxY + 1 && inFlatRing(x, y, f.ring)) return true;
  }
  return false;
}

/** metro station name board (Delhi Metro style: white on red, Hindi line omitted) */
function stationLabel({ x, y, z, text, metro }) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = '600 44px Inter, system-ui, sans-serif';
  const w = Math.min(1024, Math.ceil(ctx.measureText(text).width) + 120);
  c.width = w;
  c.height = 84;
  ctx.fillStyle = metro ? '#c62828' : '#1f3b63';
  ctx.beginPath();
  ctx.roundRect(0, 0, w, 84, 14);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(42, 42, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = metro ? '#c62828' : '#1f3b63';
  ctx.font = '700 28px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(metro ? 'M' : 'R', 42, 44);
  ctx.fillStyle = '#fff';
  ctx.font = '600 44px Inter, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(text, 80, 45);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false, sizeAttenuation: true }));
  s.scale.set((w / 84) * 3.2, 3.2, 1);
  s.position.set(x, z, y);
  return s;
}
