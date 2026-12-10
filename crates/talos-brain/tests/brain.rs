//! Behavioural tests: the same scenarios as packages/autopilot/test/autopilot.test.js.

use talos_brain::budget::{allocate_bandwidth, SensorBudgetInput};
use talos_brain::geometry::{bicycle_step, to_ego, to_world, LocalProjection, VehicleState};
use talos_brain::planner::Plan;
use talos_brain::safety::SafetyState;
use talos_brain::tracker::{Light, Track};
use talos_brain::*;

fn near(a: f64, b: f64, tol: f64, msg: &str) {
    assert!((a - b).abs() <= tol, "{msg}: expected {b}±{tol}, got {a}");
}

fn grid() -> RoadGraph {
    let mut g = RoadGraph::new();
    for i in 0..4 {
        for j in 0..4 {
            g.add_node(
                &format!("{i},{j}"),
                i as f64 * 100.0,
                j as f64 * 100.0,
                true,
            );
        }
    }
    for i in 0..4 {
        for j in 0..4 {
            if i + 1 < 4 {
                g.add_edge(&format!("{i},{j}"), &format!("{},{j}", i + 1), 13.9, false)
                    .unwrap();
            }
            if j + 1 < 4 {
                g.add_edge(&format!("{i},{j}"), &format!("{i},{}", j + 1), 13.9, false)
                    .unwrap();
            }
        }
    }
    g
}

fn ids(g: &RoadGraph, names: &[&str]) -> Vec<usize> {
    names.iter().map(|n| g.id(n).unwrap()).collect()
}

#[allow(clippy::too_many_arguments)]
fn front_cam(
    id: &str,
    x: f64,
    y: f64,
    z: f64,
    yaw: f64,
    pitch: f64,
    w: f64,
    h: f64,
    fov: f64,
) -> CameraModel {
    CameraModel::new(&CameraConfig {
        id: id.into(),
        width: w,
        height: h,
        fov,
        mount: Mount {
            x,
            y,
            z,
            yaw,
            pitch,
        },
    })
}

fn car_det(cam: &CameraModel, x: f64, y: f64, half_w: f64) -> Option<Detection> {
    let (_, tv, _) = cam.project(x, y, 1.5)?;
    let (bu, bv, _) = cam.project(x, y, 0.0)?;
    Some(Detection {
        bbox: [bu - half_w, tv, 2.0 * half_w, bv - tv],
        cls: "car".into(),
        score: Some(0.9),
        state: None,
    })
}

#[test]
fn transforms_and_projection() {
    let pose = Pose {
        x: 10.0,
        y: 5.0,
        yaw: 0.7,
    };
    let w = to_world(&pose, 3.0, -2.0);
    let e = to_ego(&pose, w.x, w.y);
    near(e.x, 3.0, 1e-9, "x");
    near(e.y, -2.0, 1e-9, "y");
    near(
        to_ego(&Pose::default(), 0.0, 5.0).y,
        5.0,
        1e-9,
        "right is +y",
    );
    let p = LocalProjection::new(37.7749, -122.4194);
    let xy = p.to_local(37.7759, -122.4180);
    let (lat, lon) = p.to_lat_lon(xy.x, xy.y);
    near(lat, 37.7759, 1e-9, "lat");
    near(lon, -122.418, 1e-9, "lon");
    assert!(xy.y < 0.0);
    near(
        LocalProjection::yaw_to_heading(LocalProjection::heading_to_yaw(37.0)),
        37.0,
        1e-9,
        "heading",
    );
}

#[test]
fn path_projection() {
    let path = Path::new(&[Vec2::new(0.0, 0.0), Vec2::new(100.0, 0.0)]).unwrap();
    let p = path.project(30.0, 2.0, None);
    near(p.s, 30.0, 1e-9, "s");
    near(p.lateral, 2.0, 1e-9, "lateral");
    near(path.point_at(55.0).x, 55.0, 1e-9, "pointAt");
}

