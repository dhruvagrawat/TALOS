# Roadmap

## ✅ v0.1 — foundations (this release)
- Binary sensor protocol, multi-camera ingest with bandwidth budgeting and latest-wins delivery
- Monocular ranging, multi-camera tracker, A* routing, lane paths, pure-pursuit + IDM planner, signals, pedestrian yielding, AEB
- Safety supervisor with overrides, watchdogs, MRM, rate limits — unit tested
- The brain in Rust (native + WebAssembly), parity-tested against the JavaScript reference, with a zero-JSON tick
- Browser 3D simulator running the real stack; bridge to TALOS Core
- Phone camera node (video, GPS, IMU, optional on-device detection); ffmpeg bridge for dashcams/IP cams/GoPros
- Driver app with OpenStreetMap navigation, live feeds, hazard reports
- Fleet server with hazard clustering and KPIs; ride-memory retrieval

## v0.2 — see better, faster
- Native Rust Core (tokio + WebSockets) around `talos-brain`; 50–100 Hz control loop
- In-process perception with ONNX Runtime / TensorRT (INT8), detections sent from phones instead of pixels
- YOLO-class detection on-device (WebGPU / ONNX Runtime Web) in the camera node
- Lane-line and drivable-area segmentation → lateral control without maps
- Automatic extrinsic calibration from vanishing points and lane lines
- Kalman / IMM tracking with per-camera noise models

## v0.3 — know where you are
- Visual-inertial odometry from the front camera + phone IMU
- Map matching to OpenStreetMap lanes; turn restrictions and one-ways from OSM
- Import real OSM areas into the simulator

## v0.4 — learn from the fleet
- Scenario mining from disengagements and hard-brake events
- Vector retrieval over ride memories; LLM co-pilot that explains decisions
- Imitation-learned planner evaluated **behind** the safety supervisor, in simulation first

## v0.5 — closed-course drive-by-wire
- Adapter for openpilot/opendbc-supported cars via panda, longitudinal first
- Hardware-in-the-loop tests, override latency measurement
