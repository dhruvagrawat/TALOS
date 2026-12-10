//! Road network + A* routing + lane-centre path construction.

use crate::geometry::{Pose, Vec2};
use crate::path::{Path, PathEvent, SpeedLimit};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Node {
    pub id: String,
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub signal: bool,
}

#[derive(Clone, Copy, Debug)]
pub struct Edge {
    pub to: usize,
    pub length: f64,
    pub speed_limit: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EdgeSpec {
    pub from: String,
    pub to: String,
    #[serde(default = "default_speed")]
    pub speed_limit: f64,
}

fn default_speed() -> f64 {
    13.9
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct GraphSpec {
    pub nodes: Vec<Node>,
    pub edges: Vec<EdgeSpec>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LaneOptions {
    pub lane_offset: f64,
    pub corner_radius: f64,
    pub stop_line_distance: f64,
}

impl Default for LaneOptions {
    fn default() -> Self {
        Self {
            lane_offset: 1.75,
            corner_radius: 7.0,
            stop_line_distance: 11.0,
        }
    }
}

/// Nodes keep insertion order (like a JS `Map`) so that tie-breaking — and
/// therefore every route — is identical to the JavaScript implementation.
#[derive(Clone, Debug, Default)]
pub struct RoadGraph {
    pub nodes: Vec<Node>,
    index: HashMap<String, usize>,
    pub adj: Vec<Vec<Edge>>,
}

impl RoadGraph {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add_node(&mut self, id: &str, x: f64, y: f64, signal: bool) -> usize {
        if let Some(&i) = self.index.get(id) {
            self.nodes[i] = Node {
                id: id.into(),
                x,
                y,
                signal,
            };
            return i;
        }
        let i = self.nodes.len();
        self.nodes.push(Node {
            id: id.into(),
            x,
            y,
            signal,
        });
        self.index.insert(id.into(), i);
        self.adj.push(Vec::new());
        i
    }

    pub fn id(&self, id: &str) -> Option<usize> {
        self.index.get(id).copied()
    }

    pub fn add_edge(
        &mut self,
        a: &str,
        b: &str,
        speed_limit: f64,
        one_way: bool,
    ) -> Result<(), String> {
        let (ia, ib) = match (self.id(a), self.id(b)) {
            (Some(ia), Some(ib)) => (ia, ib),
            _ => return Err(format!("unknown node in edge {a}-{b}")),
        };
        let length =
            (self.nodes[ib].x - self.nodes[ia].x).hypot(self.nodes[ib].y - self.nodes[ia].y);
        self.adj[ia].push(Edge {
            to: ib,
            length,
            speed_limit,
        });
        if !one_way {
            self.adj[ib].push(Edge {
                to: ia,
                length,
                speed_limit,
            });
        }
        Ok(())
    }

    /// Edges in the spec are directed (as produced by `RoadGraph.toJSON()`).
    pub fn from_spec(spec: &GraphSpec) -> Result<Self, String> {
        let mut g = Self::new();
        for n in &spec.nodes {
            g.add_node(&n.id, n.x, n.y, n.signal);
        }
        for e in &spec.edges {
            g.add_edge(&e.from, &e.to, e.speed_limit, true)?;
        }
        Ok(g)
    }

    pub fn degree(&self, i: usize) -> usize {
        self.adj[i].len()
    }

    pub fn nearest_node(&self, x: f64, y: f64) -> Option<usize> {
        let mut best = None;
        let mut best_d = f64::INFINITY;
        for (i, n) in self.nodes.iter().enumerate() {
            let d = (n.x - x) * (n.x - x) + (n.y - y) * (n.y - y);
            if d < best_d {
                best_d = d;
                best = Some(i);
            }
        }
        best
    }

    /// A* by travel time. `avoid` holds directed edges (from, to) that must not be used.
    pub fn shortest_path(
        &self,
        from: usize,
        to: usize,
        avoid: &[(usize, usize)],
    ) -> Option<Vec<usize>> {
        if from >= self.nodes.len() || to >= self.nodes.len() {
            return None;
        }
        let goal = &self.nodes[to];
        let h = |i: usize| (self.nodes[i].x - goal.x).hypot(self.nodes[i].y - goal.y) / 20.0;
        let n = self.nodes.len();
        let mut g = vec![f64::INFINITY; n];
        let mut came: Vec<Option<usize>> = vec![None; n];
        let mut closed = vec![false; n];
        g[from] = 0.0;
        let mut open = MinHeap::default();
        open.push(from, h(from));
        while let Some(cur) = open.pop() {
            if cur == to {
                let mut route = vec![cur];
                while let Some(p) = came[route[0]] {
                    route.insert(0, p);
                }
                return Some(route);
            }
            if closed[cur] {
                continue;
            }
            closed[cur] = true;
            for e in &self.adj[cur] {
                if avoid.contains(&(cur, e.to)) {
                    continue;
                }
                let cost = g[cur] + e.length / e.speed_limit;
                if cost < g[e.to] {
                    g[e.to] = cost;
                    came[e.to] = Some(cur);
                    open.push(e.to, cost + h(e.to));
                }
            }
        }
        None
    }

    /// Route from a (possibly mid-block) pose to the node nearest `target`, starting on
    /// the directed edge currently being driven and avoiding an immediate U-turn.
    pub fn route_from_pose(&self, pose: &Pose, target: Vec2) -> Option<Vec<usize>> {
        let (s, c) = pose.yaw.sin_cos();
        let mut edge: Option<(usize, usize)> = None;
        let mut best_d = f64::INFINITY;
        for (from, edges) in self.adj.iter().enumerate() {
            let a = &self.nodes[from];
            for e in edges {
                let b = &self.nodes[e.to];
                let dx = b.x - a.x;
                let dy = b.y - a.y;
                let len = dx.hypot(dy);
                if (dx * c + dy * s) / len < 0.5 {
                    continue;
                }
                let t = (((pose.x - a.x) * dx + (pose.y - a.y) * dy) / (len * len)).clamp(0.0, 1.0);
                let d = (pose.x - (a.x + dx * t)).hypot(pose.y - (a.y + dy * t));
                if d < best_d {
                    best_d = d;
                    edge = Some((from, e.to));
                }
            }
        }
        let goal = self.nearest_node(target.x, target.y)?;
        let (ef, et) = match edge {
            Some(e) if best_d <= 25.0 => e,
            _ => {
                let start = self.nearest_node(pose.x, pose.y)?;
                return self.shortest_path(start, goal, &[]);
            }
        };
        if goal == et {
            return Some(vec![ef, et]);
        }
        let rest = self
            .shortest_path(et, goal, &[(et, ef)])
            .or_else(|| self.shortest_path(et, goal, &[]))?;
        let mut route = Vec::with_capacity(rest.len() + 1);
        route.push(ef);
        route.extend(rest);
        Some(route)
    }

    pub fn speed_limit_between(&self, a: usize, b: usize) -> f64 {
        self.adj[a]
            .iter()
            .find(|e| e.to == b)
            .map_or(13.9, |e| e.speed_limit)
    }

    /// Turn a node route into a lane-centre path with Bézier corner fillets,
    /// stop-line events at intersections and per-segment speed limits.
    pub fn build_lane_path(
        &self,
        route: &[usize],
        o: &LaneOptions,
        start: Option<Vec2>,
    ) -> Option<Path> {
        if route.len() < 2 {
            return None;
        }
        let p: Vec<&Node> = route.iter().map(|&i| &self.nodes[i]).collect();
        let mut dirs: Vec<(f64, f64, f64)> = Vec::with_capacity(p.len() - 1);
        for i in 0..p.len() - 1 {
            let dx = p[i + 1].x - p[i].x;
            let dy = p[i + 1].y - p[i].y;
            let l = dx.hypot(dy);
            dirs.push((dx / l, dy / l, l));
        }
        let lo = o.lane_offset;
        let off = |x: f64, y: f64, d: (f64, f64, f64)| Vec2::new(x - d.1 * lo, y + d.0 * lo);

        let mut pts: Vec<Vec2> = Vec::new();
        let mut corners: Vec<usize> = Vec::new();
        if let Some(st) = start {
            pts.push(st);
        }
        pts.push(off(p[0].x, p[0].y, dirs[0]));
        for i in 1..p.len() - 1 {
            let da = dirs[i - 1];
            let db = dirs[i];
            let r = o.corner_radius.min(da.2 / 2.0 - 0.5).min(db.2 / 2.0 - 0.5);
            let pin = off(p[i].x - da.0 * r, p[i].y - da.1 * r, da);
            let pout = off(p[i].x + db.0 * r, p[i].y + db.1 * r, db);
            let oa = off(p[i].x, p[i].y, da);
            let ob = off(p[i].x, p[i].y, db);
            let cross = da.0 * db.1 - da.1 * db.0;
            let c = if cross.abs() < 1e-3 {
                Vec2::new((oa.x + ob.x) / 2.0, (oa.y + ob.y) / 2.0)
            } else {
                let t = ((ob.x - oa.x) * db.1 - (ob.y - oa.y) * db.0) / cross;
                Vec2::new(oa.x + da.0 * t, oa.y + da.1 * t)
            };
            corners.push(i);
            let steps = if cross.abs() < 1e-3 { 1 } else { 8 };
            for k in 0..=steps {
                let t = k as f64 / steps as f64;
                let u = 1.0 - t;
                pts.push(Vec2::new(
                    u * u * pin.x + 2.0 * u * t * c.x + t * t * pout.x,
                    u * u * pin.y + 2.0 * u * t * c.y + t * t * pout.y,
                ));
            }
        }
        let last = p[p.len() - 1];
        pts.push(off(last.x, last.y, dirs[dirs.len() - 1]));

        let mut path = Path::new(&pts).ok()?;
        path.route = route.iter().map(|&i| self.nodes[i].id.clone()).collect();
        for &ci in &corners {
            let node = p[ci];
            if self.degree(route[ci]) >= 3 || node.signal {
                let da = dirs[ci - 1];
                let stop = off(
                    node.x - da.0 * o.stop_line_distance,
                    node.y - da.1 * o.stop_line_distance,
                    da,
                );
                let proj = path.project(stop.x, stop.y, None);
                path.events.push(PathEvent {
                    kind: "intersection".into(),
                    node_id: node.id.clone(),
                    signal: node.signal,
                    s: proj.s,
                    approach: Some(Vec2::new(da.0, da.1)),
                });
            }
        }
        path.events.sort_by(|a, b| a.s.total_cmp(&b.s));
        let mut limits = Vec::with_capacity(route.len() - 1);
        for i in 0..route.len() - 1 {
            let proj = path.project(p[i].x - dirs[i].1 * lo, p[i].y + dirs[i].0 * lo, None);
            limits.push(SpeedLimit {
                s: proj.s,
                limit: self.speed_limit_between(route[i], route[i + 1]),
            });
        }
        path.speed_limits = Some(limits);
        Some(path)
    }
}

/// Binary heap with exactly the JS implementation's tie-breaking.
#[derive(Default)]
struct MinHeap {
    items: Vec<(usize, f64)>,
}

impl MinHeap {
    fn push(&mut self, value: usize, priority: f64) {
        let a = &mut self.items;
        a.push((value, priority));
        let mut i = a.len() - 1;
        while i > 0 {
            let p = (i - 1) >> 1;
            if a[p].1 <= a[i].1 {
                break;
            }
            a.swap(p, i);
            i = p;
        }
    }

    fn pop(&mut self) -> Option<usize> {
        let a = &mut self.items;
        if a.is_empty() {
            return None;
        }
        let top = a[0].0;
        let last = a.pop().unwrap();
        if !a.is_empty() {
            a[0] = last;
            let mut i = 0;
            loop {
                let l = 2 * i + 1;
                let r = l + 1;
                let mut m = i;
                if l < a.len() && a[l].1 < a[m].1 {
                    m = l;
                }
                if r < a.len() && a[r].1 < a[m].1 {
                    m = r;
                }
                if m == i {
                    break;
                }
                a.swap(m, i);
                i = m;
            }
        }
        Some(top)
    }
}
