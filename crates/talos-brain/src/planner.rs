//! Behaviour + motion planner: pure pursuit (lateral), IDM over "virtual leads"
//! (longitudinal), TTC emergency braking, traffic-light handling with memory.

use crate::geometry::{clamp, to_ego, Pose, Vec2};
use crate::path::Path;
use crate::tracker::{Light, Track};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum PlannerMode {
    Idle,
    Cruise,
    Follow,
    Yield,
    StopSignal,
    Caution,
    Aeb,
    Arriving,
    Arrived,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PlannerOptions {
    pub wheelbase: f64,
    pub max_steer: f64,
    pub max_accel: f64,
    pub comfort_decel: f64,
    pub max_decel: f64,
    pub max_lat_accel: f64,
    pub time_headway: f64,
    pub min_gap: f64,
    pub lane_half_width: f64,
    pub ego_half_length: f64,
    pub ego_half_width: f64,
    pub aeb_ttc: f64,
    pub horizon: f64,
    pub unknown_signal_speed: f64,
}

impl Default for PlannerOptions {
    fn default() -> Self {
        Self {
            wheelbase: 2.7,
            max_steer: 0.6,
            max_accel: 2.0,
            comfort_decel: 2.5,
            max_decel: 8.0,
            max_lat_accel: 2.2,
            time_headway: 1.4,
            min_gap: 3.0,
            lane_half_width: 1.75,
            ego_half_length: 2.3,
            ego_half_width: 0.95,
            aeb_ttc: 1.6,
            horizon: 90.0,
            unknown_signal_speed: 6.0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LeadKind {
    Destination,
    Vehicle,
    Pedestrian,
    Crossing,
    Signal,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LeadInfo {
    pub kind: LeadKind,
    pub gap: f64,
    pub speed: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cls: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ttc: Option<f64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignalInfo {
    pub distance: f64,
    pub state: String,
    pub node_id: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AebInfo {
    pub ttc: f64,
    pub gap: f64,
    pub id: Option<u64>,
    pub cls: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub steer: f64,
    pub accel: f64,
    pub mode: PlannerMode,
    pub target_speed: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub s: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remaining: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lateral_error: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heading_error: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lookahead: Option<Vec2>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub lead: Option<LeadInfo>,
    pub signal: Option<SignalInfo>,
    pub aeb: Option<AebInfo>,
}

#[derive(Clone, Debug)]
struct SignalMemory {
    node_id: String,
    state: String,
    ticks: u32,
}

#[derive(Clone, Copy)]
struct Lead {
    gap: f64,
    v: f64,
    kind: LeadKind,
    obj: Option<usize>,
}

#[derive(Clone, Debug)]
pub struct Planner {
    pub o: PlannerOptions,
    pub path: Option<Path>,
    hint: Option<usize>,
    pub cruise_speed: f64,
    signal_memory: Option<SignalMemory>,
}

impl Planner {
    pub fn new(o: PlannerOptions) -> Self {
        Self {
            o,
            path: None,
            hint: None,
            cruise_speed: 12.0,
            signal_memory: None,
        }
    }

    pub fn set_path(&mut self, path: Option<Path>) {
        self.path = path;
        self.hint = None;
    }

    pub fn set_cruise_speed(&mut self, v: f64) {
        self.cruise_speed = v.max(0.0);
    }

    pub fn step(&mut self, pose: &Pose, speed: f64, objects: &[&Track], lights: &[Light]) -> Plan {
        let o = self.o;
        let Some(path) = self.path.as_ref() else {
            return Plan {
                steer: 0.0,
                accel: -o.comfort_decel,
                mode: PlannerMode::Idle,
                target_speed: 0.0,
                s: None,
                remaining: None,
                lateral_error: None,
                heading_error: None,
                lookahead: None,
                reason: Some("no route".into()),
                lead: None,
                signal: None,
                aeb: None,
            };
        };
        let proj = path.project(pose.x, pose.y, self.hint);
        self.hint = Some(proj.index);
        let s = proj.s;
        let remaining = path.length - s;

        // lateral: pure pursuit
        let lookahead = clamp(2.5 + 0.6 * speed, 4.0, 22.0);
        let target = path.point_at(path.length.min(s + lookahead));
        let te = to_ego(pose, target.x, target.y);
        let ld2 = (te.x * te.x + te.y * te.y).max(1.0);
        let curvature = (2.0 * te.y) / ld2;
        let steer = clamp((o.wheelbase * curvature).atan(), -o.max_steer, o.max_steer);

        // longitudinal constraints
        let limit = self
            .cruise_speed
            .min(path.speed_limit_at(s).unwrap_or(self.cruise_speed));
        let mut v0 = limit;
        let mut unverified_signal = false;

        let horizon_d = 25f64.max(speed * 4.0);
        let mut d = 0.0;
        while d <= horizon_d {
            let k = path.curvature_at(s + d, 6.0);
            if k >= 1e-3 {
                let v_curve = (o.max_lat_accel / k).sqrt();
                let v_allowed = (v_curve * v_curve + 2.0 * o.comfort_decel * 0.6 * d).sqrt();
                if v_allowed < v0 {
                    v0 = v_allowed;
                }
            }
            d += 3.0;
        }

        let mut leads: Vec<Lead> = Vec::with_capacity(8);
        leads.push(Lead {
            gap: remaining - 1.5 + o.min_gap,
            v: 0.0,
            kind: LeadKind::Destination,
            obj: None,
        });

        let mut aeb: Option<(f64, f64, usize)> = None;
        for (oi, ob) in objects.iter().enumerate() {
            let ego = to_ego(pose, ob.x, ob.y);
            if ego.x < -3.0 || ego.x > o.horizon {
                continue;
            }
            let op = path.project(ob.x, ob.y, Some(proj.index));
            let ds = op.s - s;
            let half_len = ob.length / 2.0;
            let is_ped = ob.cls == "person" || ob.cls == "bicycle";
            let margin = o.lane_half_width + if is_ped { 0.9 } else { 0.2 };
            let ph = path.heading_at(op.s);
            let v_along = ob.vx * ph.cos() + ob.vy * ph.sin();

            if ds > -half_len && op.lateral.abs() < margin && op.distance < margin + 0.5 {
                let gap = ds - o.ego_half_length - half_len;
                leads.push(Lead {
                    gap,
                    v: v_along.max(0.0),
                    kind: if is_ped {
                        LeadKind::Pedestrian
                    } else {
                        LeadKind::Vehicle
                    },
                    obj: Some(oi),
                });
                let closing = speed - v_along;
                if gap > 0.0 && closing > 0.5 {
                    let ttc = gap / closing;
                    if ttc < o.aeb_ttc && aeb.map_or(true, |a| ttc < a.0) {
                        aeb = Some((ttc, gap, oi));
                    }
                } else if gap <= 0.3 && speed > 0.5 {
                    aeb = Some((0.0, gap, oi));
                }
                continue;
            }
            // predicted crossing — only for confirmed tracks with a stable velocity
            let sp = ob.vx.hypot(ob.vy);
            if sp > 0.4 && ds > 0.0 && ob.hits >= 5 {
                let mut t = 0.5;
                while t <= 3.5 {
                    let px = ob.x + ob.vx * t;
                    let py = ob.y + ob.vy * t;
                    let pp = path.project(px, py, Some(proj.index));
                    let ego_at = s + speed * t;
                    if pp.lateral.abs() < margin
                        && pp.s > s
                        && pp.distance < margin + 0.5
                        && (pp.s - ego_at).abs() < 12.0 + speed
                    {
                        leads.push(Lead {
                            gap: pp.s - s - o.ego_half_length - half_len - 1.5,
                            v: 0.0,
                            kind: LeadKind::Crossing,
                            obj: Some(oi),
                        });
                        break;
                    }
                    t += 0.5;
                }
            }
        }

        // next signalised intersection
        let mut signal: Option<SignalInfo> = None;
        for ev in &path.events {
            if ev.kind != "intersection" || !ev.signal {
                continue;
            }
            let d_stop = ev.s - s;
            if d_stop < -2.0 {
                continue;
            }
            if d_stop > o.horizon {
                break;
            }
            let mut state = match_light(ev.s, path, lights, pose).to_string();
            if state != "unknown" {
                self.signal_memory = Some(SignalMemory {
                    node_id: ev.node_id.clone(),
                    state: state.clone(),
                    ticks: 0,
                });
            } else if let Some(m) = self.signal_memory.as_mut() {
                if m.node_id == ev.node_id {
                    let before = m.ticks;
                    m.ticks += 1;
                    if before < 40 {
                        state.clone_from(&m.state);
                    }
                }
            }
            if state == "red" || state == "yellow" {
                let needed = (speed * speed) / (2.0 * d_stop.max(0.5));
                if (state == "red" || needed < o.comfort_decel * 1.3) && d_stop > -0.5 {
                    leads.push(Lead {
                        gap: d_stop - o.ego_half_length + 1.2,
                        v: 0.0,
                        kind: LeadKind::Signal,
                        obj: None,
                    });
                }
            } else if state == "unknown" && d_stop < 35.0 {
                v0 = v0.min(o.unknown_signal_speed);
                unverified_signal = true;
            }
            signal = Some(SignalInfo {
                distance: d_stop,
                state,
                node_id: ev.node_id.clone(),
            });
            break;
        }

        let mut accel = idm_accel(speed, v0, None, &o);
        let mut lead: Option<Lead> = None;
        for l in &leads {
            let a = idm_accel(speed, v0, Some((l.gap, l.v)), &o);
            if a < accel - if lead.is_some() { 0.0 } else { 0.2 } {
                accel = a;
                lead = Some(*l);
            }
        }

        let mut mode = match lead.map(|l| l.kind) {
            Some(LeadKind::Destination) => PlannerMode::Arriving,
            Some(LeadKind::Vehicle) => PlannerMode::Follow,
            Some(LeadKind::Pedestrian | LeadKind::Crossing) => PlannerMode::Yield,
            Some(LeadKind::Signal) => PlannerMode::StopSignal,
            None if unverified_signal => PlannerMode::Caution,
            None => PlannerMode::Cruise,
        };
        if aeb.is_some() {
            mode = PlannerMode::Aeb;
            accel = -o.max_decel;
        }
        if remaining < 2.5 && speed < 0.3 {
            mode = PlannerMode::Arrived;
            accel = -o.comfort_decel;
        }
        accel = clamp(accel, -o.max_decel, o.max_accel);

        let herr = (pose.yaw - proj.heading)
            .sin()
            .atan2((pose.yaw - proj.heading).cos());
        Plan {
            steer,
            accel,
            mode,
            target_speed: v0,
            s: Some(s),
            remaining: Some(remaining),
            lateral_error: Some(proj.lateral),
            heading_error: Some(herr),
            lookahead: Some(target),
            reason: None,
            lead: lead.map(|l| LeadInfo {
                kind: l.kind,
                gap: l.gap,
                speed: l.v,
                id: l.obj.map(|i| objects[i].id),
                cls: l.obj.map(|i| objects[i].cls.clone()),
                ttc: aeb.map(|a| a.0),
            }),
            signal,
            aeb: aeb.map(|(ttc, gap, i)| AebInfo {
                ttc,
                gap,
                id: Some(objects[i].id),
                cls: Some(objects[i].cls.clone()),
            }),
        }
    }
}

/// Intelligent Driver Model acceleration; `lead` = (gap, lead speed) or `None` for free road.
pub fn idm_accel(v: f64, v0: f64, lead: Option<(f64, f64)>, o: &PlannerOptions) -> f64 {
    let a = o.max_accel;
    let b = o.comfort_decel;
    let free = if v0 > 0.1 {
        1.0 - (v / v0).powf(4.0)
    } else {
        -1.0
    };
    let Some((gap, lv)) = lead else {
        return a * free;
    };
    let gap = gap.max(0.1);
    let dv = v - lv;
    let s_star = o.min_gap + (v * o.time_headway + (v * dv) / (2.0 * (a * b).sqrt())).max(0.0);
    let r = s_star / gap;
    a * (free - r * r)
}

/// Associate an intersection stop line with the best perceived traffic light ahead.
fn match_light<'a>(ev_s: f64, path: &Path, lights: &'a [Light], pose: &Pose) -> &'a str {
    if lights.is_empty() {
        return "unknown";
    }
    let stop = path.point_at(ev_s);
    let mut best: Option<&Light> = None;
    let mut best_d = f64::INFINITY;
    for l in lights {
        if to_ego(pose, l.x, l.y).x < 0.0 {
            continue;
        }
        let d = (l.x - stop.x).hypot(l.y - stop.y);
        if d < best_d {
            best_d = d;
            best = Some(l);
        }
    }
    match best {
        Some(l) if best_d < 22.0 + 0.15 * l.range => &l.state,
        _ => "unknown",
    }
}
