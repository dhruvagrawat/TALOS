//! Bandwidth budget allocator: fps / JPEG quality / scale per camera, by priority.

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SensorBudgetInput {
    pub id: String,
    #[serde(default)]
    pub priority: Option<f64>,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub max_fps: Option<f64>,
    #[serde(default)]
    pub min_fps: Option<f64>,
    #[serde(default)]
    pub calibration: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct StreamConfig {
    pub fps: f64,
    pub quality: f64,
    pub scale: f64,
    pub kbps: f64,
}

const LADDER: [(f64, f64); 7] = [
    (0.75, 1.0),
    (0.6, 1.0),
    (0.6, 0.75),
    (0.5, 0.75),
    (0.5, 0.5),
    (0.4, 0.5),
    (0.35, 0.4),
];

pub fn estimate_kbps(
    width: f64,
    height: f64,
    fps: f64,
    quality: f64,
    scale: f64,
    calibration: f64,
) -> f64 {
    let bpp = (0.25 + 1.6 * quality * quality) * calibration;
    (width * height * scale * scale * bpp * fps) / 1000.0
}

/// Returns (sensor id, config) in input order.
pub fn allocate_bandwidth(
    sensors: &[SensorBudgetInput],
    total_kbps: f64,
) -> Vec<(String, StreamConfig)> {
    if sensors.is_empty() {
        return Vec::new();
    }
    let weights: Vec<f64> = sensors
        .iter()
        .map(|s| s.priority.unwrap_or(1.0).max(0.5).powf(1.5))
        .collect();
    let sum: f64 = weights.iter().sum();
    sensors
        .iter()
        .zip(&weights)
        .map(|(s, w)| {
            let share = total_kbps * w / sum;
            let max_fps = s.max_fps.unwrap_or(if s.priority.unwrap_or(0.0) >= 4.0 {
                30.0
            } else {
                15.0
            });
            let min_fps = s.min_fps.unwrap_or(2.0);
            let cal = s.calibration.unwrap_or(1.0);
            let mut steps: Vec<f64> = Vec::with_capacity(6);
            for f in [
                max_fps,
                (max_fps * 0.66).round(),
                (max_fps / 2.0).round(),
                (max_fps / 3.0).round(),
                5.0,
                min_fps,
            ] {
                if f >= min_fps && !steps.contains(&f) {
                    steps.push(f);
                }
            }
            let mut pick = None;
            'outer: for &fps in &steps {
                for &(quality, scale) in &LADDER {
                    let kbps = estimate_kbps(s.width, s.height, fps, quality, scale, cal);
                    if kbps <= share {
                        pick = Some(StreamConfig {
                            fps,
                            quality,
                            scale,
                            kbps,
                        });
                        break 'outer;
                    }
                }
            }
            let mut p = pick.unwrap_or_else(|| {
                let (quality, scale) = LADDER[LADDER.len() - 1];
                StreamConfig {
                    fps: min_fps,
                    quality,
                    scale,
                    kbps: estimate_kbps(s.width, s.height, min_fps, quality, scale, cal),
                }
            });
            p.kbps = p.kbps.round();
            (s.id.clone(), p)
        })
        .collect()
}
