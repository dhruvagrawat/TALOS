import * as THREE from 'three';
import { fetchGz, decodePts } from './decode.js';
import { OsmGraph } from './graph.js';
import { SignalSystem } from './signals.js';
import { buildTile, segDist, inFlatRing } from './builder.js';
import { materials, setNight, AREA_COLORS } from './materials.js';

/**
 * A real city streamed around the car.
 *
 *  - world.json      index of tiles, spawn, metro lines, stats
 *  - graph.json.gz   routing graph (always loaded: ~1–3 MB for Delhi)
 *  - base.json.gz    overview layer (major roads, rails, big parks and water)
 *  - tiles/i_j.json.gz  full detail per 512 m tile, loaded within `radius`
 *
 * Queries for the simulator: groundAt (road deck under a point, picking the
 * level nearest the car's current height, so flyovers and underpasses work),
 * occluded (line of sight blocked by buildings), headsNear (signal heads with
 * their current colour), barrierAt (did the car leave a raised deck?).
 */
export class OsmWorld {
  constructor({ scene, url, radius = 1100, onTile }) {
    this.scene = scene;
    this.url = url.replace(/\/$/, '');
    this.radius = radius;
    this.onTile = onTile ?? (() => {});
    this.tiles = new Map(); // key -> {state, data, built}
    this.group = new THREE.Group();
    this.group.name = 'osm-world';
    scene.add(this.group);
    this.queue = [];
    this.loading = 0;
    this.maxParallel = 4;
    this.headsCache = [];
  }

  async load(onProgress = () => {}) {
    onProgress('world index', 0.05);
    this.meta = await (await fetch(`${this.url}/world.json`)).json();
    this.T = this.meta.tileSize;
    this.tileIndex = new Map(this.meta.tiles.map(([i, j, bytes]) => [`${i}_${j}`, { i, j, bytes }]));
    onProgress('road graph', 0.15);
    const [graphJson, base] = await Promise.all([fetchGz(`${this.url}/graph.json.gz`), fetchGz(`${this.url}/base.json.gz`)]);
    onProgress('routing index', 0.6);
    this.graph = new OsmGraph(graphJson, { drivingSide: this.meta.drivingSide });
    this.signals = new SignalSystem(this.graph);
    this.base = base;
    this.names = base.names ?? [];
    this.#buildBase();
    onProgress('ready', 1);
    return this;
  }

  // ---------------------------------------------------------------- projection
  toLatLon(x, y) {
    const { lat, lon } = this.meta.origin;
    const mLon = 111320 * Math.cos((lat * Math.PI) / 180);
    return { lat: lat - y / 111320, lon: lon + x / mLon };
  }
  fromLatLon(la, lo) {
    const { lat, lon } = this.meta.origin;
    const mLon = 111320 * Math.cos((lat * Math.PI) / 180);
    return { x: (lo - lon) * mLon, y: -(la - lat) * 111320 };
  }

  /** a good place to start: a decent road near the region's spawn point, in a legal direction */
  findSpawn(x = this.meta.spawn.x, y = this.meta.spawn.y) {
    const g = this.graph;
    let best = null;
    for (const k of g.edgesNear(x, y, 220)) {
      for (const rev of [false, true]) {
        if (!(g.dir[k] & (rev ? 2 : 1))) continue;
        const p = g.projectOnEdge(k, x, y, rev);
        const rank = g.rank(k);
        if (rank > 6 || g.br[k] || g.len[k] < 40) continue;
        const t = p.s / (p.length || 1);
        const score = p.d + 40 * Math.max(0, rank - 4) + (t < 0.15 || t > 0.85 ? 30 : 0);
        if (!best || score < best.score) best = { k, rev, ...p, score };
      }
    }
    if (!best) return null;
    // sit in the lane, not on the centre line
    const off = g.laneOffset(best.k, best.rev);
    const h = best.heading;
    return { x: best.x + Math.sin(h) * off, y: best.y - Math.cos(h) * off, yaw: h, z: best.z, edge: best.k, rev: best.rev };
  }

