//! Native benchmark: replays a recorded scenario (written by scripts/bench-brain.mjs).
//! Prints {"tick_us": .., "with_json_us": ..} — median µs per control cycle.
use std::time::Instant;
use talos_brain::{Autopilot, AutopilotConfig, CameraConfig, Path, PathSpec, TickInput};

#[derive(serde::Deserialize)]
struct Tick {
    engage: bool,
    input: serde_json::Value,
}
#[derive(serde::Deserialize)]
struct Scenario {
    cameras: Vec<CameraConfig>,
    path: PathSpec,
    ticks: Vec<Tick>,
}

fn median(mut v: Vec<f64>) -> f64 {
    v.sort_by(f64::total_cmp);
    v[v.len() / 2]
}

fn main() {
    let mut args = std::env::args().skip(1);
    let file = args.next().expect("usage: bench <scenario.json> [passes]");
    let passes: usize = args.next().map_or(7, |p| p.parse().unwrap());
    let sc: Scenario = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
    let inputs: Vec<(bool, TickInput)> = sc
        .ticks
        .iter()
        .map(|t| (t.engage, serde_json::from_value(t.input.clone()).unwrap()))
        .collect();
    let raw: Vec<(bool, String)> = sc
        .ticks
        .iter()
        .map(|t| (t.engage, t.input.to_string()))
        .collect();
    let make = || {
        let mut ap = Autopilot::new(AutopilotConfig {
            cameras: sc.cameras.clone(),
            critical_sensors: Some(vec!["front".into()]),
            ..Default::default()
        });
        ap.set_route(Some(Path::from_spec(sc.path.clone()).unwrap()));
        ap
    };
    let n = inputs.len() as f64;
    let (mut pure, mut io, mut each) = (Vec::new(), Vec::new(), Vec::new());
    for p in 0..=passes {
        let mut ap = make();
        let t0 = Instant::now();
        for (engage, input) in &inputs {
            let t1 = Instant::now();
            ap.tick(input);
            std::hint::black_box(&ap.last_command);
            if p > 0 {
                each.push(t1.elapsed().as_secs_f64() * 1e6);
            }
            if *engage {
                ap.engage(input.t);
            }
        }
        let a = t0.elapsed().as_secs_f64() * 1e6 / n;
        let mut ap = make();
        let t0 = Instant::now();
        for (engage, json) in &raw {
            let input: TickInput = serde_json::from_str(json).unwrap();
            ap.tick(&input);
            std::hint::black_box(serde_json::to_vec(&ap.output()).unwrap());
            if *engage {
                ap.engage(input.t);
            }
        }
        let b = t0.elapsed().as_secs_f64() * 1e6 / n;
        if p > 0 {
            pure.push(a);
            io.push(b);
        }
    }
    each.sort_by(f64::total_cmp);
    let p99 = each[each.len() * 99 / 100];
    let max = each[each.len() - 1];
    println!(
        "{{\"tick_us\":{:.3},\"with_json_us\":{:.3},\"p99_us\":{:.3},\"max_us\":{:.3}}}",
        median(pure),
        median(io),
        p99,
        max
    );
}
