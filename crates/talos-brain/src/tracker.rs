//! Multi-camera, multi-object tracker in the world frame.

use crate::camera::{object_length, CameraModel, Detection};
use crate::geometry::{to_world, Pose};
use serde::Serialize;
use std::collections::VecDeque;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: u64,
    pub cls: String,
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
    pub t: f64,
    pub hits: u32,
    pub range: f64,
    pub camera: String,
    pub length: f64,
    #[serde(skip)]
    px: f64,
    #[serde(skip)]
    py: f64,
    #[serde(skip)]
    hist: VecDeque<(f64, f64, f64)>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Light {
    pub x: f64,
    pub y: f64,
    pub range: f64,
    pub ego_x: f64,
    pub ego_y: f64,
    pub state: String,
    pub camera: String,
}

#[derive(Clone, Debug)]
struct Observation {
    x: f64,
    y: f64,
    cls: String,
    range: f64,
    camera: String,
}

#[derive(Clone, Debug)]
pub struct Tracker {
    pub alpha: f64,
    pub velocity_window_ms: f64,
    pub max_age_ms: f64,
    pub confirm_hits: u32,
    pub tracks: Vec<Track>,
    pub lights: Vec<Light>,
    next_id: u64,
    // scratch buffers reused every tick (no per-tick allocation in steady state)
    obs: Vec<Observation>,
    pairs: Vec<(usize, usize, f64)>,
}

impl Default for Tracker {
    fn default() -> Self {
        Self {
            alpha: 0.55,
            velocity_window_ms: 900.0,
            max_age_ms: 600.0,
            confirm_hits: 2,
            tracks: Vec::new(),
            lights: Vec::new(),
            next_id: 1,
            obs: Vec::new(),
            pairs: Vec::new(),
        }
    }
}

fn is_moving(cls: &str) -> bool {
    matches!(
        cls,
        "car" | "truck" | "bus" | "person" | "bicycle" | "motorcycle"
    )
}

fn is_vehicle(cls: &str) -> bool {
    matches!(cls, "car" | "truck" | "bus")
}

fn same_family(a: &str, b: &str) -> bool {
    a == b || (is_vehicle(a) && is_vehicle(b))
}

impl Tracker {
    /// `frames`: (camera, detections) pairs captured at ego `pose`, time `t` (ms).
    pub fn update<'a, I>(&mut self, pose: &Pose, frames: I, t: f64)
    where
        I: IntoIterator<Item = (&'a CameraModel, &'a [Detection])>,
    {
        let mut raw = std::mem::take(&mut self.obs);
        raw.clear();
        self.lights.clear();
        for (camera, dets) in frames {
            for det in dets {
                if matches!(det.score, Some(s) if s < 0.35) {
                    continue;
                }
                let Some(loc) = camera.locate(det) else {
                    continue;
                };
                let w = to_world(pose, loc.x, loc.y);
                if det.cls == "traffic_light" {
                    self.lights.push(Light {
                        x: w.x,
                        y: w.y,
                        range: loc.range,
                        ego_x: loc.x,
                        ego_y: loc.y,
                        state: det.state.clone().unwrap_or_else(|| "unknown".into()),
                        camera: camera.id.clone(),
                    });
                    continue;
                }
                if !is_moving(&det.cls) {
                    continue;
                }
                raw.push(Observation {
                    x: w.x,
                    y: w.y,
                    cls: det.cls.clone(),
                    range: loc.range,
                    camera: camera.id.clone(),
                });
            }
        }
        let merged = dedupe(&raw);
        self.associate(&merged, t);
        self.obs = raw;
    }

    pub fn confirmed(&self) -> impl Iterator<Item = &Track> {
        let k = self.confirm_hits;
        self.tracks.iter().filter(move |tr| tr.hits >= k)
    }

