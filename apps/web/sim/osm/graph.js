import { Path } from '../../../../packages/autopilot/src/index.js';
import { cumsum, undelta } from './decode.js';

/**
 * The routing graph of a real city (from tools/osm/compile.mjs): junctions,
 * directed edges with geometry, lanes, speed limits and elevation.
 *
 * Routes are planned by travel time (A* with an admissible straight-line
 * heuristic) and turned into a lane-centre Path for the planner: offset to the
 * correct lane for the driving side (Delhi: left), with smoothed corners,
 * stop lines at traffic signals, crosswalk events, per-edge speed limits and
 * turn-by-turn manoeuvres.
 */
export const FLAG = { SIGNAL: 1, CROSSING: 2, STOP: 4, GIVE_WAY: 8, CAMERA: 16 };
const RANK = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, unclassified: 5, residential: 6, road: 6, living_street: 7, service: 8 };

export class OsmGraph {
  constructor(json, { drivingSide = 'left', laneWidth = 3.2 } = {}) {
    this.side = drivingSide === 'left' ? 1 : -1; // +1: keep left
    this.laneWidth = laneWidth;
    this.classes = json.classes;
    this.names = json.names;
    const n = json.nodes.f.length;
    this.n = n;
    this.nx = cumsum(json.nodes.x).map((v) => v / 10);
    this.ny = cumsum(json.nodes.y).map((v) => v / 10);
    this.nz = cumsum(json.nodes.z).map((v) => v / 100);
    this.nf = Uint8Array.from(json.nodes.f);
    const E = json.edges;
    this.m = E.a.length;
    this.ea = Int32Array.from(E.a);
    this.eb = Int32Array.from(E.b);
    this.dir = Uint8Array.from(E.dir);
    this.len = Float64Array.from(E.len, (v) => v / 10);
    this.spd = Float64Array.from(E.spd, (v) => v / 3.6);
    this.cls = Uint8Array.from(E.cls);
    this.lf = Uint8Array.from(E.lf);
    this.lb = Uint8Array.from(E.lb);
    this.w = Float64Array.from(E.w, (v) => v / 10);
    this.nm = Int32Array.from(E.nm);
    this.br = Uint8Array.from(E.br);
    this.g0 = Int32Array.from(E.g0);
    this.gn = Int32Array.from(E.gn);
    const g = undelta(json.geom, 3);
    this.geom = new Float64Array(g.length);
    for (let k = 0; k < g.length; k += 3) {
      this.geom[k] = g[k] / 10;
      this.geom[k + 1] = g[k + 1] / 10;
      this.geom[k + 2] = g[k + 2] / 100;
    }
    // directed adjacency (CSR): out-edges per node
    const deg = new Int32Array(n + 1);
    for (let k = 0; k < this.m; k++) {
      if (this.dir[k] & 1) deg[this.ea[k] + 1]++;
      if (this.dir[k] & 2) deg[this.eb[k] + 1]++;
    }
    for (let i = 0; i < n; i++) deg[i + 1] += deg[i];
    this.outStart = deg;
    const fill = deg.slice(0, n);
    this.outEdge = new Int32Array(deg[n]);
    this.outRev = new Uint8Array(deg[n]);
    for (let k = 0; k < this.m; k++) {
      if (this.dir[k] & 1) {
        this.outEdge[fill[this.ea[k]]] = k;
        this.outRev[fill[this.ea[k]]++] = 0;
      }
      if (this.dir[k] & 2) {
        this.outEdge[fill[this.eb[k]]] = k;
        this.outRev[fill[this.eb[k]]++] = 1;
      }
    }
    // undirected degree (junction detection) and the best road class meeting at each node
    this.udeg = new Uint8Array(n);
    this.bestRank = new Uint8Array(n).fill(255);
    for (let k = 0; k < this.m; k++) {
      for (const v of [this.ea[k], this.eb[k]]) {
        this.udeg[v] = Math.min(255, this.udeg[v] + 1);
        this.bestRank[v] = Math.min(this.bestRank[v], this.rank(k));
      }
    }
    // a loop, not Math.max(...spd): spreading 466 k edges overflows the call stack
    let maxSpeed = 0;
    for (let k = 0; k < this.m; k++) if (this.spd[k] > maxSpeed) maxSpeed = this.spd[k];
    this.maxSpeed = maxSpeed;
    this.#buildIndex();
  }

