//! Coordinate conventions (identical to `@talos/autopilot`):
//! * World frame: x, y in metres, yaw in radians; heading = (cos yaw, sin yaw).
//! * Ego frame: x forward, y to the RIGHT. Positive steering turns right.

use serde::{Deserialize, Serialize};

pub const DEG: f64 = std::f64::consts::PI / 180.0;

#[inline]
pub fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

#[inline]
pub fn wrap_angle(a: f64) -> f64 {
    a.sin().atan2(a.cos())
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Vec2 {
    pub x: f64,
    pub y: f64,
}

impl Vec2 {
    pub const fn new(x: f64, y: f64) -> Self {
        Self { x, y }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Pose {
    pub x: f64,
    pub y: f64,
    pub yaw: f64,
}

/// World point -> ego frame (x forward, y right).
#[inline]
pub fn to_ego(pose: &Pose, x: f64, y: f64) -> Vec2 {
    let dx = x - pose.x;
    let dy = y - pose.y;
    let (s, c) = pose.yaw.sin_cos();
    Vec2::new(dx * c + dy * s, -dx * s + dy * c)
}

/// Ego point -> world frame.
#[inline]
pub fn to_world(pose: &Pose, ex: f64, ey: f64) -> Vec2 {
    let (s, c) = pose.yaw.sin_cos();
    Vec2::new(pose.x + ex * c - ey * s, pose.y + ex * s + ey * c)
}

/// Kinematic vehicle state used by the bicycle model.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
pub struct VehicleState {
    pub x: f64,
    pub y: f64,
    pub yaw: f64,
    pub v: f64,
}

/// Kinematic bicycle model step.
pub fn bicycle_step(st: &mut VehicleState, steer: f64, accel: f64, dt: f64, wheelbase: f64) {
    st.v = (st.v + accel * dt).max(0.0);
    st.yaw = wrap_angle(st.yaw + (st.v / wheelbase) * steer.tan() * dt);
    st.x += st.v * st.yaw.cos() * dt;
    st.y += st.v * st.yaw.sin() * dt;
}

/// Equirectangular projection: x = east, y = SOUTH (metres).
#[derive(Clone, Copy, Debug)]
pub struct LocalProjection {
    pub lat0: f64,
    pub lon0: f64,
    m_per_deg_lat: f64,
    m_per_deg_lon: f64,
}

impl LocalProjection {
    pub fn new(lat0: f64, lon0: f64) -> Self {
        Self {
            lat0,
            lon0,
            m_per_deg_lat: 111_320.0,
            m_per_deg_lon: 111_320.0 * (lat0 * DEG).cos(),
        }
    }
    pub fn to_local(&self, lat: f64, lon: f64) -> Vec2 {
        Vec2::new(
            (lon - self.lon0) * self.m_per_deg_lon,
            -(lat - self.lat0) * self.m_per_deg_lat,
        )
    }
    pub fn to_lat_lon(&self, x: f64, y: f64) -> (f64, f64) {
        (
            self.lat0 - y / self.m_per_deg_lat,
            self.lon0 + x / self.m_per_deg_lon,
        )
    }
    pub fn heading_to_yaw(heading_deg: f64) -> f64 {
        wrap_angle((heading_deg - 90.0) * DEG)
    }
    pub fn yaw_to_heading(yaw: f64) -> f64 {
        ((yaw / DEG + 90.0) % 360.0 + 360.0) % 360.0
    }
}
