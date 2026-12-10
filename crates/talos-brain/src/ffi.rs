//! Minimal, dependency-free ABI used by the WebAssembly build (and usable from C).
//!
//! Protocol: the host writes a UTF-8 JSON argument into the input buffer returned by
//! `talos_input(len)`, calls `talos_call(handle, method, len)` and reads the JSON
//! envelope `{"r": result, "ev": [safety transitions]}` (or `{"error": "..."}`) of the
//! returned length from `talos_output()`. No per-call allocation crosses the boundary.

use crate::autopilot::{Autopilot, AutopilotConfig, TickInput};
use crate::budget::{allocate_bandwidth, SensorBudgetInput};
use crate::camera::CameraConfig;
use crate::geometry::{Pose, Vec2};
use crate::path::{Path, PathSpec};
use crate::roadgraph::{GraphSpec, LaneOptions, RoadGraph};
use serde::Deserialize;
use serde_json::{json, Value};
use std::cell::RefCell;

pub mod method {
    pub const NEW: u32 = 0;
    pub const DROP: u32 = 1;
    pub const ADD_CAMERA: u32 = 2;
    pub const REMOVE_CAMERA: u32 = 3;
    pub const SET_ROUTE: u32 = 4;
    pub const SET_CRITICAL_SENSORS: u32 = 5;
    pub const ENGAGE: u32 = 6;
    pub const DISENGAGE: u32 = 7;
    pub const OVERRIDE: u32 = 8;
    pub const RESET_FAULT: u32 = 9;
    pub const FILTER: u32 = 10;
    pub const HEALTH: u32 = 11;
    pub const TICK: u32 = 12;
    pub const STATE: u32 = 13;
    pub const SET_CRUISE_SPEED: u32 = 14;
    pub const ROUTE: u32 = 15;
    pub const ALLOCATE_BANDWIDTH: u32 = 16;
    pub const VERSION: u32 = 17;
    /// drain pending safety transitions (after a fast-path tick)
    pub const EVENTS: u32 = 18;
}