  /** all edges touching a node (either direction, regardless of one-way) */
  incident(node) {
    if (!this._inc) {
      const lists = Array.from({ length: this.n }, () => []);
      for (let k = 0; k < this.m; k++) {
        lists[this.ea[k]].push(k);
        if (this.eb[k] !== this.ea[k]) lists[this.eb[k]].push(k);
      }
      this._inc = lists;
    }
    return this._inc[node];
  }
  /** unit direction of travel along edge k when arriving at `node` (one of its ends) */
  endDirection(k, node) {
    const rev = node === this.ea[k];
    const pts = this.points(k, rev);
    const a = pts[Math.max(0, pts.length - 2)];
    const b = pts[pts.length - 1];
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return [(b.x - a.x) / L, (b.y - a.y) / L];
  }
  rank(k) {
    return RANK[this.classes[this.cls[k]].replace('_link', '')] ?? 6;
  }
  className(k) {
    return this.classes[this.cls[k]];
  }
  name(k) {
    return this.nm[k] >= 0 ? this.names[this.nm[k]] : null;
  }
  isOneway(k) {
    return this.dir[k] !== 3;
  }
  /** lanes in the direction of travel */
  lanes(k, rev) {
    return rev ? this.lb[k] : this.lf[k];
  }
  to(k, rev) {
    return rev ? this.ea[k] : this.eb[k];
  }
  from(k, rev) {
    return rev ? this.eb[k] : this.ea[k];
  }

  /** polyline of an edge in travel direction, endpoints included: [{x, y, z}] */
  points(k, rev = false) {
    const out = [{ x: this.nx[this.ea[k]], y: this.ny[this.ea[k]], z: this.nz[this.ea[k]] }];
    const g0 = this.g0[k] * 3;
    for (let q = 0; q < this.gn[k]; q++) out.push({ x: this.geom[g0 + q * 3], y: this.geom[g0 + q * 3 + 1], z: this.geom[g0 + q * 3 + 2] });
    out.push({ x: this.nx[this.eb[k]], y: this.ny[this.eb[k]], z: this.nz[this.eb[k]] });
    return rev ? out.reverse() : out;
  }