#[test]
fn astar_and_lane_paths() {
    let g = grid();
    let route = g
        .shortest_path(g.id("0,0").unwrap(), g.id("3,3").unwrap(), &[])
        .unwrap();
    assert_eq!(route.len(), 7);
    let path = g
        .build_lane_path(
            &ids(&g, &["0,0", "1,0", "2,0"]),
            &LaneOptions::default(),
            None,
        )
        .unwrap();
    near(
        path.project(50.0, 1.75, None).lateral,
        0.0,
        1e-6,
        "lane centre",
    );
    assert!(path.events.iter().any(|e| e.node_id == "1,0"));
    let turn = g
        .build_lane_path(
            &ids(&g, &["0,0", "1,0", "1,1"]),
            &LaneOptions::default(),
            None,
        )
        .unwrap();
    near(turn.length, 200.0, 15.0, "turn length");
}

#[test]
fn route_from_pose_never_u_turns() {
    let g = grid();
    let route = g
        .route_from_pose(
            &Pose {
                x: 50.0,
                y: 1.75,
                yaw: 0.0,
            },
            Vec2::new(0.0, 100.0),
        )
        .unwrap();
    let names: Vec<&str> = route.iter().map(|&i| g.nodes[i].id.as_str()).collect();
    assert_eq!(&names[..2], &["0,0", "1,0"]);
    assert_ne!(names[2], "0,0");
    assert_eq!(*names.last().unwrap(), "0,1");
}

#[test]
fn camera_ranging() {
    let cam = front_cam("front", 1.8, 0.0, 1.3, 0.0, 0.0, 640.0, 360.0, 90.0);
    for (x, y) in [(20.0, 0.0), (35.0, -3.0), (12.0, 2.5)] {
        let loc = cam.locate(&car_det(&cam, x, y, 20.0).unwrap()).unwrap();
        near(loc.x, x, 0.05, "x");
        near(loc.y, y, 0.05, "y");
        assert_eq!(loc.method, talos_brain::camera::RangeMethod::GroundPlane);
    }
    let right = front_cam("right", 0.5, 0.9, 1.2, 90.0, 6.0, 640.0, 480.0, 100.0);
    let (_, tv, _) = right.project(3.0, 8.0, 1.7).unwrap();
    let (bu, bv, _) = right.project(3.0, 8.0, 0.0).unwrap();
    let loc = right
        .locate(&Detection {
            bbox: [bu - 10.0, tv, 20.0, bv - tv],
            cls: "person".into(),
            score: None,
            state: None,
        })
        .unwrap();
    near(loc.x, 3.0, 0.05, "side x");
    near(loc.y, 8.0, 0.05, "side y");
}

#[test]
fn tracker_fuses_cameras_and_estimates_velocity() {
    let a = front_cam("a", 1.8, 0.0, 1.3, 0.0, 0.0, 640.0, 360.0, 90.0);
    let b = front_cam("b", 1.6, 0.8, 1.2, 45.0, 0.0, 640.0, 360.0, 90.0);
    let mut tr = Tracker::default();
    let pose = Pose::default();
    for k in 0..20 {
        let x = 20.0 + k as f64 * 0.5;
        let da = vec![car_det(&a, x, 5.0, 20.0).unwrap()];
        let db = vec![car_det(&b, x, 5.0, 20.0).unwrap()];
        tr.update(
            &pose,
            [(&a, da.as_slice()), (&b, db.as_slice())],
            k as f64 * 50.0,
        );
    }
    let tracks: Vec<&Track> = tr.confirmed().collect();
    assert_eq!(tracks.len(), 1);
    near(tracks[0].vx, 10.0, 1.0, "vx");
    near(tracks[0].vy, 0.0, 0.5, "vy");
}

fn drive(
    path: Path,
    seconds: f64,
    start_v: f64,
    lights: impl Fn(f64) -> Vec<Light>,
) -> Vec<(f64, VehicleState, Plan)> {
    let mut p = Planner::new(PlannerOptions::default());
    p.set_cruise_speed(13.0);
    let first = path.points[0];
    let yaw = path.heading_at(0.0);
    p.set_path(Some(path));
    let mut st = VehicleState {
        x: first.x,
        y: first.y,
        yaw,
        v: start_v,
    };
    let mut log = Vec::new();
    let mut t = 0.0;
    while t < seconds {
        let out = p.step(
            &Pose {
                x: st.x,
                y: st.y,
                yaw: st.yaw,
            },
            st.v,
            &[],
            &lights(t),
        );
        bicycle_step(&mut st, out.steer, out.accel, 0.05, 2.7);
        log.push((t, st, out));
        t += 0.05;
    }
    log
}

