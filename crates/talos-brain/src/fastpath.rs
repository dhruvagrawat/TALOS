//! Zero-JSON tick for the WebAssembly host: inputs and outputs are flat `f64` arrays.
//!
//! The JSON entry point (`ffi::call`, method TICK) costs more in (de)serialisation than
//! the driving logic itself. This path moves one control cycle across the boundary as
//! a few hundred numbers instead. Layouts (all f64):
//!
//! **input**: `t, x, y, yaw, speed, n_frames, { cam_index, n_dets, { cls, score|NaN, state, bx, by, bw, bh } * n_dets } * n_frames`
//!
//! **output**: `n_events_pending,
//!   plan: steer, accel, mode, target_speed, s, remaining, lateral_error, heading_error, look_x, look_y,
//!         lead_kind|-1, lead_gap, lead_speed, lead_id|NaN, lead_cls|-1, lead_ttc|NaN,
//!         signal_event_index|-1, signal_distance, signal_state,
//!         aeb?(0/1), aeb_ttc, aeb_gap, aeb_id, aeb_cls,
//!   command: steer, accel, state, active,
//!   n_tracks, { id, cls, x, y, vx, vy, t, hits, range, cam_index, length } * n,
//!   n_lights, { x, y, range, ego_x, ego_y, state, cam_index } * n`
//!
//! Codes are shared with packages/brain/src/index.js (`CLS`, `LIGHT`, `MODE`, `STATE`, `LEAD`).

use crate::autopilot::{Autopilot, TickInput};
use crate::camera::Detection;
use crate::geometry::Pose;
use crate::planner::{LeadKind, PlannerMode};
use crate::safety::SafetyState;
use std::cell::RefCell;

pub const CLS: [&str; 7] = [
    "car",
    "truck",
    "bus",
    "person",
    "bicycle",
    "motorcycle",
    "traffic_light",
];
pub const LIGHT: [&str; 5] = ["", "red", "yellow", "green", "unknown"];

fn mode_code(m: PlannerMode) -> f64 {
    m as u8 as f64
}
fn state_code(s: SafetyState) -> f64 {
    s as u8 as f64
}
fn lead_code(k: LeadKind) -> f64 {
    k as u8 as f64
}
fn cls_code(c: &str) -> f64 {
    CLS.iter().position(|x| *x == c).map_or(-1.0, |i| i as f64)
}
fn light_code(s: &str) -> f64 {
    LIGHT.iter().position(|x| *x == s).map_or(4.0, |i| i as f64)
}

thread_local! {
    static IN: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
    static OUT: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
    static SCRATCH: RefCell<TickInput> = RefCell::new(TickInput {
        t: 0.0, pose: Pose::default(), speed: 0.0, detections: Vec::new(), r#override: None,
    });
}