  // -------------------------------------------------------------- spatial index (100 m cells)
  #buildIndex() {
    const C = 100;
    this.cell = C;
    this.grid = new Map();
    for (let k = 0; k < this.m; k++) {
      const pts = this.points(k);
      for (let q = 1; q < pts.length; q++) {
        const a = pts[q - 1];
        const b = pts[q];
        const i0 = Math.floor(Math.min(a.x, b.x) / C);
        const i1 = Math.floor(Math.max(a.x, b.x) / C);
        const j0 = Math.floor(Math.min(a.y, b.y) / C);
        const j1 = Math.floor(Math.max(a.y, b.y) / C);
        for (let i = i0; i <= i1; i++)
          for (let j = j0; j <= j1; j++) {
            const key = i * 100003 + j;
            let list = this.grid.get(key);
            if (!list) this.grid.set(key, (list = []));
            if (list[list.length - 1] !== k) list.push(k);
          }
      }
    }
  }

  /** edges with a segment within `r` metres of (x, y) */
  edgesNear(x, y, r = 50) {
    const C = this.cell;
    const out = new Set();
    for (let i = Math.floor((x - r) / C); i <= Math.floor((x + r) / C); i++)
      for (let j = Math.floor((y - r) / C); j <= Math.floor((y + r) / C); j++) for (const k of this.grid.get(i * 100003 + j) ?? []) out.add(k);
    return out;
  }

  /** project a point on an edge: {d, s (along travel), x, y, z, heading, seg} */
  projectOnEdge(k, x, y, rev = false) {
    const pts = this.points(k, rev);
    let best = { d: Infinity };
    let acc = 0;
    for (let q = 1; q < pts.length; q++) {
      const a = pts[q - 1];
      const b = pts[q];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const L2 = dx * dx + dy * dy || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / L2));
      const px = a.x + dx * t;
      const py = a.y + dy * t;
      const d = Math.hypot(x - px, y - py);
      if (d < best.d) best = { d, s: acc + Math.sqrt(L2) * t, x: px, y: py, z: a.z + (b.z - a.z) * t, heading: Math.atan2(dy, dx), seg: q - 1 };
      acc += Math.sqrt(L2);
    }
    best.length = acc;
    return best;
  }

  /**
   * The directed edge a vehicle at `pose` is driving on: close, aligned with the
   * heading, and — on multi-level roads (flyovers) — at the vehicle's height.
   */
  locate(pose, { maxDist = 30, z = null } = {}) {
    let best = null;
    for (const k of this.edgesNear(pose.x, pose.y, maxDist)) {
      for (const rev of [false, true]) {
        if (!(this.dir[k] & (rev ? 2 : 1))) continue;
        const p = this.projectOnEdge(k, pose.x, pose.y, rev);
        if (p.d > maxDist) continue;
        const align = Math.cos(p.heading - pose.yaw);
        if (align < 0.4) continue;
        const dz = z == null ? 0 : Math.abs(p.z - z);
        if (dz > 3) continue;
        const score = p.d + (1 - align) * 20 + dz * 4;
        if (!best || score < best.score) best = { k, rev, ...p, score };
      }
    }
    return best;
  }

  /** nearest edge to a point regardless of direction (destination picking) */
  nearestEdge(x, y, maxDist = 400) {
    let best = null;
    for (let r = 50; r <= maxDist && !best; r *= 2) {
      for (const k of this.edgesNear(x, y, r)) {
        const p = this.projectOnEdge(k, x, y);
        if (p.d <= r && (!best || p.d < best.d)) best = { k, ...p };
      }
    }
    return best;
  }

  // -------------------------------------------------------------- A* by travel time
  /**
   * @param start   node index
   * @param goals   Map<node, extraCost seconds> — reaching any goal ends the search
   * @param target  {x, y} for the heuristic
   * @param avoidFirst  [k, rev] edge that must not be taken first (no U-turn onto the reverse carriageway)
   * @returns {{nodes: number[], edges: [number, boolean][]}|null}
   */
  astar(start, goals, target, { avoidEdge = -1, maxExpand = 400000 } = {}) {
    const n = this.n;
    this._g ??= new Float64Array(n);
    this._came ??= new Int32Array(n);
    this._cameEdge ??= new Int32Array(n);
    this._seen ??= new Uint32Array(n);
    this._stamp = (this._stamp ?? 0) + 1;
    const stamp = this._stamp;
    const g = this._g;
    const came = this._came;
    const cameEdge = this._cameEdge;
    const seen = this._seen;
    const h = (v) => Math.hypot(this.nx[v] - target.x, this.ny[v] - target.y) / this.maxSpeed;
    const heap = new MinHeap();
    seen[start] = stamp;
    g[start] = 0;
    came[start] = -1;
    cameEdge[start] = -1;
    heap.push(start, h(start));
    let expanded = 0;
    let bestGoal = -1;
    let bestCost = Infinity;
    while (heap.size) {
      const [cur, f] = heap.pop();
      if (f >= bestCost) break;
      if (f > g[cur] + h(cur) + 1e-9) continue; // stale entry
      if (goals.has(cur)) {
        const total = g[cur] + goals.get(cur);
        if (total < bestCost) {
          bestCost = total;
          bestGoal = cur;
        }
      }
      if (++expanded > maxExpand) break;
      for (let q = this.outStart[cur]; q < this.outStart[cur + 1]; q++) {
        const k = this.outEdge[q];
        const rev = this.outRev[q] === 1;
        if (cur === start && k === avoidEdge) continue;
        const nxt = rev ? this.ea[k] : this.eb[k];
        // no U-turns back along the edge we just came from
        if (cameEdge[cur] === k) continue;
        // turn penalty: favour going straight, a little for turns
        let cost = this.len[k] / this.spd[k];
        if (cameEdge[cur] >= 0) {
          const hin = this.#headingAt(cameEdge[cur], came[cur] !== this.ea[cameEdge[cur]], true);
          const hout = this.#headingAt(k, rev, false);
          const turn = Math.abs(wrap(hout - hin));
          // U-turns (> 150°) are never planned: they need a turning circle the lane geometry doesn't have
          if (turn > 2.62) continue;
          cost += turn > 0.5 ? 3 + turn * 2 : 0;
          if (this.nf[cur] & FLAG.SIGNAL) cost += 15; // expected wait at a red light
        }
        const ng = g[cur] + cost;
        if (seen[nxt] !== stamp || ng < g[nxt]) {
          seen[nxt] = stamp;
          g[nxt] = ng;
          came[nxt] = cur;
          cameEdge[nxt] = k;
          heap.push(nxt, ng + h(nxt));
        }
      }
    }
    if (bestGoal < 0) return null;
    const nodes = [bestGoal];
    const edges = [];
    let v = bestGoal;
    while (came[v] >= 0) {
      const k = cameEdge[v];
      edges.unshift([k, this.eb[k] !== v]);
      v = came[v];
      nodes.unshift(v);
    }
    return { nodes, edges, cost: bestCost };
  }

  #headingAt(k, rev, atEnd) {
    const pts = this.points(k, rev);
    const [a, b] = atEnd ? [pts[pts.length - 2], pts[pts.length - 1]] : [pts[0], pts[1]];
    return Math.atan2(b.y - a.y, b.x - a.x);
  }

  /**
   * Plan from a vehicle pose to a target point.
   * @returns {{path: Path, edges: [number, boolean][], km: number, minutes: number}|null}
   */
  route(pose, target, { z = null } = {}) {
    const here = this.locate(pose, { z });
    const there = this.nearestEdge(target.x, target.y);
    if (!here || !there) return null;
    const goals = new Map();
    const goalInfo = new Map();
    // reach the destination edge from whichever end may drive along it to the target point
    if (this.dir[there.k] & 1) {
      goals.set(this.ea[there.k], there.s / this.spd[there.k]);
      goalInfo.set(this.ea[there.k], [there.k, false]);
    }
    if (this.dir[there.k] & 2) {
      const sRev = there.length - there.s;
      const node = this.eb[there.k];
      if (!goals.has(node) || sRev / this.spd[there.k] < goals.get(node)) {
        goals.set(node, sRev / this.spd[there.k]);
        goalInfo.set(node, [there.k, true]);
      }
    }
    let edges;
    // already on the destination edge, ahead of us
    const same = here.k === there.k && goalInfo.get(this.from(here.k, here.rev))?.[1] === here.rev;
    const ahead = same && this.projectOnEdge(here.k, target.x, target.y, here.rev).s > here.s + 5;
    if (ahead) edges = [[here.k, here.rev]];
    else {
      const start = this.to(here.k, here.rev);
      const res = this.astar(start, goals, target, { avoidEdge: here.k });
      if (!res) return null;
      edges = [[here.k, here.rev], ...res.edges, goalInfo.get(res.nodes[res.nodes.length - 1])];
    }
    const endS = this.projectOnEdge(edges[edges.length - 1][0], target.x, target.y, edges[edges.length - 1][1]).s;
    const path = this.buildPath(edges, { startS: here.s, endS, start: { x: pose.x, y: pose.y } });
    if (!path) return null;
    let seconds = 0;
    for (const [k] of edges) seconds += this.len[k] / this.spd[k];
    return { path, edges, km: path.length / 1000, minutes: seconds / 60 };
  }

  /** lateral offset of the chosen lane from the edge centre line, to the left of travel when positive */
  laneOffset(k, rev, laneFromInside = null) {
    const n = this.lanes(k, rev);
    const W = this.w[k];
    if (this.isOneway(k)) {
      const lw = W / Math.max(1, this.lf[k]);
      const i = laneFromInside ?? (n >= 3 ? 1 : 0);
      // lanes counted from the median side; the median is on the right in left-hand traffic
      return W / 2 - (n - 1 - Math.min(i, n - 1) + 0.5) * lw;
    }
    const total = this.lf[k] + this.lb[k];
    const lw = Math.min(this.laneWidth, W / Math.max(2, total));
    const i = laneFromInside ?? (n >= 3 ? 1 : 0);
    return (Math.min(i, n - 1) + 0.5) * lw;
  }

  /**
   * Lane-centre Path along directed edges.
   * startS / endS trim the first / last edge (metres along them).
   */
  buildPath(edges, { startS = 0, endS = null, start = null, lane = null } = {}) {
    const side = this.side;
    const pieces = [];
    edges.forEach(([k, rev], idx) => {
      let pts = this.points(k, rev);
      if (idx === 0 && startS > 0) pts = trimStart(pts, startS);
      if (idx === edges.length - 1 && endS != null) pts = trimEnd(pts, idx === 0 && startS > 0 ? endS - startS : endS);
      if (pts.length < 2) return;
      pieces.push({ k, rev, pts, off: this.laneOffset(k, rev, lane) * side, node: this.to(k, rev) });
    });
    if (!pieces.length) return null;
    void start;
    // 1. one continuous centre line (edges share their junction points), with each point's lane offset
    const centre = [];
    const offs = [];
    for (const pc of pieces) {
      pc.pts.forEach((q, i) => {
        if (centre.length && i === 0) return;
        centre.push(q);
        offs.push(pc.off);
      });
    }
    // 2. resample at 1.5 m so the offset taper and the smoothing act on distance, not on vertex count
    const res = [];
    const roff = [];
    for (let i = 0; i < centre.length; i++) {
      if (i === 0) {
        res.push({ ...centre[0] });
        roff.push(offs[0]);
        continue;
      }
      const a = centre[i - 1];
      const b = centre[i];
      const n = Math.max(1, Math.round(dist(a, b) / 1.5));
      for (let q = 1; q <= n; q++) {
        const t = q / n;
        res.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
        roff.push(offs[i]);
      }
    }
    if (res.length < 2) return null;
    // 3. taper lane changes over ~24 m (moving average of the offset profile)
    const W = 8;
    const sm = roff.map((_, i) => {
      let acc = 0;
      let c = 0;
      for (let q = Math.max(0, i - W); q <= Math.min(roff.length - 1, i + W); q++) {
        acc += roff[q];
        c++;
      }
      return acc / c;
    });
    // 4. smooth the centre line's sharp junction corners first, then offset it to the lane
    const smooth = smoothPath(res, { step: 1.5, passes: 40, resample: false });
    const lanePts = smooth.map((q, i) => {
      const a = smooth[Math.max(0, i - 2)];
      const b = smooth[Math.min(smooth.length - 1, i + 2)];
      const L = dist(a, b) || 1;
      const ux = (b.x - a.x) / L;
      const uy = (b.y - a.y) / L;
      return { x: q.x + uy * sm[i], y: q.y - ux * sm[i], z: q.z, cx: ux, cy: uy };
    });
    // 5. drop points that step backwards (inside of tight corners, where the offset curve loops)
    const fwd = [lanePts[0]];
    for (let i = 1; i < lanePts.length; i++) {
      const q = lanePts[i];
      const p = fwd[fwd.length - 1];
      if ((q.x - p.x) * q.cx + (q.y - p.y) * q.cy > 0.2) fwd.push(q);
    }
    if (fwd.length < 2) return null;
    const clean = smoothPath(fwd.map(({ x, y, z }) => ({ x, y, z })), { step: 1.5, passes: 6 });
    const path = new Path(clean);
    path.z = clean.map((q) => q.z ?? 0);
    path.edges = edges;
    path.route = pieces.map((q) => `e${q.k}${q.rev ? 'r' : ''}`);
    // events: signals (stop line 2 m before the signal node), crosswalks, junctions + turn manoeuvres
    path.events = [];
    path.maneuvers = [];
    let sCursor = 0;
    for (let p = 0; p < pieces.length; p++) {
      const { k, rev } = pieces[p];
      const node = pieces[p].node;
      const proj = path.project(this.nx[node], this.ny[node], undefined);
      const sNode = Math.max(sCursor, proj.s);
      sCursor = sNode;
      if (p === pieces.length - 1 && endS != null) break;
      const hin = Math.atan2(pieces[p].pts.at(-1).y - pieces[p].pts.at(-2).y, pieces[p].pts.at(-1).x - pieces[p].pts.at(-2).x);
      const f = this.nf[node];
      if (f & FLAG.SIGNAL) path.events.push({ type: 'intersection', kind: 'intersection', nodeId: `g${node}`, signal: true, s: Math.max(0, sNode - 2), approach: { x: Math.cos(hin), y: Math.sin(hin) }, node });
      else if (f & FLAG.CROSSING) path.events.push({ type: 'crosswalk', kind: 'crosswalk', nodeId: `g${node}`, signal: false, s: Math.max(0, sNode - 1), node });
      else if (this.udeg[node] >= 3) path.events.push({ type: 'intersection', kind: 'intersection', nodeId: `g${node}`, signal: false, s: Math.max(0, sNode - 3), approach: { x: Math.cos(hin), y: Math.sin(hin) }, node, minor: this.rank(k) > this.bestRank[node] });
      const nxt = pieces[p + 1];
      if (nxt && this.udeg[node] >= 3) {
        const hout = Math.atan2(nxt.pts[1].y - nxt.pts[0].y, nxt.pts[1].x - nxt.pts[0].x);
        const turn = wrap(hout - hin); // + = clockwise on the map (x east, y south) = right turn
        const a = Math.abs(turn);
        const type = a < 0.35 ? 'straight' : a > 2.6 ? 'uturn' : turn > 0 ? (a > 1.2 ? 'right' : 'slight-right') : a > 1.2 ? 'left' : 'slight-left';
        if (type !== 'straight' || this.nm[nxt.k] !== this.nm[k]) path.maneuvers.push({ s: sNode, type, name: this.name(nxt.k), node });
      }
    }
    path.events.sort((a, b) => a.s - b.s);
    // speed limits by edge
    path.speedLimits = [];
    sCursor = 0;
    for (let p = 0; p < pieces.length; p++) {
      const first = pieces[p].pts[0];
      const s = p === 0 ? 0 : Math.max(sCursor, path.project(first.x, first.y).s);
      sCursor = s;
      path.speedLimits.push({ s, limit: this.spd[pieces[p].k] });
    }
    path.speedLimitAt = (s) => {
      let lim = path.speedLimits[0]?.limit ?? 13.9;
      for (const e of path.speedLimits) if (e.s <= s) lim = e.limit;
      return lim;
    };
    path.zAt = (s) => {
      const i = path.indexAt(s);
      const seg = path.s[i + 1] - path.s[i];
      const t = seg > 0 ? (s - path.s[i]) / seg : 0;
      return path.z[i] + ((path.z[i + 1] ?? path.z[i]) - path.z[i]) * t;
    };
    return path;
  }

  /** a random onward edge from node (for NPC wandering): no U-turns, prefers straight and bigger roads */
  randomNext(node, fromEdge, rand, { allow = () => true } = {}) {
    const opts = [];
    let hin = null;
    if (fromEdge) hin = this.#headingAt(fromEdge[0], fromEdge[1], true);
    for (let q = this.outStart[node]; q < this.outStart[node + 1]; q++) {
      const k = this.outEdge[q];
      const rev = this.outRev[q] === 1;
      if (fromEdge && k === fromEdge[0]) continue;
      if (!allow(k, rev)) continue;
      const cls = this.className(k);
      if (cls === 'service' || cls === 'living_street') continue;
      let wgt = 1 + (8 - Math.min(8, this.rank(k)));
      if (hin != null) {
        const t = Math.abs(wrap(this.#headingAt(k, rev, false) - hin));
        if (t > 2.6) continue;
        wgt *= t < 0.4 ? 3 : 1;
      }
      opts.push([k, rev, wgt]);
    }
    if (!opts.length) return null;
    let x = rand() * opts.reduce((a, o) => a + o[2], 0);
    for (const o of opts) if ((x -= o[2]) <= 0) return [o[0], o[1]];
    return [opts[0][0], opts[0][1]];
  }
}

// -------------------------------------------------------------- geometry helpers
/**
 * Resample at ~1.5 m and relax corners (Laplacian smoothing with fixed ends)
 * until no turn is tighter than a car can drive: OSM junction geometry plus
 * lane offsets can otherwise produce kinks of a few metres' radius.
 */
export function smoothPath(pts, { step = 1.5, passes = 14, resample = true } = {}) {
  const res = [pts[0]];
  for (let i = 1; i < pts.length && resample; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const L = dist(a, b);
    const n = Math.max(1, Math.round(L / step));
    for (let q = 1; q <= n; q++) {
      const t = q / n;
      res.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: (a.z ?? 0) + ((b.z ?? 0) - (a.z ?? 0)) * t });
    }
  }
  const base = resample ? res : pts;
  const n = base.length;
  if (n < 5) return base;
  let cur = base;
  for (let p = 0; p < passes; p++) {
    const nxt = cur.map((q) => ({ ...q }));
    for (let i = 2; i < n - 2; i++) {
      // only relax where the local turn is sharp (keeps long straights and gentle curves exact)
      const h1 = Math.atan2(cur[i].y - cur[i - 2].y, cur[i].x - cur[i - 2].x);
      const h2 = Math.atan2(cur[i + 2].y - cur[i].y, cur[i + 2].x - cur[i].x);
      const k = Math.abs(wrap(h2 - h1)) / (2 * step);
      if (k < 0.09) continue;
      nxt[i].x = 0.5 * cur[i].x + 0.25 * (cur[i - 1].x + cur[i + 1].x);
      nxt[i].y = 0.5 * cur[i].y + 0.25 * (cur[i - 1].y + cur[i + 1].y);
    }
    cur = nxt;
  }
  return cur;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