fn light_at(p: Vec2, state: &str) -> Light {
    Light {
        x: p.x,
        y: p.y,
        range: 20.0,
        ego_x: 0.0,
        ego_y: 0.0,
        state: state.into(),
        camera: "front".into(),
    }
}

#[test]
fn route_with_turns_arrives() {
    let g = grid();
    let route = g
        .shortest_path(g.id("0,0").unwrap(), g.id("2,2").unwrap(), &[])
        .unwrap();
    let path = g
        .build_lane_path(&route, &LaneOptions::default(), None)
        .unwrap();
    let greens: Vec<Light> = path
        .events
        .iter()
        .map(|e| light_at(path.point_at(e.s + 12.0), "green"))
        .collect();
    let log = drive(path, 70.0, 0.0, |_| greens.clone());
    let max_lat = log[20..]
        .iter()
        .map(|l| l.2.lateral_error.unwrap().abs())
        .fold(0.0, f64::max);
    assert!(max_lat < 1.2, "lane error {max_lat}");
    let end = log.last().unwrap();
    assert_eq!(end.2.mode, PlannerMode::Arrived);
    assert!(end.1.v < 0.3);
}

#[test]
fn stops_for_red_and_goes_on_green() {
    let g = grid();
    let path = g
        .build_lane_path(
            &ids(&g, &["0,0", "1,0", "2,0"]),
            &LaneOptions::default(),
            None,
        )
        .unwrap();
    let ev_s = path.events[0].s;
    let lp = path.point_at(ev_s + 14.0);
    let probe = path.clone();
    let log = drive(path, 40.0, 0.0, |t| {
        vec![light_at(lp, if t < 20.0 { "red" } else { "green" })]
    });
    let stopped = log
        .iter()
        .rfind(|l| l.0 > 12.0 && l.0 < 20.0 && l.1.v < 0.05)
        .expect("stopped while red");
    let s = probe.project(stopped.1.x, stopped.1.y, None).s;
    assert!(s < ev_s + 0.5, "stopped before the line ({s} vs {ev_s})");
    assert!(log.last().unwrap().1.x > 120.0, "proceeds after green");
}

#[test]
fn aeb_for_sudden_obstacle() {
    let mut p = Planner::new(PlannerOptions::default());
    p.set_path(Some(
        Path::new(&[Vec2::new(0.0, 0.0), Vec2::new(300.0, 0.0)]).unwrap(),
    ));
    // build a confirmed track through the tracker (tracks are not constructible directly)
    let cam = front_cam("front", 0.0, 0.0, 1.3, 0.0, 0.0, 640.0, 360.0, 90.0);
    let mut tr = Tracker::default();
    for k in 0..3 {
        let d = vec![car_det(&cam, 18.0, 0.0, 30.0).unwrap()];
        tr.update(&Pose::default(), [(&cam, d.as_slice())], k as f64 * 50.0);
    }
    let objs: Vec<&Track> = tr.confirmed().collect();
    let out = p.step(&Pose::default(), 13.0, &objs, &[]);
    assert_eq!(out.mode, PlannerMode::Aeb);
    assert!(out.accel <= -7.9);
    assert!(idm_accel(10.0, 15.0, None, &PlannerOptions::default()) > 0.0);
}

#[test]
fn safety_supervisor() {
    let mut s = SafetySupervisor::new(SafetyConfig {
        sensor_timeout_ms: 300.0,
        ..Default::default()
    });
    assert!(!s.engage(0.0).ok);
    s.heartbeat_sensor("front", 0.0);
    assert!(s.engage(10.0).ok);
    assert!(s.filter(Some((0.5, 1.0)), 60.0, 5.0).steer < 0.1);
    assert_eq!(s.filter(Some((0.0, -8.0)), 110.0, 5.0).accel, -8.0);
    s.override_by("brake pedal");
    assert_eq!(s.state, SafetyState::Disengaged);
    assert!(!s.filter(Some((0.2, 2.0)), 150.0, 5.0).active);
    s.heartbeat_sensor("front", 200.0);
    s.engage(200.0);
    let m = s.filter(Some((0.0, 1.0)), 800.0, 8.0);
    assert_eq!(m.state, SafetyState::Mrm);
    s.filter(None, 850.0, 0.0);
    assert_eq!(s.state, SafetyState::Fault);
    assert!(!s.engage(900.0).ok);
    assert!(s.events.len() >= 4);
}

