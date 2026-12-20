#!/usr/bin/env node
/**
 * Compile raw OpenStreetMap tiles (from fetch.mjs) into a streamable 3D world
 * for the simulator, to scale, in local metres around the region's origin.
 *
 *   node tools/osm/compile.mjs --region delhi
 *
 * Output (apps/web/sim/worlds/<region>/):
 *   world.json          region, origin, tile index, metro lines, spawn, attribution
 *   graph.json.gz       routing graph: junctions + directed edges with geometry,
 *                       lanes, speed limits, elevation (flyovers/underpasses)
 *   base.json.gz        overview: major roads, metro, water, parks (big map, minimap)
 *   tiles/i_j.json.gz   512 m tiles: road ribbons, rails/viaducts, buildings,
 *                       areas, signals, lamps, trees, stations, bus stops
 *
 * Coordinates: x = east, y = south (metres), z = up, the convention used by the
 * whole TALOS stack (packages/autopilot LocalProjection). Tile geometry is
 * stored in decimetres relative to the tile origin and delta-encoded.
 *
 * Map data © OpenStreetMap contributors, ODbL 1.0.
 */
import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') && acc.push([a.slice(2), all[i + 1] ?? true]), acc), []));
const regions = JSON.parse(await readFile(join(here, 'regions.json'), 'utf8'));
const regionName = args.region ?? 'delhi';
const region = regions[regionName];
if (!region) throw new Error(`unknown region ${regionName}`);
const src = args.src ?? join(root, '.osm-cache', args.cache ?? regionName);
const out = args.out ?? join(root, 'apps', 'web', 'sim', 'worlds', regionName);
const TILE = 512;
const clipBbox = args.bbox ? args.bbox.split(',').map(Number) : region.bbox; // south, west, north, east

// ------------------------------------------------------------------ projection
const [LAT0, LON0] = region.origin;
const M_LAT = 111320;
const M_LON = 111320 * Math.cos((LAT0 * Math.PI) / 180);
const toLocal = (lat, lon) => [(lon - LON0) * M_LON, -(lat - LAT0) * M_LAT];
const inBbox = (lat, lon) => lat >= clipBbox[0] && lat <= clipBbox[2] && lon >= clipBbox[1] && lon <= clipBbox[3];

