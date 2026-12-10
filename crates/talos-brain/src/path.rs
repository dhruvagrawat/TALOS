//! Drivable polyline with arc-length parameterisation.

use crate::geometry::{clamp, wrap_angle, Vec2};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathEvent {
    #[serde(rename = "type")]
    pub kind: String,
    pub node_id: String,
    #[serde(default)]
    pub signal: bool,
    pub s: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approach: Option<Vec2>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct SpeedLimit {
    pub s: f64,
    pub limit: f64,
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct Projection {
    pub s: f64,
    pub index: usize,
    /// Signed: positive = point is to the RIGHT of the path direction.
    pub lateral: f64,
    pub heading: f64,
    pub x: f64,
    pub y: f64,
    pub distance: f64,
}

/// Wire format of a path (what `setRoute` sends across the JS boundary).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathSpec {
    pub points: Vec<Vec2>,
    #[serde(default)]
    pub events: Vec<PathEvent>,
    #[serde(default)]
    pub speed_limits: Option<Vec<SpeedLimit>>,
    #[serde(default)]
    pub route: Option<Vec<String>>,
}

#[derive(Clone, Debug)]
pub struct Path {
    pub points: Vec<Vec2>,
    pub s: Vec<f64>,
    pub length: f64,
    pub events: Vec<PathEvent>,
    /// `None` = no map speed limits (planner uses its cruise speed).
    pub speed_limits: Option<Vec<SpeedLimit>>,
    pub route: Vec<String>,
}

impl Path {
    pub fn new(points: &[Vec2]) -> Result<Self, String> {
        let mut pts: Vec<Vec2> = Vec::with_capacity(points.len());
        for p in points {
            match pts.last() {
                Some(l) if (p.x - l.x).hypot(p.y - l.y) <= 1e-3 => {}
                _ => pts.push(*p),
            }
        }
        if pts.len() < 2 {
            return Err("Path needs at least two distinct points".into());
        }
        let mut s = vec![0.0; pts.len()];
        for i in 1..pts.len() {
            s[i] = s[i - 1] + (pts[i].x - pts[i - 1].x).hypot(pts[i].y - pts[i - 1].y);
        }
        let length = s[pts.len() - 1];
        Ok(Self {
            points: pts,
            s,
            length,
            events: Vec::new(),
            speed_limits: None,
            route: Vec::new(),
        })
    }

    pub fn from_spec(spec: PathSpec) -> Result<Self, String> {
        let mut p = Self::new(&spec.points)?;
        p.events = spec.events; // order preserved: the planner scans events in the given order
        p.speed_limits = spec.speed_limits;
        p.route = spec.route.unwrap_or_default();
        Ok(p)
    }

    pub fn to_spec(&self) -> PathSpec {
        PathSpec {
            points: self.points.clone(),
            events: self.events.clone(),
            speed_limits: self.speed_limits.clone(),
            route: Some(self.route.clone()),
        }
    }

    pub fn index_at(&self, s: f64) -> usize {
        let s = clamp(s, 0.0, self.length);
        let (mut lo, mut hi) = (0usize, self.points.len() - 1);
        while hi - lo > 1 {
            let mid = (lo + hi) >> 1;
            if self.s[mid] <= s {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        lo
    }

    pub fn point_at(&self, s: f64) -> Vec2 {
        let i = self.index_at(s);
        let (a, b) = (self.points[i], self.points[i + 1]);
        let seg = self.s[i + 1] - self.s[i];
        let t = if seg > 0.0 {
            clamp((s - self.s[i]) / seg, 0.0, 1.0)
        } else {
            0.0
        };
        Vec2::new(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
    }

    pub fn heading_at(&self, s: f64) -> f64 {
        let i = self.index_at(s);
        let (a, b) = (self.points[i], self.points[i + 1]);
        (b.y - a.y).atan2(b.x - a.x)
    }

    /// Mean curvature (1/m) over [s, s+ds].
    pub fn curvature_at(&self, s: f64, ds: f64) -> f64 {
        let h0 = self.heading_at(s);
        let h1 = self.heading_at(self.length.min(s + ds));
        wrap_angle(h1 - h0).abs() / ds
    }

    /// Project a point onto the path. With a `hint` (previous segment index) only a
    /// window around it is searched, which makes per-tick projection O(1).
    pub fn project(&self, x: f64, y: f64, hint: Option<usize>) -> Projection {
        let n = self.points.len() - 1;
        let (from, to) = match hint {
            Some(h) => (h.saturating_sub(8), (n - 1).min(h + 40)),
            None => (0, n - 1),
        };
        let mut best = (f64::INFINITY, 0usize, 0.0, 0.0, 0.0, 0.0, 0.0); // d2, i, t, px, py, dx, dy
        let mut found = false;
        for i in from..=to {
            let (a, b) = (self.points[i], self.points[i + 1]);
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            let len2 = dx * dx + dy * dy;
            let t = clamp(((x - a.x) * dx + (y - a.y) * dy) / len2, 0.0, 1.0);
            let px = a.x + dx * t;
            let py = a.y + dy * t;
            let d2 = (x - px) * (x - px) + (y - py) * (y - py);
            if !found || d2 < best.0 {
                best = (d2, i, t, px, py, dx, dy);
                found = true;
            }
        }
        let (d2, i, t, px, py, dx, dy) = best;
        let len = dx.hypot(dy);
        Projection {
            s: self.s[i] + len * t,
            index: i,
            lateral: ((x - px) * -dy + (y - py) * dx) / len,
            heading: dy.atan2(dx),
            x: px,
            y: py,
            distance: d2.sqrt(),
        }
    }

    /// Map speed limit at arc length `s`, if the path carries limits.
    pub fn speed_limit_at(&self, s: f64) -> Option<f64> {
        let limits = self.speed_limits.as_ref()?;
        let mut lim = limits.first().map_or(13.9, |e| e.limit);
        for e in limits {
            if e.s <= s {
                lim = e.limit;
            }
        }
        Some(lim)
    }

    pub fn sample(&self, step: f64) -> Vec<Vec2> {
        let mut out = Vec::new();
        let mut s = 0.0;
        while s < self.length {
            out.push(self.point_at(s));
            s += step;
        }
        out.push(self.point_at(self.length));
        out
    }
}