#[test]
fn bandwidth_allocator() {
    let mk = |id: &str, p: f64, w: f64, h: f64| SensorBudgetInput {
        id: id.into(),
        priority: Some(p),
        width: w,
        height: h,
        max_fps: None,
        min_fps: None,
        calibration: None,
    };
    let a = allocate_bandwidth(
        &[
            mk("front", 5.0, 1280.0, 720.0),
            mk("rear", 3.0, 1280.0, 720.0),
            mk("left", 3.0, 640.0, 480.0),
            mk("cabin", 1.0, 640.0, 480.0),
        ],
        4000.0,
    );
    let total: f64 = a.iter().map(|x| x.1.kbps).sum();
    assert!(total <= 4200.0);
    assert!(a[0].1.kbps > a[1].1.kbps && a[1].1.kbps > a[3].1.kbps);
}

#[test]
fn autopilot_end_to_end_through_ffi() {
    use talos_brain::ffi::{call, method};
    let r: serde_json::Value = serde_json::from_slice(
        &call(0, method::NEW, br#"{"cameras":[{"id":"front","width":640,"height":360,"fov":90,"mount":{"x":1.8,"z":1.3}}],"criticalSensors":["front"]}"#)
            .unwrap(),
    )
    .unwrap();
    let h = r["r"].as_u64().unwrap() as u32;
    let g = grid();
    let path = g
        .build_lane_path(
            &ids(&g, &["0,0", "1,0", "2,0"]),
            &LaneOptions::default(),
            None,
        )
        .unwrap();
    let engage = |now: f64| -> serde_json::Value {
        serde_json::from_slice(
            &call(h, method::ENGAGE, format!("{{\"now\":{now}}}").as_bytes()).unwrap(),
        )
        .unwrap()
    };
    assert_eq!(engage(0.0)["r"]["ok"], false);
    call(
        h,
        method::SET_ROUTE,
        &serde_json::to_vec(&path.to_spec()).unwrap(),
    )
    .unwrap();

    let cam = front_cam("front", 1.8, 0.0, 1.3, 0.0, 0.0, 640.0, 360.0, 90.0);
    let mut st = VehicleState {
        x: path.points[0].x,
        y: path.points[0].y,
        yaw: 0.0,
        v: 8.0,
    };
    let car = Vec2::new(st.x + 40.0, st.y);
    let mut last = serde_json::Value::Null;
    for k in 0..200 {
        let pose = Pose {
            x: st.x,
            y: st.y,
            yaw: st.yaw,
        };
        let e = to_ego(&pose, car.x, car.y);
        let dets: Vec<serde_json::Value> = car_det(&cam, e.x, e.y, 30.0)
            .map(|d| serde_json::json!({ "cls": "car", "score": 0.9, "bbox": d.bbox }))
            .into_iter()
            .collect();
        let input = serde_json::json!({ "t": k as f64 * 50.0, "pose": pose, "speed": st.v, "detections": [["front", dets]] });
        last = serde_json::from_slice(
            &call(h, method::TICK, &serde_json::to_vec(&input).unwrap()).unwrap(),
        )
        .unwrap();
        if k == 0 {
            assert_eq!(engage(0.0)["r"]["ok"], true);
        }
        let c = &last["r"]["command"];
        bicycle_step(
            &mut st,
            c["steer"].as_f64().unwrap(),
            c["accel"].as_f64().unwrap(),
            0.05,
            2.7,
        );
    }
    let gap = car.x - st.x;
    assert!(st.v < 0.2, "stopped (v={})", st.v);
    assert!(gap > 6.1 && gap < 12.0, "gap {gap}");
    assert_eq!(last["r"]["command"]["active"], true);
    call(h, method::DROP, b"").unwrap();
    assert!(call(h, method::TICK, b"{}").is_err());
}
