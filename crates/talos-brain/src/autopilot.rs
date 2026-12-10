//! The complete driving brain behind one call: detections -> tracks -> plan -> safe command.

use crate::camera::{CameraConfig, CameraModel, Detection};
use crate::geometry::Pose;
use crate::path::Path;
use crate::planner::{Plan, Planner, PlannerMode, PlannerOptions};
use crate::safety::{Command, EngageResult, SafetyConfig, SafetySupervisor};
use crate::tracker::{Light, Track, Tracker};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AutopilotConfig {
    pub cameras: Vec<CameraConfig>,
    pub planner: PlannerOptions,
    pub safety: SafetyConfig,
    pub critical_sensors: Option<Vec<String>>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct TickInput {
    pub t: f64,
    pub pose: Pose,
    pub speed: f64,
    /// (camera id, detections) in arrival order
    #[serde(default)]
    pub detections: Vec<(String, Vec<Detection>)>,
    #[serde(default)]
    pub r#override: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct TickOutput<'a> {
    pub t: f64,
    pub plan: &'a Plan,
    pub command: &'a Command,
    pub tracks: Vec<&'a Track>,
    pub lights: &'a [Light],
}

#[derive(Clone, Debug)]
pub struct Autopilot {
    pub cameras: Vec<CameraModel>,
    pub tracker: Tracker,
    pub planner: Planner,
    pub safety: SafetySupervisor,
    pub last_t: f64,
    pub last_plan: Option<Plan>,
    pub last_command: Option<Command>,
}

impl Autopilot {
    pub fn new(cfg: AutopilotConfig) -> Self {
        let mut ap = Self {
            cameras: Vec::new(),
            tracker: Tracker::default(),
            planner: Planner::new(cfg.planner),
            safety: SafetySupervisor::new(cfg.safety),
            last_t: 0.0,
            last_plan: None,
            last_command: None,
        };
        for c in &cfg.cameras {
            ap.add_camera(c);
        }
        if let Some(cs) = cfg.critical_sensors {
            ap.safety.set_critical_sensors(cs);
        }
        ap
    }

    pub fn add_camera(&mut self, c: &CameraConfig) {
        let cam = CameraModel::new(c);
        match self.cameras.iter_mut().find(|x| x.id == c.id) {
            Some(slot) => *slot = cam,
            None => self.cameras.push(cam),
        }
    }

    pub fn remove_camera(&mut self, id: &str) {
        self.cameras.retain(|c| c.id != id);
    }

    pub fn set_route(&mut self, path: Option<Path>) {
        self.planner.set_path(path);
    }

    pub fn engage(&mut self, now: f64) -> EngageResult {
        if self.planner.path.is_none() {
            return EngageResult {
                ok: false,
                reason: Some("set a destination first".into()),
            };
        }
        self.safety.engage(now)
    }

    pub fn disengage(&mut self, reason: &str) {
        self.safety.disengage(reason);
    }

    /// One control cycle. The result is kept in `last_plan` / `last_command`.
    pub fn tick(&mut self, input: &TickInput) {
        if let Some(kind) = &input.r#override {
            self.safety.override_by(kind);
        }
        let mut frames: Vec<(&CameraModel, &[Detection])> =
            Vec::with_capacity(input.detections.len());
        for (id, dets) in &input.detections {
            if let Some(cam) = self.cameras.iter().find(|c| &c.id == id) {
                self.safety.heartbeat_sensor(id, input.t);
                frames.push((cam, dets.as_slice()));
            }
        }
        self.tracker.update(&input.pose, frames, input.t);
        let objects: Vec<&Track> = self.tracker.confirmed().collect();
        let plan = self
            .planner
            .step(&input.pose, input.speed, &objects, &self.tracker.lights);
        let command = self
            .safety
            .filter(Some((plan.steer, plan.accel)), input.t, input.speed);
        if plan.mode == PlannerMode::Arrived && self.safety.active() && input.speed < 0.2 {
            self.safety.disengage("arrived at destination");
        }
        self.last_t = input.t;
        self.last_plan = Some(plan);
        self.last_command = Some(command);
    }

    /// View of the last tick, ready to serialise.
    pub fn output(&self) -> Option<TickOutput<'_>> {
        Some(TickOutput {
            t: self.last_t,
            plan: self.last_plan.as_ref()?,
            command: self.last_command.as_ref()?,
            tracks: self.tracker.confirmed().collect(),
            lights: &self.tracker.lights,
        })
    }
}