#[no_mangle]
pub extern "C" fn talos_f64_input(n: usize) -> *mut f64 {
    IN.with(|b| {
        let mut b = b.borrow_mut();
        b.resize(n, 0.0);
        b.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn talos_f64_output() -> *const f64 {
    OUT.with(|b| b.borrow().as_ptr())
}

/// Returns the number of f64 written to the output buffer, or 0 if the handle is invalid.
#[no_mangle]
pub extern "C" fn talos_tick_f64(handle: u32, n: usize) -> usize {
    crate::ffi::with_autopilot(handle, |ap| {
        IN.with(|inp| {
            SCRATCH.with(|sc| {
                let mut input = sc.borrow_mut();
                decode(&inp.borrow()[..n], ap, &mut input);
                ap.tick(&input);
                OUT.with(|out| {
                    let mut out = out.borrow_mut();
                    out.clear();
                    encode(ap, &mut out);
                    out.len()
                })
            })
        })
    })
    .unwrap_or(0)
}

fn decode(a: &[f64], ap: &Autopilot, input: &mut TickInput) {
    input.t = a[0];
    input.pose = Pose {
        x: a[1],
        y: a[2],
        yaw: a[3],
    };
    input.speed = a[4];
    input.r#override = None;
    let frames = a[5] as usize;
    // reuse per-camera detection vectors across ticks
    input.detections.truncate(frames);
    let mut i = 6;
    for f in 0..frames {
        let cam = a[i] as usize;
        let n = a[i + 1] as usize;
        i += 2;
        let id = ap.cameras.get(cam).map_or("", |c| c.id.as_str());
        if f >= input.detections.len() {
            input
                .detections
                .push((String::new(), Vec::with_capacity(n)));
        }
        let (slot_id, dets) = &mut input.detections[f];
        if slot_id != id {
            slot_id.clear();
            slot_id.push_str(id);
        }
        dets.clear();
        for _ in 0..n {
            let cls = CLS.get(a[i] as usize).copied().unwrap_or("");
            let score = if a[i + 1].is_nan() {
                None
            } else {
                Some(a[i + 1])
            };
            let state = match a[i + 2] as usize {
                0 => None,
                s => LIGHT.get(s).map(|x| x.to_string()),
            };
            dets.push(Detection {
                bbox: [a[i + 3], a[i + 4], a[i + 5], a[i + 6]],
                cls: cls.to_string(),
                score,
                state,
            });
            i += 7;
        }
    }
}

fn encode(ap: &mut Autopilot, o: &mut Vec<f64>) {
    let nan = f64::NAN;
    o.push(ap.safety.events.len() as f64);
    let plan = ap.last_plan.as_ref().expect("tick ran");
    o.extend_from_slice(&[
        plan.steer,
        plan.accel,
        mode_code(plan.mode),
        plan.target_speed,
        plan.s.unwrap_or(nan),
        plan.remaining.unwrap_or(nan),
        plan.lateral_error.unwrap_or(nan),
        plan.heading_error.unwrap_or(nan),
        plan.lookahead.map_or(nan, |p| p.x),
        plan.lookahead.map_or(nan, |p| p.y),
    ]);
    match &plan.lead {
        Some(l) => o.extend_from_slice(&[
            lead_code(l.kind),
            l.gap,
            l.speed,
            l.id.map_or(nan, |x| x as f64),
            l.cls.as_deref().map_or(-1.0, cls_code),
            l.ttc.unwrap_or(nan),
        ]),
        None => o.extend_from_slice(&[-1.0, nan, nan, nan, -1.0, nan]),
    }
    match &plan.signal {
        Some(s) => {
            let idx = ap
                .planner
                .path
                .as_ref()
                .and_then(|p| p.events.iter().position(|e| e.node_id == s.node_id))
                .map_or(-1.0, |i| i as f64);
            o.extend_from_slice(&[idx, s.distance, light_code(&s.state)]);
        }
        None => o.extend_from_slice(&[-1.0, nan, nan]),
    }
    match &plan.aeb {
        Some(a) => o.extend_from_slice(&[
            1.0,
            a.ttc,
            a.gap,
            a.id.map_or(nan, |x| x as f64),
            a.cls.as_deref().map_or(-1.0, cls_code),
        ]),
        None => o.extend_from_slice(&[0.0, nan, nan, nan, -1.0]),
    }
    let c = ap.last_command.as_ref().expect("tick ran");
    o.extend_from_slice(&[
        c.steer,
        c.accel,
        state_code(c.state),
        if c.active { 1.0 } else { 0.0 },
    ]);
    let cam_index = |id: &str| {
        ap.cameras
            .iter()
            .position(|c| c.id == id)
            .map_or(-1.0, |i| i as f64)
    };
    let n_at = o.len();
    o.push(0.0);
    let mut n = 0;
    for tr in ap.tracker.confirmed() {
        o.extend_from_slice(&[
            tr.id as f64,
            cls_code(&tr.cls),
            tr.x,
            tr.y,
            tr.vx,
            tr.vy,
            tr.t,
            tr.hits as f64,
            tr.range,
            cam_index(&tr.camera),
            tr.length,
        ]);
        n += 1;
    }
    o[n_at] = n as f64;
    o.push(ap.tracker.lights.len() as f64);
    for l in &ap.tracker.lights {
        o.extend_from_slice(&[
            l.x,
            l.y,
            l.range,
            l.ego_x,
            l.ego_y,
            light_code(&l.state),
            cam_index(&l.camera),
        ]);
    }
}