  // ---------------------------------------------------------------- base layer (overview beyond the loaded tiles)
  #buildBase() {
    const T = this.T;
    const b = this.base;
    const kinds = b.areaKinds;
    // Subdivided (2 km cells) and pushed back in depth: two 80 km triangles clipped by the near
    // plane lose so much depth precision that the plane can win against roads 0.35 m above it.
    const far = new THREE.Mesh(
      new THREE.PlaneGeometry(80000, 80000, 40, 40).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x8f8775, roughness: 1, polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 16 }),
    );
    far.renderOrder = -1;
    far.position.y = -0.35;
    far.receiveShadow = false;
    this.group.add(far);
    const areaPos = [];
    const areaCol = [];
    const c = new THREE.Color();
    for (const a of b.areas) {
      const outer = decodePts(a.p, 0, 0, T, false);
      if (outer.length < 4) continue;
      const holes = (a.h ?? []).map((h) => decodePts(h, 0, 0, T, false)).filter((h) => h.length >= 4);
      let tris;
      try {
        tris = THREE.ShapeUtils.triangulateShape(outer.map((p) => new THREE.Vector2(p.x, p.y)), holes.map((h) => h.map((p) => new THREE.Vector2(p.x, p.y))));
      } catch {
        continue;
      }
      const all = outer.concat(...holes);
      c.setHex(AREA_COLORS[kinds[a.k]] ?? 0x7c9a4e);
      const y = kinds[a.k] === 'water' ? -0.18 : -0.25;
      for (const t of tris)
        for (const q of [t[0], t[2], t[1]]) {
          areaPos.push(all[q].x, y, all[q].y);
          areaCol.push(c.r, c.g, c.b);
        }
    }
    if (areaPos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(areaPos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(areaCol, 3));
      g.computeVertexNormals();
      // base layers sit just under the streamed tiles; push them back in depth so they never poke through
      this.group.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 12 })));
    }
    // major roads as flat strips (hidden under the detailed ground where tiles are loaded)
    const pos = [];
    const idx = [];
    const roadW = [14, 12, 10, 8, 7];
    this.baseRoads = [];
    for (const r of b.roads) {
      const pts = decodePts(r.p, 0, 0, T, false);
      const cls = b.classes[r.c].replace('_link', '');
      const w = roadW[['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].indexOf(cls)] ?? 6;
      this.baseRoads.push({ pts, rank: ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].indexOf(cls), b: r.b });
      for (let k = 0; k < pts.length; k++) {
        const a = pts[Math.max(0, k - 1)];
        const bb = pts[Math.min(pts.length - 1, k + 1)];
        const L = Math.hypot(bb.x - a.x, bb.y - a.y) || 1;
        const nx = ((bb.y - a.y) / L) * (w / 2);
        const ny = (-(bb.x - a.x) / L) * (w / 2);
        const base = pos.length / 3;
        pos.push(pts[k].x + nx, -0.12, pts[k].y + ny, pts[k].x - nx, -0.12, pts[k].y - ny);
        if (k) idx.push(base - 2, base - 1, base, base - 1, base + 1, base);
      }
    }
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x55565a, roughness: 0.95, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8 }));
      this.group.add(mesh);
    }
    this.baseRails = b.rails.map((r) => ({ pts: decodePts(r.p, 0, 0, T, false), k: r.k, b: r.b, ln: r.ln }));
    this.baseStations = b.stations.map(([x, y, n, m]) => ({ x: x / 10, y: y / 10, name: this.names[n] ?? '', metro: m }));
  }

  // ---------------------------------------------------------------- streaming
  update(cx, cy) {
    const T = this.T;
    const R = this.radius;
    const i0 = Math.floor((cx - R) / T), i1 = Math.floor((cx + R) / T);
    const j0 = Math.floor((cy - R) / T), j1 = Math.floor((cy + R) / T);
    const want = [];
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const key = `${i}_${j}`;
        if (!this.tileIndex.has(key)) continue;
        const d = Math.hypot((i + 0.5) * T - cx, (j + 0.5) * T - cy);
        if (d > R + T * 0.7) continue;
        if (!this.tiles.has(key)) want.push({ key, i, j, d });
      }
    want.sort((a, b) => a.d - b.d);
    for (const w of want) {
      if (this.loading >= this.maxParallel) break;
      this.#loadTile(w);
    }
    // unload far tiles
    for (const [key, t] of this.tiles) {
      if (t.state !== 'ready') continue;
      const d = Math.hypot((t.i + 0.5) * T - cx, (t.j + 0.5) * T - cy);
      if (d > R + T * 1.6) {
        this.group.remove(t.built.group);
        t.built.dispose();
        this.tiles.delete(key);
      }
    }
  }

  /**
   * Asphalt plates for the junctions of a tile: where road ribbons meet at an angle they leave
   * wedge-shaped gaps (and at big crossings an empty square); a disc as wide as the widest road
   * meeting there fills them. Bucketed by tile once, on first use.
   */
  junctionsIn(key) {
    if (!this._junctions) {
      const g = this.graph;
      const T = this.T;
      const map = new Map();
      for (let v = 0; v < g.n; v++) {
        const inc = g.incident(v);
        if (inc.length < 2) continue;
        let r = 0;
        let rank = 9;
        for (const k of inc) {
          r = Math.max(r, g.w[k] / 2);
          rank = Math.min(rank, g.rank(k));
        }
        const x = g.nx[v];
        const y = g.ny[v];
        const tk = `${Math.floor(x / T)}_${Math.floor(y / T)}`;
        if (!map.has(tk)) map.set(tk, []);
        map.get(tk).push({ x, y, z: g.nz[v], r: Math.max(2, r * 1.05), rank, deg: inc.length });
      }
      this._junctions = map;
    }
    return this._junctions.get(key) ?? [];
  }

  async #loadTile({ key, i, j }) {
    const entry = { state: 'loading', i, j };
    this.tiles.set(key, entry);
    this.loading++;
    try {
      const data = await fetchGz(`${this.url}/tiles/${key}.json.gz`);
      // build on the next animation frame so one frame never builds more than one tile
      await new Promise((r) => requestAnimationFrame(r));
      if (this.tiles.get(key) !== entry) return; // unloaded meanwhile
      entry.built = buildTile(data, this.meta, { names: this.names, junctions: this.junctionsIn(key) });
      entry.state = 'ready';
      this.group.add(entry.built.group);
      this.onTile(key, entry.built);
    } catch (err) {
      entry.state = 'error';
      entry.error = err;
      console.warn(`tile ${key}:`, err);
      setTimeout(() => this.tiles.get(key) === entry && this.tiles.delete(key), 8000); // retry later
    } finally {
      this.loading--;
    }
  }

  get readyCount() {
    let n = 0;
    for (const t of this.tiles.values()) if (t.state === 'ready') n++;
    return n;
  }
  /** fraction of wanted tiles around (x, y) that are ready (for the loading screen) */
  readiness(x, y, r = 600) {
    let want = 0;
    let ready = 0;
    const T = this.T;
    for (const [key, info] of this.tileIndex) {
      const d = Math.hypot((info.i + 0.5) * T - x, (info.j + 0.5) * T - y);
      if (d > r) continue;
      want++;
      if (this.tiles.get(key)?.state === 'ready') ready++;
    }
    return want ? ready / want : 1;
  }

  #tilesAround(x, y, r) {
    const T = this.T;
    const out = [];
    for (let i = Math.floor((x - r) / T); i <= Math.floor((x + r) / T); i++)
      for (let j = Math.floor((y - r) / T); j <= Math.floor((y + r) / T); j++) {
        const t = this.tiles.get(`${i}_${j}`);
        if (t?.state === 'ready') out.push(t.built);
      }
    return out;
  }

  /**
   * Height of the drivable surface under (x, y) for a vehicle currently at zHint.
   * Returns {z, onRoad, seg, tileLoaded}.
   */
  groundAt(x, y, zHint = 0) {
    let best = null;
    let tileLoaded = false;
    for (const t of this.#tilesAround(x, y, 20)) {
      tileLoaded = true;
      for (const s of t.roadSegs) {
        if (x < Math.min(s.ax, s.bx) - s.hw - 1 || x > Math.max(s.ax, s.bx) + s.hw + 1 || y < Math.min(s.ay, s.by) - s.hw - 1 || y > Math.max(s.ay, s.by) + s.hw + 1) continue;
        const dx = s.bx - s.ax, dy = s.by - s.ay;
        const L2 = dx * dx + dy * dy || 1e-9;
        const tt = Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / L2));
        const d = Math.hypot(s.ax + dx * tt - x, s.ay + dy * tt - y);
        if (d > s.hw + 0.6) continue;
        const z = s.az + (s.bz - s.az) * tt;
        const dz = Math.abs(z - zHint);
        // prefer the level nearest the car; ties go to the nearer centre line
        const score = dz * 10 + d * 0.1;
        if (!best || score < best.score) best = { score, z, seg: s, d };
      }
    }
    if (!best) return { z: 0, onRoad: false, tileLoaded };
    // a deck far above or below the car is not "under" it (e.g. driving under a flyover)
    if (Math.abs(best.z - zHint) > 2.5) return { z: zHint > 2.5 ? best.z : 0, onRoad: zHint > 2.5, seg: best.seg, tileLoaded, levelMismatch: true };
    return { z: best.z, onRoad: true, seg: best.seg, tileLoaded };
  }

  /** true when the straight line between two points passes through a building (2-D, ground level) */
  occluded(ax, ay, bx, by) {
    const L = Math.hypot(bx - ax, by - ay);
    if (L < 2) return false;
    const n = Math.ceil(L / 4);
    for (const t of this.#tilesAround((ax + bx) / 2, (ay + by) / 2, L / 2 + 10)) {
      const grid = t.fpGrid;
      const seen = new Set();
      for (let q = 1; q < n; q++) {
        const x = ax + ((bx - ax) * q) / n;
        const y = ay + ((by - ay) * q) / n;
        const a = Math.floor((x - grid.ox) / grid.C), b = Math.floor((y - grid.oy) / grid.C);
        if (a < 0 || b < 0 || a >= grid.n || b >= grid.n) continue;
        for (const k of grid.cells[b * grid.n + a]) {
          const f = grid.footprints[k];
          if (f.z0 > 2) continue; // raised (e.g. building on stilts)
          if (x < f.minX || x > f.maxX || y < f.minY || y > f.maxY) continue;
          if (seen.has(k) && !inFlatRing(x, y, f.ring)) continue;
          seen.add(k);
          if (inFlatRing(x, y, f.ring)) return true;
        }
      }
    }
    return false;
  }

  /** is (x, y) inside a building footprint (ground level)? */
  insideBuilding(x, y) {
    for (const t of this.#tilesAround(x, y, 5)) {
      const grid = t.fpGrid;
      const a = Math.floor((x - grid.ox) / grid.C), b = Math.floor((y - grid.oy) / grid.C);
      if (a < 0 || b < 0 || a >= grid.n || b >= grid.n) continue;
      for (const k of grid.cells[b * grid.n + a]) {
        const f = grid.footprints[k];
        if (f.z0 > 2 || x < f.minX || x > f.maxX || y < f.minY || y > f.maxY) continue;
        if (inFlatRing(x, y, f.ring)) return true;
      }
    }
    return false;
  }

  /** refresh signal colours on all loaded tiles */
  updateSignals(t) {
    for (const tl of this.tiles.values()) if (tl.state === 'ready') tl.built.setHeadStates((h) => this.signals.headState(h, t));
  }

  /** signal heads near a point, with state (for the simulated camera detector) */
  headsNear(x, y, r = 120) {
    const out = [];
    for (const t of this.#tilesAround(x, y, r))
      for (const h of t.heads) if (Math.abs(h.x - x) < r && Math.abs(h.y - y) < r) out.push(h);
    return out;
  }

  /** nearest road info for the HUD (name, class, speed limit, lanes) */
  roadInfo(pose) {
    const loc = this.graph.locate(pose, { maxDist: 25, z: pose.z });
    if (!loc) return null;
    const g = this.graph;
    return { name: g.name(loc.k), cls: g.className(loc.k), limitKmh: Math.round(g.spd[loc.k] * 3.6), lanes: g.lanes(loc.k, loc.rev), oneway: g.isOneway(loc.k), bridge: g.br[loc.k] === 1, tunnel: g.br[loc.k] === 2, edge: loc.k, rev: loc.rev, d: loc.d };
  }

  setNight(n) {
    setNight(n);
  }

  get materials() {
    return materials();
  }
}

export { segDist };