thread_local! {
    static SLOTS: RefCell<Vec<Option<Autopilot>>> = const { RefCell::new(Vec::new()) };
    static INPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Ensure the input buffer holds `len` bytes and return a pointer to it.
#[no_mangle]
pub extern "C" fn talos_input(len: usize) -> *mut u8 {
    INPUT.with(|b| {
        let mut b = b.borrow_mut();
        b.resize(len, 0);
        b.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn talos_output() -> *const u8 {
    OUTPUT.with(|b| b.borrow().as_ptr())
}

/// Execute `method` on autopilot `handle`; returns the length of the JSON written to the output buffer.
#[no_mangle]
pub extern "C" fn talos_call(handle: u32, method: u32, len: usize) -> usize {
    let arg = INPUT.with(|b| b.borrow()[..len].to_vec());
    let res = call(handle, method, &arg);
    OUTPUT.with(|o| {
        let mut o = o.borrow_mut();
        o.clear();
        match res {
            Ok(bytes) => o.extend_from_slice(&bytes),
            Err(e) => {
                serde_json::to_writer(&mut *o, &json!({ "error": e })).expect("serialise error")
            }
        }
        o.len()
    })
}

fn parse<'a, T: Deserialize<'a>>(arg: &'a [u8]) -> Result<T, String> {
    serde_json::from_slice(arg).map_err(|e| format!("bad argument: {e}"))
}

#[derive(Deserialize)]
struct Now {
    now: f64,
}
#[derive(Deserialize)]
struct Reason {
    #[serde(default)]
    reason: Option<String>,
}
#[derive(Deserialize)]
struct FilterArgs {
    cmd: Option<SteerAccel>,
    now: f64,
    speed: f64,
}
#[derive(Deserialize)]
struct SteerAccel {
    steer: f64,
    accel: f64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RouteArgs {
    graph: GraphSpec,
    pose: Pose,
    target: Vec2,
    #[serde(default)]
    lane: LaneOptions,
    #[serde(default)]
    start: Option<Vec2>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BudgetArgs {
    sensors: Vec<SensorBudgetInput>,
    total_kbps: f64,
}

/// Run `f` on the autopilot behind `handle`, if any.
pub fn with_autopilot<R>(handle: u32, f: impl FnOnce(&mut Autopilot) -> R) -> Option<R> {
    SLOTS.with(|s| {
        s.borrow_mut()
            .get_mut(handle as usize)
            .and_then(Option::as_mut)
            .map(f)
    })
}

/// Dispatch a call. Public so native hosts and tests can use the exact same entry point.
pub fn call(handle: u32, method: u32, arg: &[u8]) -> Result<Vec<u8>, String> {
    use method::*;
    match method {
        NEW => {
            let cfg: AutopilotConfig = if arg.is_empty() {
                AutopilotConfig::default()
            } else {
                parse(arg)?
            };
            let ap = Autopilot::new(cfg);
            let h = SLOTS.with(|s| {
                let mut s = s.borrow_mut();
                if let Some(i) = s.iter().position(Option::is_none) {
                    s[i] = Some(ap);
                    i
                } else {
                    s.push(Some(ap));
                    s.len() - 1
                }
            });
            return envelope::<()>(&json!(h), &[]);
        }
        ROUTE => {
            let a: RouteArgs = parse(arg)?;
            let g = RoadGraph::from_spec(&a.graph)?;
            let route = g.route_from_pose(&a.pose, a.target);
            let path = route
                .as_ref()
                .and_then(|r| g.build_lane_path(r, &a.lane, a.start));
            let ids: Option<Vec<&str>> =
                route.map(|r| r.iter().map(|&i| g.nodes[i].id.as_str()).collect());
            return envelope::<()>(
                &json!({ "route": ids, "path": path.map(|p| p.to_spec()) }),
                &[],
            );
        }
        ALLOCATE_BANDWIDTH => {
            let a: BudgetArgs = parse(arg)?;
            let out: serde_json::Map<String, Value> = allocate_bandwidth(&a.sensors, a.total_kbps)
                .into_iter()
                .map(|(id, c)| (id, serde_json::to_value(c).unwrap()))
                .collect();
            return envelope::<()>(&Value::Object(out), &[]);
        }
        VERSION => return envelope::<()>(&json!(env!("CARGO_PKG_VERSION")), &[]),
        _ => {}
    }

    SLOTS.with(|s| {
        let mut slots = s.borrow_mut();
        if method == DROP {
            if let Some(slot) = slots.get_mut(handle as usize) {
                *slot = None;
            }
            return envelope::<()>(&Value::Null, &[]);
        }
        let ap = slots
            .get_mut(handle as usize)
            .and_then(Option::as_mut)
            .ok_or_else(|| format!("no autopilot with handle {handle}"))?;
        let result: Value = match method {
            ADD_CAMERA => {
                let c: CameraConfig = parse(arg)?;
                ap.add_camera(&c);
                Value::Null
            }
            REMOVE_CAMERA => {
                let id: String = parse(arg)?;
                ap.remove_camera(&id);
                Value::Null
            }
            SET_ROUTE => {
                let spec: Option<PathSpec> = parse(arg)?;
                let path = spec.map(Path::from_spec).transpose()?;
                ap.set_route(path);
                Value::Null
            }
            SET_CRITICAL_SENSORS => {
                ap.safety.set_critical_sensors(parse(arg)?);
                Value::Null
            }
            ENGAGE => {
                let a: Now = parse(arg)?;
                serde_json::to_value(ap.engage(a.now)).unwrap()
            }
            DISENGAGE => {
                let a: Reason = parse(arg)?;
                ap.disengage(a.reason.as_deref().unwrap_or("driver request"));
                Value::Null
            }
            OVERRIDE => {
                let a: Reason = parse(arg)?;
                ap.safety
                    .override_by(a.reason.as_deref().unwrap_or("driver input"));
                Value::Null
            }
            RESET_FAULT => {
                ap.safety.reset_fault();
                Value::Null
            }
            FILTER => {
                let a: FilterArgs = parse(arg)?;
                serde_json::to_value(ap.safety.filter(
                    a.cmd.map(|c| (c.steer, c.accel)),
                    a.now,
                    a.speed,
                ))
                .unwrap()
            }
            HEALTH => {
                let a: Now = parse(arg)?;
                serde_json::to_value(ap.safety.health(a.now)).unwrap()
            }
            TICK => {
                let input: TickInput = parse(arg)?;
                ap.tick(&input);
                // serialise straight from the borrowed view: no intermediate Value tree
                let events = std::mem::take(&mut ap.safety.events);
                let mut out = Vec::with_capacity(2048);
                out.extend_from_slice(b"{\"r\":");
                serde_json::to_writer(&mut out, &ap.output()).map_err(|e| e.to_string())?;
                if !events.is_empty() {
                    out.extend_from_slice(b",\"ev\":");
                    serde_json::to_writer(&mut out, &events).map_err(|e| e.to_string())?;
                }
                out.push(b'}');
                return Ok(out);
            }
            STATE => json!({
                "state": ap.safety.state,
                "reason": ap.safety.reason,
                "active": ap.safety.active(),
                "sensorTimeoutMs": ap.safety.cfg.sensor_timeout_ms,
                "criticalSensors": ap.safety.cfg.critical_sensors,
                "hasRoute": ap.planner.path.is_some(),
                "cameras": ap.cameras.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(),
            }),
            SET_CRUISE_SPEED => {
                let v: f64 = parse(arg)?;
                ap.planner.set_cruise_speed(v);
                Value::Null
            }
            EVENTS => Value::Null, // events are attached to every envelope below
            m => return Err(format!("unknown method {m}")),
        };
        let events = std::mem::take(&mut ap.safety.events);
        envelope(&result, &events)
    })
}

fn envelope<E: serde::Serialize>(r: &Value, events: &[E]) -> Result<Vec<u8>, String> {
    let v = if events.is_empty() {
        json!({ "r": r })
    } else {
        json!({ "r": r, "ev": events })
    };
    serde_json::to_vec(&v).map_err(|e| e.to_string())
}
