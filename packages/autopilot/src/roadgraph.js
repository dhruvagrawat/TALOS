import { Path } from './path.js';

/**
 * Lightweight road network: nodes are intersections / shape points, edges are
 * drivable road segments. Built from the simulator's city or from OpenStreetMap
 * ways. Routes are found with A* and turned into lane-centre Paths.
 */
export class RoadGraph {
  constructor() {
    /** @type {Map<string,{id:string,x:number,y:number,signal?:boolean}>} */
    this.nodes = new Map();
    /** @type {Map<string,{to:string,length:number,speedLimit:number}[]>} */
    this.adj = new Map();
  }

  addNode(id, x, y, props = {}) {
    this.nodes.set(id, { id, x, y, ...props });
    if (!this.adj.has(id)) this.adj.set(id, []);
    return this;
  }

  /** Adds a road. Two-way by default. speedLimit in m/s. */
  addEdge(a, b, { speedLimit = 13.9, oneWay = false } = {}) {
    const na = this.nodes.get(a);
    const nb = this.nodes.get(b);
    if (!na || !nb) throw new Error(`unknown node in edge ${a}-${b}`);
    const length = Math.hypot(nb.x - na.x, nb.y - na.y);
    this.adj.get(a).push({ to: b, length, speedLimit });
    if (!oneWay) this.adj.get(b).push({ to: a, length, speedLimit });
    return this;
  }

  degree(id) {
    return this.adj.get(id)?.length ?? 0;
  }