function towards(from, to, d) {
  const L = dist(from, to) || 1;
  return { x: from.x + ((to.x - from.x) * d) / L, y: from.y + ((to.y - from.y) * d) / L };
}
function lineIntersect(a, b, c, d) {
  const r = { x: b.x - a.x, y: b.y - a.y };
  const s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-6) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  return { x: a.x + r.x * t, y: a.y + r.y * t };
}
/** offset a polyline to the LEFT of travel by `off` metres (x east, y south: left normal = (uy, −ux)) */
export function offsetPolyline(pts, off) {
  if (Math.abs(off) < 1e-6) return pts.map((p) => ({ ...p }));
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    let ux = b.x - a.x;
    let uy = b.y - a.y;
    const L = Math.hypot(ux, uy) || 1;
    ux /= L;
    uy /= L;
    let scale = 1;
    // miter at interior vertices (limited so hairpins don't explode)
    if (i > 0 && i < pts.length - 1) {
      const p = pts[i - 1];
      const c = pts[i];
      const q = pts[i + 1];
      const h1 = Math.atan2(c.y - p.y, c.x - p.x);
      const h2 = Math.atan2(q.y - c.y, q.x - c.x);
      scale = Math.min(2, 1 / Math.max(0.5, Math.cos(wrap(h2 - h1) / 2)));
    }
    out.push({ x: pts[i].x + uy * off * scale, y: pts[i].y - ux * off * scale, z: pts[i].z });
  }
  return out;
}
function trimStart(pts, s) {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const L = dist(pts[i - 1], pts[i]);
    if (acc + L >= s) {
      const t = (s - acc) / (L || 1);
      return [{ x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t, z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t }, ...pts.slice(i)];
    }
    acc += L;
  }
  return pts.slice(-2);
}
function trimEnd(pts, s) {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const L = dist(pts[i - 1], pts[i]);
    if (acc + L >= s) {
      const t = (s - acc) / (L || 1);
      return [...pts.slice(0, i), { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t, z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t }];
    }
    acc += L;
  }
  return pts;
}

class MinHeap {
  constructor() {
    this.v = [];
    this.p = [];
  }
  get size() {
    return this.v.length;
  }
  push(v, p) {
    const V = this.v;
    const P = this.p;
    V.push(v);
    P.push(p);
    let i = V.length - 1;
    while (i > 0) {
      const q = (i - 1) >> 1;
      if (P[q] <= P[i]) break;
      [V[q], V[i]] = [V[i], V[q]];
      [P[q], P[i]] = [P[i], P[q]];
      i = q;
    }
  }
  pop() {
    const V = this.v;
    const P = this.p;
    const top = [V[0], P[0]];
    const lv = V.pop();
    const lp = P.pop();
    if (V.length) {
      V[0] = lv;
      P[0] = lp;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < V.length && P[l] < P[m]) m = l;
        if (r < V.length && P[r] < P[m]) m = r;
        if (m === i) break;
        [V[m], V[i]] = [V[i], V[m]];
        [P[m], P[i]] = [P[i], P[m]];
        i = m;
      }
    }
    return top;
  }
}
