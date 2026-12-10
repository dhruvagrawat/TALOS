//! Pinhole camera model + monocular ranging. Camera frame: forward, right, down.

use crate::geometry::DEG;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Mount {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    /// degrees, + = right
    pub yaw: f64,
    /// degrees, + = down
    pub pitch: f64,
}

impl Default for Mount {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            z: 1.3,
            yaw: 0.0,
            pitch: 0.0,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CameraConfig {
    pub id: String,
    pub width: f64,
    pub height: f64,
    /// horizontal field of view, degrees
    pub fov: f64,
    #[serde(default)]
    pub mount: Mount,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Detection {
    /// [x, y, w, h] in pixels
    pub bbox: [f64; 4],
    pub cls: String,
    #[serde(default)]
    pub score: Option<f64>,
    #[serde(default)]
    pub state: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum RangeMethod {
    GroundPlane,
    ObjectHeight,
}

#[derive(Clone, Copy, Debug)]
pub struct Located {
    pub x: f64,
    pub y: f64,
    pub range: f64,
    pub method: RangeMethod,
}

#[derive(Clone, Copy, Debug)]
pub struct Ray {
    pub f: f64,
    pub r: f64,
    pub d: f64,
}

#[derive(Clone, Debug)]
pub struct CameraModel {
    pub id: String,
    pub width: f64,
    pub height: f64,
    pub fov: f64,
    pub mount: Mount,
    pub fx: f64,
    pub fy: f64,
    pub cx: f64,
    pub cy: f64,
    sin_yaw: f64,
    cos_yaw: f64,
    sin_pitch: f64,
    cos_pitch: f64,
}

impl CameraModel {
    pub fn new(c: &CameraConfig) -> Self {
        let fx = c.width / 2.0 / ((c.fov * DEG) / 2.0).tan();
        let (sin_yaw, cos_yaw) = (c.mount.yaw * DEG).sin_cos();
        let (sin_pitch, cos_pitch) = (c.mount.pitch * DEG).sin_cos();
        Self {
            id: c.id.clone(),
            width: c.width,
            height: c.height,
            fov: c.fov,
            mount: c.mount,
            fx,
            fy: fx,
            cx: c.width / 2.0,
            cy: c.height / 2.0,
            sin_yaw,
            cos_yaw,
            sin_pitch,
            cos_pitch,
        }
    }

    /// Ray through pixel (u, v) in the ego frame (forward, right, down-positive).
    #[inline]
    pub fn ray_ego(&self, u: f64, v: f64) -> Ray {
        let xn = (u - self.cx) / self.fx;
        let yn = (v - self.cy) / self.fy;
        let (cp, sp) = (self.cos_pitch, self.sin_pitch);
        let f = cp - yn * sp;
        let r = xn;
        let d = sp + yn * cp;
        let (cy, sy) = (self.cos_yaw, self.sin_yaw);
        Ray {
            f: f * cy - r * sy,
            r: f * sy + r * cy,
            d,
        }
    }

    /// Project an ego point (x fwd, y right, z up) to pixels: (u, v, depth). `None` if behind.
    pub fn project(&self, x: f64, y: f64, z: f64) -> Option<(f64, f64, f64)> {
        let dx = x - self.mount.x;
        let dy = y - self.mount.y;
        let dz = self.mount.z - z;
        let (cy, sy) = (self.cos_yaw, self.sin_yaw);
        let fw = dx * cy + dy * sy;
        let rt = -dx * sy + dy * cy;
        let (cp, sp) = (self.cos_pitch, self.sin_pitch);
        let f = fw * cp + dz * sp;
        let d = -fw * sp + dz * cp;
        if f <= 0.1 {
            return None;
        }
        Some((self.cx + (rt / f) * self.fx, self.cy + (d / f) * self.fy, f))
    }

    /// Where a detection sits on the road (ego frame). Flat-ground ranging on the box
    /// bottom; known-object-height fallback when the bottom is clipped or above the horizon.
    pub fn locate(&self, det: &Detection) -> Option<Located> {
        let [bx, by, bw, bh] = det.bbox;
        let u = bx + bw / 2.0;
        let bottom = by + bh;
        let clipped = bottom >= self.height - 2.0;
        let ray = self.ray_ego(u, bottom);
        if !clipped && ray.d > 0.004 {
            let t = self.mount.z / ray.d;
            let x = self.mount.x + ray.f * t;
            let y = self.mount.y + ray.r * t;
            let range = x.hypot(y);
            if range < 150.0 {
                return Some(Located {
                    x,
                    y,
                    range,
                    method: RangeMethod::GroundPlane,
                });
            }
        }
        let h = object_height(&det.cls);
        if bh < 2.0 {
            return None;
        }
        let depth = (self.fy * h) / bh;
        let mid = self.ray_ego(u, by + bh / 2.0);
        let x = self.mount.x + mid.f * depth;
        let y = self.mount.y + mid.r * depth;
        Some(Located {
            x,
            y,
            range: x.hypot(y),
            method: RangeMethod::ObjectHeight,
        })
    }
}

/// Typical real-world heights (m) for the monocular fallback.
pub fn object_height(cls: &str) -> f64 {
    match cls {
        "car" => 1.5,
        "truck" | "bus" => 3.2,
        "person" => 1.7,
        "bicycle" => 1.6,
        "motorcycle" => 1.5,
        "traffic_light" => 1.0,
        "stop_sign" => 0.75,
        _ => 1.5,
    }
}

/// Typical footprint lengths (m) for bumper-to-bumper gaps.
pub fn object_length(cls: &str) -> f64 {
    match cls {
        "car" => 4.5,
        "truck" => 8.0,
        "bus" => 11.0,
        "person" => 0.6,
        "bicycle" => 1.8,
        "motorcycle" => 2.1,
        _ => 2.0,
    }
}
