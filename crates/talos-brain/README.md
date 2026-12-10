# talos-brain

The TALOS driving brain in Rust. It compiles to:

- **native code** for the vehicle's edge computer, with no GC pauses and no `unsafe`;
- **WebAssembly** (`wasm32-unknown-unknown`). The browser simulator and TALOS Core use this build through [`@talos/brain`](../../packages/brain).

It is a module-by-module port of the JavaScript reference implementation [`@talos/autopilot`](../../packages/autopilot). The two are kept identical by a parity test that compares their decisions on every tick of recorded drives. Benchmarks and the reasoning behind the port are in [docs/PERFORMANCE.md](../../docs/PERFORMANCE.md).

## Modules

| Module | What it does |
| --- | --- |
| `geometry` | Frames (world: x east / y south; ego: x forward / y right), transforms, kinematic bicycle model, local lat/lon projection |
| `path` | Arc-length polyline: projection with a search hint (O(1) per tick), look-ahead points, curvature, stop-line events, speed limits |
| `roadgraph` | Road network, A* by travel time, `route_from_pose` (no U-turn at the first node), lane-centre paths with Bézier corner fillets |
| `camera` | Pinhole model for any mounted camera; monocular ranging (flat ground, with an object-height fallback) |
| `tracker` | Multi-camera de-duplication, gated nearest-neighbour association, least-squares velocity |
| `planner` | Pure pursuit + Intelligent Driver Model over "virtual leads" (vehicles, crossing pedestrians, red lights, curves, destination), TTC emergency braking, traffic-light memory |
| `safety` | Supervisor state machine (DISENGAGED / ENGAGED / DEGRADED / MRM / FAULT), sensor and planner watchdogs, steering and jerk rate limits, driver override |
| `budget` | Per-camera fps / JPEG quality / resolution under a bandwidth budget |
| `autopilot` | Everything above behind one `tick()` |
| `ffi`, `fastpath` | The WebAssembly ABI: JSON for rare calls, flat `f64` buffers for the per-tick hot path |

## Using it natively

```toml
[dependencies]
talos-brain = { path = "crates/talos-brain" }
```

```rust
use talos_brain::*;

let mut ap = Autopilot::new(AutopilotConfig {
    cameras: vec![CameraConfig {
        id: "front".into(), width: 1280.0, height: 720.0, fov: 90.0,
        mount: Mount { x: 1.8, z: 1.3, ..Default::default() },
    }],
    critical_sensors: Some(vec!["front".into()]),
    ..Default::default()
});

// route on a road graph -> lane path
let graph = RoadGraph::from_spec(&spec)?; // or build it with add_node / add_edge
let route = graph.route_from_pose(&pose, Vec2::new(250.0, 120.0)).unwrap();
ap.set_route(graph.build_lane_path(&route, &LaneOptions::default(), None));

// every control cycle (e.g. 20–100 Hz)
ap.tick(&TickInput { t: now_ms, pose, speed, detections: vec![("front".into(), dets)], r#override: None });
let cmd = ap.last_command.as_ref().unwrap(); // steer (rad), accel (m/s²), safety state
```

## Building

```bash
cargo test --release                                            # native tests
cargo build --release --target wasm32-unknown-unknown -p talos-brain
npm run build:brain                                             # build + copy into packages/brain/wasm/
```

The WebAssembly module has no imports and exports `memory`, `talos_input`, `talos_output` and `talos_call` (the JSON calls), plus `talos_f64_input`, `talos_f64_output` and `talos_tick_f64` (the fast tick). The buffer layouts are documented at the top of `src/ffi.rs` and `src/fastpath.rs`.

## Changing behaviour

Change the Rust code and `packages/autopilot` in the same pull request. `npm test` runs the parity tests and fails if the two disagree on any tick.
