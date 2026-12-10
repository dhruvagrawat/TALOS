//! # talos-brain
//!
//! The TALOS driving brain in Rust: monocular camera ranging, multi-camera tracking,
//! A* routing and lane paths, a pure-pursuit + IDM planner with traffic-light handling
//! and emergency braking, and a deterministic safety supervisor.
//!
//! It is a line-by-line port of `@talos/autopilot` (JavaScript), kept in lock-step by a
//! parity test, and compiles to:
//! * a native library (`rlib`/`cdylib`) for the vehicle's edge computer, and
//! * WebAssembly (`wasm32-unknown-unknown`) used by TALOS Core (Node) and the browser
//!   simulator through `@talos/brain`.
//!
//! No allocation-heavy abstractions, no unsafe, no async: one `tick()` per control cycle.

pub mod autopilot;
pub mod budget;
pub mod camera;
pub mod fastpath;
pub mod ffi;
pub mod geometry;
pub mod path;
pub mod planner;
pub mod roadgraph;
pub mod safety;
pub mod tracker;

pub use autopilot::{Autopilot, AutopilotConfig, TickInput};
pub use camera::{CameraConfig, CameraModel, Detection, Mount};
pub use geometry::{Pose, Vec2};
pub use path::{Path, PathSpec};
pub use planner::{idm_accel, Plan, Planner, PlannerMode, PlannerOptions};
pub use roadgraph::{LaneOptions, RoadGraph};
pub use safety::{SafetyConfig, SafetyState, SafetySupervisor};
pub use tracker::Tracker;
