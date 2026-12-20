import { FLAG } from './graph.js';

/**
 * Traffic-signal controllers for a real city.
 *
 * OSM maps a signalised junction as one or several `highway=traffic_signals`
 * nodes (often one per carriageway of a dual road, up to ~40 m apart). Nodes
 * within CLUSTER_M of each other become one controller so all the heads of a
 * junction run one coordinated programme.
 *
 * Programme (typical Delhi fixed-time plan, shortened for the simulator):
 * two phases by approach axis — the major road's axis and the cross axis —
 * each GREEN → AMBER (3 s) → ALL-RED (2 s). Controllers get a deterministic
 * offset so a corridor is not all in phase. Single-approach signals
 * (pedestrian crossings) run a long green / short red cycle.
 *
 * A head's phase is decided by the direction of travel of its approach,
 * which works for every junction geometry including Y- and 5-way junctions.
 */
const CLUSTER_M = 45;
export const TIMING = { green: 24, amber: 3, allRed: 2, pedGreen: 40, pedRed: 14 };

export class SignalSystem {
  /** @param graph OsmGraph */
  constructor(graph, { timing = TIMING, seed = 7 } = {}) {
    this.graph = graph;
    this.timing = timing;
    this.controllers = [];
    this.byNode = new Map(); // graph node -> controller
    const sig = [];
    for (let i = 0; i < graph.n; i++) if (graph.nf[i] & FLAG.SIGNAL) sig.push(i);
    // grid-bucket clustering (single linkage)
    const C = CLUSTER_M;
    const grid = new Map();
    const key = (x, y) => `${Math.floor(x / C)},${Math.floor(y / C)}`;
    for (const n of sig) {
      const k = key(graph.nx[n], graph.ny[n]);
      (grid.get(k) ?? grid.set(k, []).get(k)).push(n);
    }
    const seen = new Set();
    for (const n of sig) {
      if (seen.has(n)) continue;
      const members = [];
      const st = [n];
      seen.add(n);
      while (st.length) {
        const v = st.pop();
        members.push(v);
        const gx = Math.floor(graph.nx[v] / C);
        const gy = Math.floor(graph.ny[v] / C);
        for (let a = -1; a <= 1; a++)
          for (let b = -1; b <= 1; b++)
            for (const u of grid.get(`${gx + a},${gy + b}`) ?? []) {
              if (seen.has(u)) continue;
              if (Math.hypot(graph.nx[u] - graph.nx[v], graph.ny[u] - graph.ny[v]) > C) continue;
              seen.add(u);
              st.push(u);
            }
      }
      this.#addController(members, seed);
    }
  }

  #addController(members, seed) {
    const g = this.graph;
    let cx = 0;
    let cy = 0;
    for (const m of members) {
      cx += g.nx[m];
      cy += g.ny[m];
    }
    cx /= members.length;
    cy /= members.length;
    // principal axis: direction of the highest-ranked, longest edge at the junction
    let best = null;
    const incident = new Set();
    for (const m of members) for (const k of g.incident(m)) incident.add(k);
    for (const k of incident) {
      const rank = g.rank(k);
      const [a, b] = g.endDirection(k, members.includes(g.ea[k]) ? g.ea[k] : g.eb[k]);
      const score = -rank * 1000 + Math.min(g.len[k], 300);
      if (!best || score > best.score) best = { score, ang: Math.atan2(b, a) };
    }
    // approaches that actually enter the junction: distinct axes
    const axes = new Set();
    for (const k of incident) {
      const node = members.includes(g.ea[k]) ? g.ea[k] : g.eb[k];
      const [ux, uy] = g.endDirection(k, node);
      const d = Math.abs(Math.cos(Math.atan2(uy, ux) - (best?.ang ?? 0)));
      axes.add(d > 0.7 ? 0 : 1);
    }
    const id = this.controllers.length;
    const T = this.timing;
    const ctl = {
      id,
      x: cx,
      y: cy,
      nodes: members,
      axis: best?.ang ?? 0,
      kind: axes.size >= 2 ? 'junction' : 'crossing',
      cycle: axes.size >= 2 ? 2 * (T.green + T.amber + T.allRed) : T.pedGreen + T.amber + T.pedRed,
      offset: 0,
      extend: 0,
    };
    ctl.offset = hash(id * 7919 + seed) * ctl.cycle;
    this.controllers.push(ctl);
    for (const m of members) this.byNode.set(m, ctl);
  }

  /** phase of an approach (0 = major axis, 1 = cross axis) */
  phaseOf(ctl, ux, uy) {
    return Math.abs(Math.cos(Math.atan2(uy, ux) - ctl.axis)) > 0.7071 ? 0 : 1;
  }

  /** state of the head controlling traffic travelling (ux, uy) at controller ctl, at time t */
  stateAt(ctl, ux, uy, t) {
    const T = this.timing;
    const tc = (((t + ctl.offset) % ctl.cycle) + ctl.cycle) % ctl.cycle;
    if (ctl.kind === 'crossing') {
      if (tc < T.pedGreen) return 'green';
      if (tc < T.pedGreen + T.amber) return 'amber';
      return 'red';
    }
    const half = T.green + T.amber + T.allRed;
    const phase = this.phaseOf(ctl, ux, uy);
    const local = phase === 0 ? tc : (tc - half + ctl.cycle) % ctl.cycle;
    if (local < T.green) return 'green';
    if (local < T.green + T.amber) return 'amber';
    return 'red';
  }

  /** seconds until the state of this approach changes, and to what */
  timeToChange(ctl, ux, uy, t) {
    const now = this.stateAt(ctl, ux, uy, t);
    for (let dt = 0.25; dt < ctl.cycle; dt += 0.25) {
      const s = this.stateAt(ctl, ux, uy, t + dt);
      if (s !== now) return { seconds: dt, next: s, now };
    }
    return { seconds: Infinity, next: now, now };
  }

  controllerAt(node) {
    return this.byNode.get(node) ?? null;
  }

  /** nearest controller to a point (for heads not tied to a graph node) */
  nearest(x, y, maxD = 60) {
    let best = null;
    let bd = maxD;
    for (const c of this.controllers) {
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  /** state for a rendered head {g, approachX, approachY, x, y} */
  headState(h, t) {
    h.ctl ??= (h.g >= 0 ? this.byNode.get(h.g) : null) ?? this.nearest(h.x, h.y) ?? false;
    if (!h.ctl) return 'off';
    return this.stateAt(h.ctl, h.approachX, h.approachY, t);
  }
}

function hash(n) {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
