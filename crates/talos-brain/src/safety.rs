//! Safety supervisor: the last, deterministic layer between any planner and the actuators.

use crate::geometry::clamp;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum SafetyState {
    /// human drives, TALOS only observes
    Disengaged,
    Engaged,
    /// engaged with a speed cap: a non-critical sensor is stale
    Degraded,
    /// minimal-risk manoeuvre: controlled stop in lane
    Mrm,
    /// stopped, needs a human reset
    Fault,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SafetyConfig {
    pub critical_sensors: Vec<String>,
    pub sensor_timeout_ms: f64,
    pub planner_timeout_ms: f64,
    pub max_steer: f64,
    pub max_steer_rate: f64,
    pub max_jerk: f64,
    pub degraded_speed: f64,
    pub mrm_decel: f64,
}

impl Default for SafetyConfig {
    fn default() -> Self {
        Self {
            critical_sensors: vec!["front".into()],
            sensor_timeout_ms: 400.0,
            planner_timeout_ms: 300.0,
            max_steer: 0.6,
            max_steer_rate: 0.7,
            max_jerk: 4.0,
            degraded_speed: 8.0,
            mrm_decel: 3.0,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Health {
    pub ok: bool,
    pub missing_critical: Vec<String>,
    pub stale: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct SafetyEvent {
    pub state: SafetyState,
    pub prev: SafetyState,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Command {
    pub steer: f64,
    pub accel: f64,
    pub state: SafetyState,
    pub reason: String,
    pub active: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct EngageResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Clone, Debug)]
pub struct SafetySupervisor {
    pub cfg: SafetyConfig,
    pub state: SafetyState,
    pub reason: String,
    /// insertion-ordered (id, last seen ms)
    sensors: Vec<(String, f64)>,
    last_planner: f64,
    last_steer: f64,
    last_accel: f64,
    last_t: f64,
    /// state transitions since the last drain
    pub events: Vec<SafetyEvent>,
}

impl SafetySupervisor {
    pub fn new(cfg: SafetyConfig) -> Self {
        Self {
            cfg,
            state: SafetyState::Disengaged,
            reason: "startup".into(),
            sensors: Vec::new(),
            last_planner: 0.0,
            last_steer: 0.0,
            last_accel: 0.0,
            last_t: 0.0,
            events: Vec::new(),
        }
    }

    fn set(&mut self, state: SafetyState, reason: String) {
        if state == self.state && reason == self.reason {
            return;
        }
        let prev = self.state;
        self.state = state;
        self.reason = reason.clone();
        self.events.push(SafetyEvent {
            state,
            prev,
            reason,
        });
    }

    pub fn set_critical_sensors(&mut self, ids: Vec<String>) {
        self.cfg.critical_sensors = ids;
    }

    pub fn heartbeat_sensor(&mut self, id: &str, now: f64) {
        if let Some(e) = self.sensors.iter_mut().find(|e| e.0 == id) {
            e.1 = now;
        } else {
            self.sensors.push((id.to_string(), now));
        }
    }

    pub fn health(&self, now: f64) -> Health {
        let timeout = self.cfg.sensor_timeout_ms;
        let seen = |id: &str| self.sensors.iter().find(|e| e.0 == id).map(|e| e.1);
        let missing_critical: Vec<String> = self
            .cfg
            .critical_sensors
            .iter()
            .filter(|id| seen(id).map_or(true, |t| now - t > timeout))
            .cloned()
            .collect();
        let stale = self
            .sensors
            .iter()
            .filter(|(id, t)| now - t > timeout && !self.cfg.critical_sensors.contains(id))
            .map(|(id, _)| id.clone())
            .collect();
        Health {
            ok: missing_critical.is_empty(),
            missing_critical,
            stale,
        }
    }

    pub fn engage(&mut self, now: f64) -> EngageResult {
        let h = self.health(now);
        if !h.ok {
            return EngageResult {
                ok: false,
                reason: Some(format!(
                    "critical sensor offline: {}",
                    h.missing_critical.join(", ")
                )),
            };
        }
        if self.state == SafetyState::Fault {
            return EngageResult {
                ok: false,
                reason: Some("fault latched — reset required".into()),
            };
        }
        self.set(SafetyState::Engaged, "engaged by driver".into());
        EngageResult {
            ok: true,
            reason: None,
        }
    }

    pub fn disengage(&mut self, reason: &str) {
        self.set(SafetyState::Disengaged, reason.into());
    }

    /// Driver touched steering/brake/throttle. Always wins.
    pub fn override_by(&mut self, kind: &str) {
        if self.state != SafetyState::Disengaged {
            self.set(SafetyState::Disengaged, format!("override: {kind}"));
        }
    }

    pub fn reset_fault(&mut self) {
        if self.state == SafetyState::Fault {
            self.set(SafetyState::Disengaged, "fault reset".into());
        }
    }

    pub fn active(&self) -> bool {
        matches!(
            self.state,
            SafetyState::Engaged | SafetyState::Degraded | SafetyState::Mrm
        )
    }

    /// Filter a planner command (`None` if the planner produced nothing). `now` in ms.
    pub fn filter(&mut self, cmd: Option<(f64, f64)>, now: f64, speed: f64) -> Command {
        let c = self.cfg.clone();
        let dt = if self.last_t != 0.0 {
            clamp((now - self.last_t) / 1000.0, 0.001, 0.2)
        } else {
            0.05
        };
        if cmd.is_some() {
            self.last_planner = now;
        }

        if self.active() {
            let h = self.health(now);
            let planner_alive = now - self.last_planner < c.planner_timeout_ms;
            if !h.ok || !planner_alive {
                if self.state != SafetyState::Mrm {
                    let why = if !h.ok {
                        format!("lost {}", h.missing_critical.join(", "))
                    } else {
                        "planner timeout".into()
                    };
                    self.set(SafetyState::Mrm, why);
                }
            } else if self.state == SafetyState::Mrm {
                // latched until stopped
            } else if !h.stale.is_empty() {
                self.set(
                    SafetyState::Degraded,
                    format!("stale: {}", h.stale.join(", ")),
                );
            } else if self.state == SafetyState::Degraded {
                self.set(SafetyState::Engaged, "sensors recovered".into());
            }
        }

        let (mut steer, mut accel);
        match self.state {
            SafetyState::Engaged | SafetyState::Degraded => {
                steer = cmd.map_or(self.last_steer, |c| c.0);
                accel = cmd.map_or(-c.mrm_decel, |c| c.1);
                if self.state == SafetyState::Degraded && speed > c.degraded_speed {
                    accel = accel.min(-1.0);
                }
            }
            SafetyState::Mrm => {
                steer = cmd.map_or(self.last_steer * 0.9, |c| c.0);
                accel = -c.mrm_decel;
                if speed < 0.1 {
                    let why = format!("stopped after MRM ({})", self.reason);
                    self.set(SafetyState::Fault, why);
                }
            }
            SafetyState::Fault => {
                steer = self.last_steer;
                accel = -c.mrm_decel;
            }
            SafetyState::Disengaged => {
                self.last_steer = 0.0;
                self.last_accel = 0.0;
                self.last_t = now;
                return Command {
                    steer: 0.0,
                    accel: 0.0,
                    state: self.state,
                    reason: self.reason.clone(),
                    active: false,
                };
            }
        }

        if speed < 0.2 && self.last_accel < -1.0 {
            self.last_accel = -1.0;
        }
        let max_ds = c.max_steer_rate * dt;
        steer = clamp(
            clamp(steer, -c.max_steer, c.max_steer),
            self.last_steer - max_ds,
            self.last_steer + max_ds,
        );
        if accel > self.last_accel {
            accel = accel.min(self.last_accel + c.max_jerk * dt);
        }
        self.last_steer = steer;
        self.last_accel = accel;
        self.last_t = now;
        Command {
            steer,
            accel,
            state: self.state,
            reason: self.reason.clone(),
            active: true,
        }
    }
}