  nearestNode(x, y) {
    let best = null;
    let bestD = Infinity;
    for (const n of this.nodes.values()) {
      const d = (n.x - x) ** 2 + (n.y - y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  /** A* shortest path by travel time. Returns node id list or null. */
  shortestPath(from, to, { avoid = [] } = {}) {
    if (!this.nodes.has(from) || !this.nodes.has(to)) return null;
    const goal = this.nodes.get(to);
    const avoidSet = new Set(avoid);
    const h = (id) => {
      const n = this.nodes.get(id);
      return Math.hypot(n.x - goal.x, n.y - goal.y) / 20; // optimistic: 20 m/s
    };
    const g = new Map([[from, 0]]);
    const came = new Map();
    const open = new MinHeap();
    open.push(from, h(from));
    const closed = new Set();
    while (open.size) {
      const cur = open.pop();
      if (cur === to) {
        const route = [cur];
        while (came.has(route[0])) route.unshift(came.get(route[0]));
        return route;
      }
      if (closed.has(cur)) continue;
      closed.add(cur);
      for (const e of this.adj.get(cur)) {
        if (avoidSet.has(`${cur}>${e.to}`)) continue;
        const cost = g.get(cur) + e.length / e.speedLimit;
        if (cost < (g.get(e.to) ?? Infinity)) {
          g.set(e.to, cost);
          came.set(e.to, cur);
          open.push(e.to, cost + h(e.to));
        }
      }
    }
    return null;
  }

  /**
   * Plan from a vehicle pose (possibly mid-block) to the node nearest `target`.
   * The route starts on the edge we are currently driving (behind -> ahead) and
   * never asks for a U-turn at the first node.
   * @returns {string[]|null}
   */
  routeFromPose(pose, target) {
    const c = Math.cos(pose.yaw);
    const s = Math.sin(pose.yaw);
    let edge = null;
    let bestD = Infinity;
    // find the directed edge we are on: closest segment whose direction matches our heading
    for (const [from, edges] of this.adj) {
      const a = this.nodes.get(from);
      for (const e of edges) {
        const b = this.nodes.get(e.to);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if ((dx * c + dy * s) / len < 0.5) continue;
        const t = Math.max(0, Math.min(1, ((pose.x - a.x) * dx + (pose.y - a.y) * dy) / (len * len)));
        const d = Math.hypot(pose.x - (a.x + dx * t), pose.y - (a.y + dy * t));
        if (d < bestD) {
          bestD = d;
          edge = { from, to: e.to };
        }
      }
    }
    const goal = this.nearestNode(target.x, target.y);
    if (!edge || bestD > 25) {
      const start = this.nearestNode(pose.x, pose.y);
      return this.shortestPath(start.id, goal.id);
    }
    if (goal.id === edge.to) return [edge.from, edge.to];
    const rest = this.shortestPath(edge.to, goal.id, { avoid: [`${edge.to}>${edge.from}`] }) ?? this.shortestPath(edge.to, goal.id);
    return rest ? [edge.from, ...rest] : null;
  }

  speedLimitBetween(a, b) {
    return this.adj.get(a)?.find((e) => e.to === b)?.speedLimit ?? 13.9;
  }

  /**
   * Turn a node route into a lane-centre path.
   * @param {string[]} route node ids
   * @param {{laneOffset?:number, cornerRadius?:number, stopLineDistance?:number, start?:{x:number,y:number}}} opts
   *   laneOffset > 0 drives on the right-hand side of the road centre line.
   */
  buildLanePath(route, { laneOffset = 1.75, cornerRadius = 7, stopLineDistance = 11, start } = {}) {
    if (!route || route.length < 2) return null;
    const P = route.map((id) => this.nodes.get(id));
    const dirs = [];
    for (let i = 0; i < P.length - 1; i++) {
      const dx = P[i + 1].x - P[i].x;
      const dy = P[i + 1].y - P[i].y;
      const l = Math.hypot(dx, dy);
      dirs.push({ x: dx / l, y: dy / l, len: l });
    }
    const off = (p, d) => ({ x: p.x - d.y * laneOffset, y: p.y + d.x * laneOffset }); // right normal (-dy, dx)

    const pts = [];
    const corners = []; // {nodeIndex, ptIndex}
    if (start) pts.push({ x: start.x, y: start.y });
    pts.push(off(P[0], dirs[0]));
    for (let i = 1; i < P.length - 1; i++) {
      const da = dirs[i - 1];
      const db = dirs[i];
      const R = Math.min(cornerRadius, da.len / 2 - 0.5, db.len / 2 - 0.5);
      const pin = off({ x: P[i].x - da.x * R, y: P[i].y - da.y * R }, da);
      const pout = off({ x: P[i].x + db.x * R, y: P[i].y + db.y * R }, db);
      // control point = intersection of the two offset lines
      const oa = off(P[i], da);
      const ob = off(P[i], db);
      const cross = da.x * db.y - da.y * db.x;
      let c;
      if (Math.abs(cross) < 1e-3) c = { x: (oa.x + ob.x) / 2, y: (oa.y + ob.y) / 2 };
      else {
        const t = ((ob.x - oa.x) * db.y - (ob.y - oa.y) * db.x) / cross;
        c = { x: oa.x + da.x * t, y: oa.y + da.y * t };
      }
      corners.push({ nodeIndex: i, ptIndex: pts.length });
      const steps = Math.abs(cross) < 1e-3 ? 1 : 8;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const u = 1 - t;
        pts.push({ x: u * u * pin.x + 2 * u * t * c.x + t * t * pout.x, y: u * u * pin.y + 2 * u * t * c.y + t * t * pout.y });
      }
    }
    pts.push(off(P[P.length - 1], dirs[dirs.length - 1]));

    const path = new Path(pts);
    path.route = route;
    // Annotate intersections (stop lines) using projections of corner entry points.
    for (const corner of corners) {
      const node = P[corner.nodeIndex];
      if (this.degree(node.id) >= 3 || node.signal) {
        const da = dirs[corner.nodeIndex - 1];
        const stopPt = off({ x: node.x - da.x * stopLineDistance, y: node.y - da.y * stopLineDistance }, da);
        const proj = path.project(stopPt.x, stopPt.y);
        path.events.push({
          type: 'intersection',
          nodeId: node.id,
          signal: !!node.signal,
          s: proj.s,
          approach: { x: da.x, y: da.y },
        });
      }
    }
    path.events.sort((a, b) => a.s - b.s);
    // Per-segment speed limits, by arc length.
    path.speedLimits = [];
    for (let i = 0; i < route.length - 1; i++) {
      const proj = path.project(P[i].x - dirs[i].y * laneOffset, P[i].y + dirs[i].x * laneOffset);
      path.speedLimits.push({ s: proj.s, limit: this.speedLimitBetween(route[i], route[i + 1]) });
    }
    path.speedLimitAt = (s) => {
      let lim = path.speedLimits[0]?.limit ?? 13.9;
      for (const e of path.speedLimits) if (e.s <= s) lim = e.limit;
      return lim;
    };
    return path;
  }

  /** Plain JSON for transport (e.g. sim -> core). */
  toJSON() {
    return {
      nodes: [...this.nodes.values()],
      edges: [...this.adj.entries()].flatMap(([from, es]) => es.map((e) => ({ from, to: e.to, speedLimit: e.speedLimit }))),
    };
  }

  static fromJSON(json) {
    const g = new RoadGraph();
    for (const n of json.nodes) g.addNode(n.id, n.x, n.y, n);
    for (const e of json.edges) g.addEdge(e.from, e.to, { speedLimit: e.speedLimit, oneWay: true });
    return g;
  }
}

class MinHeap {
  constructor() {
    this.items = [];
  }
  get size() {
    return this.items.length;
  }
  push(value, priority) {
    const a = this.items;
    a.push({ value, priority });
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].priority <= a[i].priority) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].priority < a[m].priority) m = l;
        if (r < a.length && a[r].priority < a[m].priority) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top.value;
  }
}