// ------------------------------------------------------------------ load + de-duplicate
const t0 = Date.now();
const files = (await readdir(src)).filter((f) => f.startsWith('tile_') && f.endsWith('.json'));
if (!files.length) throw new Error(`no tiles in ${src}: run tools/osm/fetch.mjs first`);
const ways = new Map();
const nodes = new Map();
const relations = new Map();
let osmBase = null;
for (const f of files) {
  const j = JSON.parse(await readFile(join(src, f), 'utf8'));
  osmBase ??= j.osm3s?.timestamp_osm_base;
  for (const e of j.elements) {
    if (e.type === 'way') ways.set(e.id, e);
    else if (e.type === 'node') nodes.set(e.id, e);
    else if (e.type === 'relation') relations.set(e.id, e);
  }
}
let lines = [];
if (existsSync(join(src, 'lines.json'))) lines = JSON.parse(await readFile(join(src, 'lines.json'), 'utf8')).elements ?? [];
console.log(`loaded ${files.length} tiles: ${ways.size} ways, ${nodes.size} tagged nodes, ${relations.size} relations (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

// ------------------------------------------------------------------ helpers
const CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'road'];
const baseClass = (c) => c.replace('_link', '');
const NOT_ROUTABLE_SERVICE = new Set(['parking_aisle', 'driveway', 'drive-through', 'emergency_access']);
const names = [];
const nameIdx = new Map();
const name = (s) => {
  if (!s) return -1;
  if (!nameIdx.has(s)) {
    nameIdx.set(s, names.length);
    names.push(s);
  }
  return nameIdx.get(s);
};
function hash(n) {
  let x = n | 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
function parseSpeed(v) {
  if (!v) return null;
  const m = String(v).match(/(\d+(?:\.\d+)?)\s*(mph|knots)?/);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === 'mph' ? n * 1.609 : n;
}
const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
};
function onewayOf(t) {
  const o = t.oneway;
  if (o === 'yes' || o === 'true' || o === '1') return 1;
  if (o === '-1' || o === 'reverse') return -1;
  if (o === 'no') return 0;
  if (o === 'reversible' || o === 'alternating') return 2;
  if (t.junction === 'roundabout' || t.junction === 'circular' || t.highway === 'motorway') return 1;
  return 0;
}
/** lanes per direction (forward, backward) with sensible Indian-city defaults */
function lanesOf(t, oneway) {
  const total = num(t.lanes);
  const fw = num(t['lanes:forward']);
  const bw = num(t['lanes:backward']);
  const c = baseClass(t.highway);
  const isLink = t.highway.endsWith('_link');
  const def1 = isLink ? 1 : { motorway: 3, trunk: 3, primary: 3, secondary: 2, tertiary: 2 }[c] ?? 1; // one-way carriageway
  const def2 = isLink ? 1 : { motorway: 3, trunk: 2, primary: 2, secondary: 1, tertiary: 1 }[c] ?? 1; // per direction, two-way road
  if (oneway === 1 || oneway === -1) return [Math.max(1, Math.round(total ?? fw ?? def1)), 0];
  if (fw || bw) return [Math.max(1, fw ?? Math.round((total ?? 2) / 2)), Math.max(1, bw ?? Math.round((total ?? 2) / 2))];
  if (total) return [Math.max(1, Math.ceil(total / 2)), Math.max(1, Math.floor(total / 2))];
  return [def2, def2];
}
const LANE_W = 3.2;
function widthOf(t, lanes) {
  const w = num(t.width);
  if (w && w > 2 && w < 60) return w;
  const c = baseClass(t.highway);
  if (c === 'service' || c === 'living_street') return 4.2;
  if (c === 'residential' || c === 'unclassified' || c === 'road') return lanes[0] + lanes[1] <= 2 ? 6 : (lanes[0] + lanes[1]) * LANE_W;
  return (lanes[0] + lanes[1]) * LANE_W + 1.0;
}
function speedOf(t) {
  const m = parseSpeed(t.maxspeed);
  if (m && m > 5 && m < 150) return m;
  const c = baseClass(t.highway);
  const d = region.defaultSpeedKmh;
  if (t.highway.endsWith('_link')) return Math.min(40, d[c] ?? 40);
  return d[c] ?? d[c === 'unclassified' || c === 'road' ? 'residential' : c === 'living_street' ? 'service' : 'residential'] ?? 30;
}
/** Douglas–Peucker on [x, y, z?, ...] point objects, keeping flagged points */
function simplify(pts, tol, keep = () => false) {
  if (pts.length <= 2) return pts;
  const mark = new Uint8Array(pts.length);
  mark[0] = mark[pts.length - 1] = 1;
  for (let i = 1; i < pts.length - 1; i++) if (keep(pts[i])) mark[i] = 1;
  // closed ring (first = last): every point is "on" the degenerate chord, so pin the farthest point
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (Math.hypot(last.x - first.x, last.y - first.y) < 1e-6) {
    let far = 1;
    for (let i = 1; i < pts.length - 1; i++) if (Math.hypot(pts[i].x - first.x, pts[i].y - first.y) > Math.hypot(pts[far].x - first.x, pts[far].y - first.y)) far = i;
    mark[far] = 1;
  }
  const stack = [];
  let a = 0;
  for (let i = 1; i < pts.length; i++) {
    if (mark[i]) {
      stack.push([a, i]);
      a = i;
    }
  }
  while (stack.length) {
    const [i0, i1] = stack.pop();
    const A = pts[i0];
    const B = pts[i1];
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const L = Math.hypot(dx, dy) || 1e-9;
    let best = -1;
    let bd = tol;
    for (let i = i0 + 1; i < i1; i++) {
      const P = pts[i];
      const d = Math.abs((P.x - A.x) * dy - (P.y - A.y) * dx) / L + Math.abs((P.z ?? 0) - ((A.z ?? 0) + ((B.z ?? 0) - (A.z ?? 0)) * (((P.x - A.x) * dx + (P.y - A.y) * dy) / (L * L))));
      if (d > bd) {
        bd = d;
        best = i;
      }
    }
    if (best > 0) {
      mark[best] = 1;
      stack.push([i0, best], [best, i1]);
    }
  }
  return pts.filter((_, i) => mark[i]);
}
const tileOf = (x, y) => [Math.floor(x / TILE), Math.floor(y / TILE)];
const tiles = new Map();
const tileKey = (i, j) => `${i}_${j}`;
function tile(i, j) {
  const k = tileKey(i, j);
  if (!tiles.has(k)) tiles.set(k, { i, j, roads: [], rails: [], buildings: [], areas: [], waterways: [], signals: [], lamps: [], trees: [], stations: [], stops: [], crossings: [], cameras: [], entrances: [] });
  return tiles.get(k);
}
/** quantise points to decimetres (z to centimetres) relative to a tile, delta-encoded */
function enc(pts, i, j, withZ = false) {
  const ox = i * TILE;
  const oy = j * TILE;
  const outA = [];
  let px = 0;
  let py = 0;
  let pz = 0;
  for (const p of pts) {
    const x = Math.round((p.x - ox) * 10);
    const y = Math.round((p.y - oy) * 10);
    outA.push(x - px, y - py);
    px = x;
    py = y;
    if (withZ) {
      const z = Math.round((p.z ?? 0) * 100);
      outA.push(z - pz);
      pz = z;
    }
  }
  return outA;
}
/** split a polyline into pieces per tile (by segment midpoint), sharing the seam points */
function splitByTile(pts) {
  const pieces = [];
  let cur = null;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1];
    const b = pts[k];
    const [i, j] = tileOf((a.x + b.x) / 2, (a.y + b.y) / 2);
    if (!cur || cur.i !== i || cur.j !== j) {
      cur = { i, j, pts: [a] };
      pieces.push(cur);
    }
    cur.pts.push(b);
  }
  return pieces;
}

// ------------------------------------------------------------------ roads: classify
const roadWays = [];
const nodeUse = new Map(); // osm node id -> number of road ways using it (routable)
const nodeXY = new Map(); // osm node id -> {x, y}
for (const w of ways.values()) {
  const t = w.tags ?? {};
  if (!t.highway || !CLASSES.includes(t.highway) || t.area === 'yes' || !w.nodes || !w.geometry) continue;
  if (!w.geometry.some((g) => g && inBbox(g.lat, g.lon))) continue;
  const oneway = onewayOf(t);
  const noAccess = ['no', 'private'].includes(t.access) && !['yes', 'designated', 'destination'].includes(t.motor_vehicle ?? t.motorcar);
  const routable = !noAccess && oneway !== 2 && !(t.highway === 'service' && NOT_ROUTABLE_SERVICE.has(t.service)) && t.motor_vehicle !== 'no' && t.motorcar !== 'no';
  const lanes = lanesOf(t, oneway);
  const pts = w.nodes.map((id, k) => {
    const g = w.geometry[k];
    if (!g) return null;
    const [x, y] = toLocal(g.lat, g.lon);
    nodeXY.set(id, { x, y });
    return { id, x, y, z: 0 };
  });
  if (pts.some((p) => !p)) continue;
  const layer = Math.max(-3, Math.min(4, Math.round(num(t.layer) ?? 0)));
  const rw = {
    id: w.id,
    t,
    cls: t.highway,
    oneway,
    lanes,
    width: widthOf(t, lanes),
    speed: speedOf(t),
    name: t.name ?? t['name:en'] ?? t.ref ?? null,
    bridge: !!t.bridge && t.bridge !== 'no',
    tunnel: !!t.tunnel && t.tunnel !== 'no' && t.tunnel !== 'building_passage',
    layer,
    routable,
    pts,
    lit: t.lit === 'yes',
    roundabout: t.junction === 'roundabout' || t.junction === 'circular',
  };
  if (oneway === -1) {
    rw.pts.reverse();
    rw.oneway = 1;
  }
  roadWays.push(rw);
  for (const p of rw.pts) nodeUse.set(p.id, (nodeUse.get(p.id) ?? 0) + 1);
}
console.log(`roads: ${roadWays.length} ways (${roadWays.filter((r) => r.routable).length} routable, ${roadWays.filter((r) => r.bridge).length} bridges, ${roadWays.filter((r) => r.tunnel).length} tunnels)`);

// ------------------------------------------------------------------ elevation: flyovers, ramps, underpasses
const DECK = 6.8; // m per layer: Delhi flyovers clear ~5.5 m plus the deck
const TUNNEL = -6.0;
const GRADE = 0.05; // ramps at 5 %
const nodeZ = new Map();
const adj = new Map(); // node -> [{to, len, ground}]
for (const r of roadWays) {
  for (let k = 1; k < r.pts.length; k++) {
    const a = r.pts[k - 1];
    const b = r.pts[k];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const ground = !r.bridge && !r.tunnel;
    (adj.get(a.id) ?? adj.set(a.id, []).get(a.id)).push({ to: b.id, len, ground });
    (adj.get(b.id) ?? adj.set(b.id, []).get(b.id)).push({ to: a.id, len, ground });
  }
}
const fixed = new Map(); // bridge/tunnel deck heights
for (const r of roadWays) {
  if (!r.bridge && !r.tunnel) continue;
  const h = r.bridge ? DECK * Math.max(1, r.layer) : TUNNEL * Math.max(1, Math.abs(r.layer || 1));
  for (const p of r.pts) {
    const prev = fixed.get(p.id);
    fixed.set(p.id, prev == null ? h : Math.abs(h) > Math.abs(prev) ? h : prev);
  }
}
// ramps: from every bridge/tunnel node, decay along ground ways at GRADE (Dijkstra-like relaxation)
for (const [id, h] of fixed) nodeZ.set(id, h);
const queue = [...fixed.keys()];
while (queue.length) {
  const id = queue.pop();
  const z = nodeZ.get(id);
  for (const e of adj.get(id) ?? []) {
    if (!e.ground || fixed.has(e.to)) continue;
    const cand = Math.sign(z) * Math.max(0, Math.abs(z) - e.len * GRADE);
    const cur = nodeZ.get(e.to) ?? 0;
    if (Math.abs(cand) > Math.abs(cur) + 0.01 && Math.sign(cand) * Math.sign(cur || cand) >= 0) {
      nodeZ.set(e.to, cand);
      queue.push(e.to);
    }
  }
}
// a ramp must never lift a ground junction that has other ground roads (≥3 ground neighbours): pin those to 0
// and instead let the bridge ends slope inside the bridge itself
for (const [id, z] of nodeZ) {
  if (fixed.has(id)) continue;
  const g = (adj.get(id) ?? []).filter((e) => e.ground).length;
  if (g >= 3 && Math.abs(z) > 0.3) nodeZ.set(id, 0);
}
for (const r of roadWays) for (const p of r.pts) p.z = nodeZ.get(p.id) ?? 0;
// bridge ways whose ends sit on pinned ground nodes: slope the bridge itself
for (const r of roadWays) {
  if (!r.bridge && !r.tunnel) continue;
  const n = r.pts.length;
  const cum = [0];
  for (let k = 1; k < n; k++) cum.push(cum[k - 1] + Math.hypot(r.pts[k].x - r.pts[k - 1].x, r.pts[k].y - r.pts[k - 1].y));
  const total = cum[n - 1];
  const zStart = nodeZ.get(r.pts[0].id) ?? 0;
  const zEnd = nodeZ.get(r.pts[n - 1].id) ?? 0;
  const deck = fixed.get(r.pts[Math.floor(n / 2)].id) ?? 0;
  for (let k = 0; k < n; k++) {
    let z = deck;
    if (Math.abs(zStart) < Math.abs(deck) - 0.3) z = Math.sign(deck) * Math.min(Math.abs(z), Math.abs(zStart) + cum[k] * GRADE);
    if (Math.abs(zEnd) < Math.abs(deck) - 0.3) z = Math.sign(deck) * Math.min(Math.abs(z), Math.abs(zEnd) + (total - cum[k]) * GRADE);
    r.pts[k].z = z;
  }
}

// ------------------------------------------------------------------ tagged nodes (signals, lamps, crossings…)
const NODE_FLAG = { traffic_signals: 1, crossing: 2, stop: 4, give_way: 8, speed_camera: 16 };
const nodeFlags = new Map();
for (const n of nodes.values()) {
  const t = n.tags ?? {};
  if (!inBbox(n.lat, n.lon)) continue;
  const flag = NODE_FLAG[t.highway];
  if (flag) nodeFlags.set(n.id, (nodeFlags.get(n.id) ?? 0) | flag);
}

// ------------------------------------------------------------------ routing graph
const isGraphNode = (id) => (nodeUse.get(id) ?? 0) >= 2 || nodeFlags.has(id);
const gIndex = new Map();
const G = { x: [], y: [], z: [], f: [] };
const gNode = (p) => {
  if (gIndex.has(p.id)) return gIndex.get(p.id);
  const i = G.x.length;
  gIndex.set(p.id, i);
  G.x.push(Math.round(p.x * 10));
  G.y.push(Math.round(p.y * 10));
  G.z.push(Math.round(p.z * 100));
  G.f.push(nodeFlags.get(p.id) ?? 0);
  return i;
};
const E = { a: [], b: [], dir: [], len: [], spd: [], cls: [], lf: [], lb: [], w: [], nm: [], br: [], g0: [], gn: [] };
const geom = [];
for (const r of roadWays) {
  if (!r.routable) continue;
  // simplify geometry between graph nodes (keep graph nodes)
  const pts = simplify(r.pts, 0.4, (p) => isGraphNode(p.id));
  let start = 0;
  for (let k = 1; k < pts.length; k++) {
    if (k < pts.length - 1 && !isGraphNode(pts[k].id)) continue;
    const seg = pts.slice(start, k + 1);
    let len = 0;
    for (let q = 1; q < seg.length; q++) len += Math.hypot(seg[q].x - seg[q - 1].x, seg[q].y - seg[q - 1].y, seg[q].z - seg[q - 1].z);
    if (len < 0.05) {
      start = k;
      continue;
    }
    E.a.push(gNode(seg[0]));
    E.b.push(gNode(seg[seg.length - 1]));
    E.dir.push(r.oneway === 1 ? 1 : 3); // bit 1: a→b allowed, bit 2: b→a allowed
    E.len.push(Math.round(len * 10));
    E.spd.push(Math.round(r.speed));
    E.cls.push(CLASSES.indexOf(r.cls));
    E.lf.push(r.lanes[0]);
    E.lb.push(r.lanes[1]);
    E.w.push(Math.round(r.width * 10));
    E.nm.push(name(r.name));
    E.br.push(r.bridge ? 1 : r.tunnel ? 2 : 0);
    E.g0.push(geom.length / 3);
    const inner = seg.slice(1, -1);
    E.gn.push(inner.length);
    for (const p of inner) geom.push(Math.round(p.x * 10), Math.round(p.y * 10), Math.round(p.z * 100));
    start = k;
  }
}
// keep only the largest strongly-connected-ish component: drop tiny islands (car parks, broken data)
{
  const n = G.x.length;
  const und = Array.from({ length: n }, () => []);
  E.a.forEach((a, k) => {
    und[a].push(E.b[k]);
    und[E.b[k]].push(a);
  });
  const comp = new Int32Array(n).fill(-1);
  const sizes = [];
  for (let s = 0; s < n; s++) {
    if (comp[s] >= 0) continue;
    const c = sizes.length;
    let size = 0;
    const st = [s];
    comp[s] = c;
    while (st.length) {
      const v = st.pop();
      size++;
      for (const u of und[v])
        if (comp[u] < 0) {
          comp[u] = c;
          st.push(u);
        }
    }
    sizes.push(size);
  }
  const main = sizes.indexOf(Math.max(...sizes));
  const keepNode = new Int32Array(n).fill(-1);
  let m = 0;
  for (let i = 0; i < n; i++) if (comp[i] === main) keepNode[i] = m++;
  const NG = { x: [], y: [], z: [], f: [] };
  for (let i = 0; i < n; i++) if (keepNode[i] >= 0) for (const k of ['x', 'y', 'z', 'f']) NG[k].push(G[k][i]);
  const NE = Object.fromEntries(Object.keys(E).map((k) => [k, []]));
  for (let k = 0; k < E.a.length; k++) {
    if (keepNode[E.a[k]] < 0) continue;
    for (const key of Object.keys(E)) NE[key].push(E[key][k]);
    NE.a[NE.a.length - 1] = keepNode[E.a[k]];
    NE.b[NE.b.length - 1] = keepNode[E.b[k]];
  }
  console.log(`graph: ${NG.x.length} nodes / ${NE.a.length} edges in the main component (dropped ${n - NG.x.length} nodes in ${sizes.length - 1} islands)`);
  Object.assign(G, NG);
  Object.assign(E, NE);
}
const delta = (arr) => arr.map((v, i) => (i ? v - arr[i - 1] : v));
const delta3 = (arr) => arr.map((v, i) => (i >= 3 ? v - arr[i - 3] : v));

// ------------------------------------------------------------------ tile content: roads
for (const r of roadWays) {
  const pts = simplify(r.pts, 0.25, (p) => nodeFlags.has(p.id) || (nodeUse.get(p.id) ?? 0) >= 2);
  for (const piece of splitByTile(pts)) {
    tile(piece.i, piece.j).roads.push({
      c: CLASSES.indexOf(r.cls),
      w: Math.round(r.width * 10) / 10,
      l: r.lanes,
      o: r.oneway,
      b: r.bridge ? 1 : r.tunnel ? 2 : 0,
      n: name(r.name),
      lit: r.lit ? 1 : 0,
      ra: r.roundabout ? 1 : 0,
      p: enc(piece.pts, piece.i, piece.j, true),
    });
  }
  // traffic-signal heads, crossings, stop/give-way signs at their nodes
  for (let k = 0; k < r.pts.length; k++) {
    const p = r.pts[k];
    const f = nodeFlags.get(p.id);
    if (!f) continue;
    const [i, j] = tileOf(p.x, p.y);
    const prev = r.pts[Math.max(0, k - 1)];
    const next = r.pts[Math.min(r.pts.length - 1, k + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const L = Math.hypot(dx, dy) || 1;
    const rec = { x: Math.round((p.x - i * TILE) * 10), y: Math.round((p.y - j * TILE) * 10), z: Math.round(p.z * 100), dx: Math.round((dx / L) * 1000), dy: Math.round((dy / L) * 1000), hw: Math.round((r.width / 2) * 10), o: r.oneway, g: gIndex.has(p.id) ? -1 : -1 };
    if (f & 1) tile(i, j).signals.push(rec);
    if (f & 2) tile(i, j).crossings.push(rec);
    if (f & 16) tile(i, j).cameras.push(rec);
  }
}
// signal heads reference the graph node so the simulator can tie heads, controllers and path events together
{
  const lookup = new Map();
  for (let i = 0; i < G.x.length; i++) lookup.set(`${G.x[i]},${G.y[i]}`, i);
  for (const tl of tiles.values())
    for (const s of tl.signals) {
      const key = `${s.x + tl.i * TILE * 10},${s.y + tl.j * TILE * 10}`;
      s.g = lookup.get(key) ?? -1;
    }
}

// ------------------------------------------------------------------ street lamps: OSM + procedural along lit / major roads
let osmLamps = 0;
for (const n of nodes.values()) {
  const t = n.tags ?? {};
  if (!inBbox(n.lat, n.lon)) continue;
  const [x, y] = toLocal(n.lat, n.lon);
  const [i, j] = tileOf(x, y);
  const T = tile(i, j);
  const lx = Math.round((x - i * TILE) * 10);
  const ly = Math.round((y - j * TILE) * 10);
  if (t.highway === 'street_lamp') {
    T.lamps.push([lx, ly, 0, 1]);
    osmLamps++;
  } else if (t.natural === 'tree') T.trees.push([lx, ly, Math.round(hash(n.id) * 100)]);
  else if (t.highway === 'bus_stop') T.stops.push([lx, ly, name(t.name)]);
  else if (t.railway === 'station' || (t.railway === 'stop' && t.subway === 'yes')) T.stations.push([lx, ly, name(t.name ?? t['name:en']), t.subway === 'yes' || t.station === 'subway' ? 1 : t.station === 'light_rail' ? 2 : 0]);
  else if (t.railway === 'subway_entrance') T.entrances.push([lx, ly]);
}
let procLamps = 0;
const LAMP_CLASSES = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link']);
for (const r of roadWays) {
  if (!LAMP_CLASSES.has(r.cls) && !r.lit) continue;
  if (r.tunnel) continue;
  const spacing = r.cls.startsWith('motorway') || r.cls.startsWith('trunk') ? 35 : 30;
  // one-way carriageways (half of a dual carriageway): poles on the median side (right, in left-hand traffic);
  // two-way roads: alternate sides
  let acc = hash(r.id) * spacing;
  let side = 1;
  for (let k = 1; k < r.pts.length; k++) {
    const a = r.pts[k - 1];
    const b = r.pts[k];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1e-3) continue;
    const ux = (b.x - a.x) / L;
    const uy = (b.y - a.y) / L;
    let s = spacing - acc;
    while (s < L) {
      const px = a.x + ux * s;
      const py = a.y + uy * s;
      const pz = a.z + (b.z - a.z) * (s / L);
      const sgn = r.oneway === 1 ? (region.drivingSide === 'left' ? 1 : -1) : (side = -side);
      // right normal in (x east, y south) is (-uy, ux)
      const off = r.width / 2 + (r.bridge ? 0.3 : 0.9);
      const x = px + -uy * off * sgn;
      const y = py + ux * off * sgn;
      const [i, j] = tileOf(x, y);
      // [x, y (dm), z (cm), mapped in OSM?, arm direction over the road ×1000]
      tile(i, j).lamps.push([Math.round((x - i * TILE) * 10), Math.round((y - j * TILE) * 10), Math.round(pz * 100), 0, Math.round(uy * sgn * 1000), Math.round(-ux * sgn * 1000)]);
      procLamps++;
      s += spacing;
    }
    acc = (acc + L) % spacing;
  }
}
console.log(`street lamps: ${osmLamps} mapped in OSM + ${procLamps} placed along lit/major roads every 30–35 m`);

// ------------------------------------------------------------------ rails: metro viaducts, tunnels, rail
const lineByWay = new Map();
const lineInfo = [];
for (const rel of lines) {
  const t = rel.tags ?? {};
  if (!['subway', 'light_rail', 'monorail'].includes(t.route)) continue;
  const idx = lineInfo.length;
  lineInfo.push({ ref: t.ref ?? null, name: t.name ?? null, colour: t.colour ?? null, network: t.network ?? null });
  for (const m of rel.members ?? []) if (m.type === 'way' && !lineByWay.has(m.ref)) lineByWay.set(m.ref, idx);
}
const railNodes = new Map();
const railWays = [];
for (const w of ways.values()) {
  const t = w.tags ?? {};
  if (!['subway', 'light_rail', 'rail', 'monorail'].includes(t.railway) || !w.geometry || !w.nodes) continue;
  if (['abandoned', 'disused', 'construction'].includes(t.usage) || t.service === 'yard' || t.service === 'siding' || t.service === 'spur') continue;
  if (!w.geometry.some((g) => g && inBbox(g.lat, g.lon))) continue;
  const pts = w.nodes.map((id, k) => {
    const g = w.geometry[k];
    if (!g) return null;
    const [x, y] = toLocal(g.lat, g.lon);
    return { id, x, y, z: 0 };
  });
  if (pts.some((p) => !p)) continue;
  const layer = num(t.layer) ?? 0;
  const bridge = !!t.bridge && t.bridge !== 'no';
  const tunnel = !!t.tunnel && t.tunnel !== 'no';
  const metro = t.railway !== 'rail';
  railWays.push({ id: w.id, kind: t.railway, pts, bridge, tunnel, h: bridge ? (metro ? Math.max(11.5, DECK * Math.max(1, layer) + 3) : DECK) : tunnel ? (metro ? -14 : -8) : 0, line: lineByWay.get(w.id) ?? -1 });
  for (const p of pts) (railNodes.get(p.id) ?? railNodes.set(p.id, []).get(p.id)).push(railWays.length - 1);
}
{
  // rail ramps (portals, viaduct ends) at 3.5 %
  const z = new Map();
  const fixedR = new Map();
  for (const r of railWays) if (r.h) for (const p of r.pts) fixedR.set(p.id, Math.abs(r.h) > Math.abs(fixedR.get(p.id) ?? 0) ? r.h : fixedR.get(p.id));
  for (const [id, h] of fixedR) z.set(id, h);
  const radj = new Map();
  for (const r of railWays) {
    for (let k = 1; k < r.pts.length; k++) {
      const a = r.pts[k - 1];
      const b = r.pts[k];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      (radj.get(a.id) ?? radj.set(a.id, []).get(a.id)).push({ to: b.id, len, flat: !r.h });
      (radj.get(b.id) ?? radj.set(b.id, []).get(b.id)).push({ to: a.id, len, flat: !r.h });
    }
  }
  const q = [...fixedR.keys()];
  while (q.length) {
    const id = q.pop();
    const h = z.get(id);
    for (const e of radj.get(id) ?? []) {
      if (!e.flat || fixedR.has(e.to)) continue;
      const cand = Math.sign(h) * Math.max(0, Math.abs(h) - e.len * 0.035);
      if (Math.abs(cand) > Math.abs(z.get(e.to) ?? 0) + 0.01) {
        z.set(e.to, cand);
        q.push(e.to);
      }
    }
  }
  for (const r of railWays) for (const p of r.pts) p.z = z.get(p.id) ?? 0;
}
for (const r of railWays) {
  const pts = simplify(r.pts, 0.3);
  for (const piece of splitByTile(pts)) tile(piece.i, piece.j).rails.push({ k: ['subway', 'light_rail', 'rail', 'monorail'].indexOf(r.kind), b: r.bridge ? 1 : r.tunnel ? 2 : 0, ln: r.line, p: enc(piece.pts, piece.i, piece.j, true) });
}
console.log(`rails: ${railWays.length} ways (${railWays.filter((r) => r.bridge && r.kind !== 'rail').length} metro viaduct segments, ${railWays.filter((r) => r.tunnel).length} tunnel segments); ${lineInfo.length} metro lines`);

// ------------------------------------------------------------------ buildings
const LEVEL_H = 3.2;
const TYPE_LEVELS = { apartments: [4, 8], residential: [2, 4], house: [2, 3], detached: [2, 3], commercial: [3, 6], retail: [2, 4], office: [5, 10], hotel: [6, 12], hospital: [4, 7], school: [2, 4], university: [3, 5], college: [3, 5], industrial: [1, 2], warehouse: [1, 2], garage: [1, 1], garages: [1, 1], shed: [1, 1], hut: [1, 1], roof: [1, 1], temple: [2, 3], mosque: [2, 3], church: [2, 3], government: [3, 5], public: [2, 4], train_station: [2, 3], service: [1, 1], construction: [1, 4], yes: [2, 4] };
let nb = 0;
for (const w of ways.values()) {
  const t = w.tags ?? {};
  if (!t.building || !w.geometry || w.geometry.length < 4) continue;
  if (t.building === 'no' || t.location === 'underground' || t['building:part']) continue;
  const g0 = w.geometry[0];
  if (!g0 || !inBbox(g0.lat, g0.lon)) continue;
  let ring = w.geometry.filter(Boolean).map((g) => {
    const [x, y] = toLocal(g.lat, g.lon);
    return { x, y };
  });
  if (ring.length < 4) continue;
  ring = simplify(ring, 0.3);
  if (ring.length < 4) continue;
  ring.pop(); // closed ring: drop the duplicate last point
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k];
    const b = ring[(k + 1) % ring.length];
    area += a.x * b.y - b.x * a.y;
    cx += a.x;
    cy += a.y;
  }
  area /= 2;
  if (Math.abs(area) < 6) continue; // slivers
  if (area < 0) ring.reverse(); // store counter-clockwise in (x, -y) screen sense consistently
  cx /= ring.length;
  cy /= ring.length;
  const range = TYPE_LEVELS[t.building] ?? TYPE_LEVELS.yes;
  const r = hash(w.id);
  let h = num(t.height) ?? (num(t['building:levels']) != null ? num(t['building:levels']) * LEVEL_H + 0.8 : null);
  if (h == null) {
    const lv = range[0] + Math.floor(r * (range[1] - range[0] + 1));
    h = lv * LEVEL_H + 0.6;
    // footprint-aware: tiny footprints are rarely tall; huge ones are halls
    if (Math.abs(area) < 40) h = Math.min(h, 2 * LEVEL_H + 0.6);
  }
  h = Math.max(2.6, Math.min(300, h));
  const mh = Math.max(0, num(t.min_height) ?? (num(t['building:min_level']) ?? 0) * LEVEL_H);
  const [i, j] = tileOf(cx, cy);
  tile(i, j).buildings.push({ h: Math.round(h * 10) / 10, mh: mh ? Math.round(mh * 10) / 10 : undefined, c: t['building:colour'] ?? t.colour ?? undefined, k: ['temple', 'mosque', 'church', 'gurudwara', 'cathedral'].includes(t.building) || t.amenity === 'place_of_worship' ? 1 : t.building === 'construction' ? 2 : undefined, r: Math.round(r * 100), p: enc(ring, i, j) });
  nb++;
}
console.log(`buildings: ${nb}`);

// ------------------------------------------------------------------ areas (water, parks, forest…) incl. multipolygons
function areaKind(t) {
  if (t.natural === 'water' || t.waterway === 'riverbank' || t.water) return 'water';
  if (t.natural === 'wood' || t.landuse === 'forest' || t.leisure === 'nature_reserve') return 'forest';
  if (t.natural === 'scrub' || t.natural === 'wetland') return 'scrub';
  if (t.natural === 'sand') return 'sand';
  if (t.leisure === 'pitch' || t.leisure === 'stadium') return 'pitch';
  if (t.leisure === 'golf_course') return 'golf';
  if (t.landuse === 'cemetery') return 'cemetery';
  if (t.landuse === 'farmland' || t.landuse === 'meadow') return 'farmland';
  if (t.leisure === 'park' || t.leisure === 'garden' || t.landuse === 'grass' || t.landuse === 'recreation_ground' || t.landuse === 'village_green') return 'park';
  return null;
}
const AREA_KINDS = ['water', 'park', 'forest', 'scrub', 'sand', 'pitch', 'golf', 'cemetery', 'farmland'];
const bigAreas = [];
function emitArea(kind, outer, holes, id) {
  outer = simplify(outer, 0.8);
  if (outer.length < 4) return;
  let cx = 0;
  let cy = 0;
  let area = 0;
  for (let k = 0; k < outer.length - 1; k++) {
    cx += outer[k].x;
    cy += outer[k].y;
    area += outer[k].x * outer[k + 1].y - outer[k + 1].x * outer[k].y;
  }
  area = Math.abs(area / 2);
  if (area < 30) return;
  cx /= outer.length - 1;
  cy /= outer.length - 1;
  // very large areas go to the base layer (always loaded); the rest live in their tile
  if (area > 400_000) {
    bigAreas.push({ k: AREA_KINDS.indexOf(kind), p: enc(simplify(outer, 3), 0, 0), h: holes.map((h) => enc(simplify(h, 3), 0, 0)), id });
    return;
  }
  const [i, j] = tileOf(cx, cy);
  tile(i, j).areas.push({ k: AREA_KINDS.indexOf(kind), p: enc(outer, i, j), h: holes.map((h) => enc(simplify(h, 0.8), i, j)) });
}
for (const w of ways.values()) {
  const t = w.tags ?? {};
  const kind = areaKind(t);
  if (!kind || t.highway || t.building || !w.geometry || w.geometry.length < 4) continue;
  const g0 = w.geometry[0];
  const gl = w.geometry[w.geometry.length - 1];
  if (!g0 || !gl || g0.lat !== gl.lat || g0.lon !== gl.lon) continue; // not closed
  if (!w.geometry.some((g) => g && inBbox(g.lat, g.lon))) continue;
  emitArea(kind, w.geometry.filter(Boolean).map((g) => ({ x: toLocal(g.lat, g.lon)[0], y: toLocal(g.lat, g.lon)[1] })), [], w.id);
}
/** join way members into closed rings by matching endpoints */
function assembleRings(members) {
  const segs = members.filter((m) => m.geometry?.length >= 2).map((m) => m.geometry.filter(Boolean).map((g) => [g.lat, g.lon]));
  const rings = [];
  const key = (p) => `${p[0]},${p[1]}`;
  while (segs.length) {
    let ring = segs.shift();
    let guard = 0;
    while (key(ring[0]) !== key(ring[ring.length - 1]) && guard++ < 10000) {
      const end = key(ring[ring.length - 1]);
      const k = segs.findIndex((s) => key(s[0]) === end || key(s[s.length - 1]) === end);
      if (k < 0) break;
      const s = segs.splice(k, 1)[0];
      ring = ring.concat(key(s[0]) === end ? s.slice(1) : s.reverse().slice(1));
    }
    if (ring.length >= 4 && key(ring[0]) === key(ring[ring.length - 1])) rings.push(ring);
  }
  return rings;
}
for (const rel of relations.values()) {
  const t = rel.tags ?? {};
  const kind = areaKind(t);
  if (!kind || t.type !== 'multipolygon' || !rel.members) continue;
  const outer = assembleRings(rel.members.filter((m) => m.type === 'way' && m.role !== 'inner'));
  const inner = assembleRings(rel.members.filter((m) => m.type === 'way' && m.role === 'inner'));
  const loc = (ring) => ring.map(([lat, lon]) => ({ x: toLocal(lat, lon)[0], y: toLocal(lat, lon)[1] }));
  for (const o of outer) {
    if (!o.some(([lat, lon]) => inBbox(lat, lon))) continue;
    // assign holes whose first point lies inside this outer ring
    const ol = loc(o);
    const holes = inner.map(loc).filter((h) => pointInRing(h[0], ol));
    emitArea(kind, ol, holes, rel.id);
  }
}
function pointInRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
// waterway lines (rivers, canals, drains)
for (const w of ways.values()) {
  const t = w.tags ?? {};
  if (!['river', 'canal', 'drain', 'stream'].includes(t.waterway) || !w.geometry) continue;
  if (!w.geometry.some((g) => g && inBbox(g.lat, g.lon))) continue;
  const pts = simplify(w.geometry.filter(Boolean).map((g) => ({ x: toLocal(g.lat, g.lon)[0], y: toLocal(g.lat, g.lon)[1] })), 1);
  const width = num(t.width) ?? { river: 40, canal: 12, drain: 4, stream: 3 }[t.waterway];
  if (t.tunnel) continue;
  for (const piece of splitByTile(pts)) tile(piece.i, piece.j).waterways.push({ w: width, p: enc(piece.pts, piece.i, piece.j) });
}

// ------------------------------------------------------------------ base layer (overview)
const baseRoads = [];
for (const r of roadWays) {
  const c = baseClass(r.cls);
  if (!['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].includes(c)) continue;
  baseRoads.push({ c: CLASSES.indexOf(r.cls), b: r.bridge ? 1 : 0, p: enc(simplify(r.pts.map((p) => ({ x: p.x, y: p.y })), 4), 0, 0) });
}
const baseRails = railWays.filter((r) => r.kind !== 'rail' || true).map((r) => ({ k: ['subway', 'light_rail', 'rail', 'monorail'].indexOf(r.kind), b: r.bridge ? 1 : r.tunnel ? 2 : 0, ln: r.line, p: enc(simplify(r.pts.map((p) => ({ x: p.x, y: p.y })), 3), 0, 0) }));
// One station, one marker. OSM maps a metro station as a station node plus stop positions
// and platforms per line (and interchanges once per line), so the raw count is ~3× too high.
// Merge points with the same normalised name within 450 m, unnamed ones within 120 m;
// the merged marker sits at the centroid and keeps the "most metro" kind.
const stationKey = (idx) =>
  (idx >= 0 && names[idx] ? names[idx] : '')
    .toLowerCase()
    .replace(/\b(metro|railway|rail|station|stn|junction|jn|interchange|platform \w+|\(.*?\))\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const rawStations = [];
for (const tl of tiles.values()) for (const s of tl.stations) rawStations.push({ x: s[0] + tl.i * TILE * 10, y: s[1] + tl.j * TILE * 10, name: s[2], kind: s[3], key: stationKey(s[2]) });
const merged = [];
for (const s of rawStations) {
  const near = merged.find((m) => (s.key ? m.key === s.key && Math.hypot(m.x - s.x, m.y - s.y) < 4500 : !m.key && Math.hypot(m.x - s.x, m.y - s.y) < 1200));
  if (near) {
    near.n++;
    near.sx += s.x;
    near.sy += s.y;
    near.x = near.sx / near.n;
    near.y = near.sy / near.n;
    if (s.kind === 1 || near.kind === 0) near.kind = s.kind;
  } else merged.push({ ...s, n: 1, sx: s.x, sy: s.y });
}
const baseStations = merged.map((m) => [Math.round(m.x), Math.round(m.y), m.name, m.kind]);
// tiles carry the merged stations too (3D signs), each in the tile its centroid falls in
for (const tl of tiles.values()) tl.stations = [];
for (const s of baseStations) {
  const i = Math.floor(s[0] / (TILE * 10));
  const j = Math.floor(s[1] / (TILE * 10));
  tiles.get(tileKey(i, j))?.stations.push([s[0] - i * TILE * 10, s[1] - j * TILE * 10, s[2], s[3]]);
}

// ------------------------------------------------------------------ write
if (existsSync(out)) await rm(out, { recursive: true });
await mkdir(join(out, 'tiles'), { recursive: true });
const gz = (obj) => gzipSync(Buffer.from(JSON.stringify(obj)), { level: 9 });
let tileBytes = 0;
const index = [];
for (const tl of tiles.values()) {
  const empty = Object.entries(tl).every(([k, v]) => k === 'i' || k === 'j' || (Array.isArray(v) && !v.length));
  if (empty) continue;
  const buf = gz({ v: 1, ...tl });
  tileBytes += buf.length;
  index.push([tl.i, tl.j, buf.length, tl.roads.length, tl.buildings.length]);
  await writeFile(join(out, 'tiles', `${tl.i}_${tl.j}.json.gz`), buf);
}
const graphBuf = gz({ v: 1, unit: { xy: 'dm', z: 'cm', len: 'dm', w: 'dm', spd: 'km/h' }, classes: CLASSES, names, flags: NODE_FLAG, nodes: { x: delta(G.x), y: delta(G.y), z: delta(G.z), f: G.f }, edges: E, geom: delta3(geom) });
await writeFile(join(out, 'graph.json.gz'), graphBuf);
const baseBuf = gz({ v: 1, classes: CLASSES, areaKinds: AREA_KINDS, roads: baseRoads, rails: baseRails, areas: bigAreas, stations: baseStations, names });
await writeFile(join(out, 'base.json.gz'), baseBuf);
const spawn = toLocal(region.spawn.lat, region.spawn.lon);
const bboxLocal = [...toLocal(clipBbox[2], clipBbox[1]), ...toLocal(clipBbox[0], clipBbox[3])]; // minX, minY, maxX, maxY
const world = {
  v: 1,
  id: regionName,
  name: region.name,
  description: region.description,
  origin: { lat: LAT0, lon: LON0 },
  bbox: { latlon: clipBbox, local: bboxLocal.map((v) => Math.round(v)) },
  drivingSide: region.drivingSide,
  tileSize: TILE,
  tiles: index,
  spawn: { name: region.spawn.name, x: Math.round(spawn[0] * 10) / 10, y: Math.round(spawn[1] * 10) / 10 },
  lines: lineInfo,
  areaKinds: AREA_KINDS,
  classes: CLASSES,
  stats: {
    roadsKm: Math.round(roadWays.reduce((a, r) => a + r.pts.reduce((s, p, k) => (k ? s + Math.hypot(p.x - r.pts[k - 1].x, p.y - r.pts[k - 1].y) : 0), 0), 0) / 1000),
    graphNodes: G.x.length,
    graphEdges: E.a.length,
    buildings: nb,
    signals: [...tiles.values()].reduce((a, t) => a + t.signals.length, 0),
    lamps: osmLamps + procLamps,
    lampsMapped: osmLamps,
    trees: [...tiles.values()].reduce((a, t) => a + t.trees.length, 0),
    flyoverWays: roadWays.filter((r) => r.bridge).length,
    metroStations: baseStations.filter((s) => s[3] > 0).length,
    railStations: baseStations.filter((s) => s[3] === 0).length,
    sizeMB: Math.round(((tileBytes + graphBuf.length + baseBuf.length) / 1e6) * 10) / 10,
  },
  osmTimestamp: osmBase,
  attribution: 'Map data © OpenStreetMap contributors, ODbL 1.0 — https://www.openstreetmap.org/copyright',
  compiledAt: new Date().toISOString(),
};
await writeFile(join(out, 'world.json'), JSON.stringify(world, null, 1));
console.log(`wrote ${index.length} tiles (${(tileBytes / 1e6).toFixed(1)} MB), graph ${(graphBuf.length / 1e6).toFixed(1)} MB, base ${(baseBuf.length / 1e6).toFixed(1)} MB → ${out}`);
console.log(JSON.stringify(world.stats));