    fn associate(&mut self, obs: &[Observation], t: f64) {
        for tr in &mut self.tracks {
            let dt = ((t - tr.t) / 1000.0).max(0.0);
            tr.px = tr.x + tr.vx * dt;
            tr.py = tr.y + tr.vy * dt;
        }
        let pairs = &mut self.pairs;
        pairs.clear();
        for (i, tr) in self.tracks.iter().enumerate() {
            let gate = if tr.cls == "person" || tr.cls == "bicycle" {
                2.5
            } else {
                4.5
            };
            for (j, o) in obs.iter().enumerate() {
                if same_family(&tr.cls, &o.cls) {
                    let d = (o.x - tr.px).hypot(o.y - tr.py);
                    if d < gate + o.range * 0.06 {
                        pairs.push((i, j, d));
                    }
                }
            }
        }
        pairs.sort_by(|a, b| a.2.total_cmp(&b.2)); // stable, like Array.prototype.sort
        let mut matched = vec![false; self.tracks.len()];
        let mut used = vec![false; obs.len()];
        for &(i, j, _) in pairs.iter() {
            if matched[i] || used[j] {
                continue;
            }
            matched[i] = true;
            used[j] = true;
            let tr = &mut self.tracks[i];
            let o = &obs[j];
            tr.x = tr.px + self.alpha * (o.x - tr.px);
            tr.y = tr.py + self.alpha * (o.y - tr.py);
            tr.hist.push_back((t, o.x, o.y));
            while tr.hist.len() > 2 && t - tr.hist[0].0 > self.velocity_window_ms {
                tr.hist.pop_front();
            }
            if let Some((vx, vy)) = slope(&tr.hist) {
                tr.vx = tr.vx * 0.5 + vx * 0.5;
                tr.vy = tr.vy * 0.5 + vy * 0.5;
                let sp = tr.vx.hypot(tr.vy);
                let cap = if tr.cls == "person" { 4.0 } else { 50.0 };
                if sp > cap {
                    tr.vx *= cap / sp;
                    tr.vy *= cap / sp;
                }
            }
            tr.t = t;
            tr.hits += 1;
            tr.range = o.range;
            tr.camera.clone_from(&o.camera);
        }
        let max_age = self.max_age_ms;
        let mut idx = 0;
        self.tracks.retain_mut(|tr| {
            let keep = if matched[idx] {
                true
            } else {
                tr.x = tr.px;
                tr.y = tr.py;
                t - tr.t < max_age
            };
            idx += 1;
            keep
        });
        for (j, o) in obs.iter().enumerate() {
            if used[j] {
                continue;
            }
            let id = self.next_id;
            self.next_id += 1;
            let mut hist = VecDeque::with_capacity(16);
            hist.push_back((t, o.x, o.y));
            self.tracks.push(Track {
                id,
                cls: o.cls.clone(),
                x: o.x,
                y: o.y,
                vx: 0.0,
                vy: 0.0,
                t,
                hits: 1,
                range: o.range,
                camera: o.camera.clone(),
                length: object_length(&o.cls),
                px: o.x,
                py: o.y,
                hist,
            });
        }
    }
}

/// Merge observations of the same object seen by overlapping cameras.
fn dedupe(obs: &[Observation]) -> Vec<Observation> {
    let mut out: Vec<Observation> = Vec::with_capacity(obs.len());
    for o in obs {
        if let Some(twin) = out.iter_mut().find(|m| {
            same_family(&m.cls, &o.cls) && (m.x - o.x).hypot(m.y - o.y) < 1.5 + 0.04 * o.range
        }) {
            let w = if twin.range <= o.range { 0.65 } else { 0.35 };
            twin.x = twin.x * w + o.x * (1.0 - w);
            twin.y = twin.y * w + o.y * (1.0 - w);
            twin.range = twin.range.min(o.range);
        } else {
            out.push(o.clone());
        }
    }
    out
}

/// Least-squares velocity (m/s); `None` until the window spans ≥ 0.3 s.
fn slope(h: &VecDeque<(f64, f64, f64)>) -> Option<(f64, f64)> {
    let n = h.len();
    if n < 3 || h[n - 1].0 - h[0].0 < 300.0 {
        return None;
    }
    let (mut st, mut sx, mut sy) = (0.0, 0.0, 0.0);
    for &(t, x, y) in h {
        st += t;
        sx += x;
        sy += y;
    }
    let nf = n as f64;
    let (mt, mx, my) = (st / nf, sx / nf, sy / nf);
    let (mut ntx, mut nty, mut dtt) = (0.0, 0.0, 0.0);
    for &(t, x, y) in h {
        let dt = t - mt;
        ntx += dt * (x - mx);
        nty += dt * (y - my);
        dtt += dt * dt;
    }
    Some((ntx / dtt * 1000.0, nty / dtt * 1000.0))
}
