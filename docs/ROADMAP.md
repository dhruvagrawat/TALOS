# Roadmap

What TALOS can do today, what is being built next, and what is further out. Ticked items are in the repository and tested; the rest are plans, and pull requests for any of them are welcome.

## ✅ v0.1 — foundations (this release)
- Binary sensor protocol, multi-camera ingest with bandwidth budgeting and latest-wins delivery
- Monocular ranging, multi-camera tracker, A* routing, lane paths, pure-pursuit + IDM planner, signals, pedestrian yielding, AEB
- Safety supervisor with overrides, watchdogs, MRM, rate limits — unit tested
- The brain in Rust (native + WebAssembly), parity-tested against the JavaScript reference, with a zero-JSON tick
- Browser 3D simulator running the real stack; bridge to TALOS Core
- Phone camera node (video, GPS, IMU, optional on-device detection); ffmpeg bridge for dashcams/IP cams/GoPros
- Driver app with OpenStreetMap navigation, live feeds, hazard reports
- Fleet server with hazard clustering and KPIs; ride-memory retrieval
- New Delhi from OpenStreetMap at 1:1 in the simulator (roads, flyovers, metro, signals, street lights), with a vehicle-dynamics car and full telemetry panels
- TALOS Drive Log format with quality metrics, calibration and privacy filters; `talos-log` CLI; contributions endpoint on the fleet server
- `talos-ml`: a driving gym on real road graphs, behaviour cloning / DAgger / PPO on a laptop CPU, evaluation gates, ONNX export, RAG with open models
- Android app (Expo Go): live dashboard, map and destination, camera thumbnails, hold-to-engage, hazards, drive recorder, demo car

## v0.2 — see better, faster
- Native Rust Core (tokio + WebSockets) around `talos-brain`; 50–100 Hz control loop
- In-process perception with ONNX Runtime / TensorRT (INT8), detections sent from phones instead of pixels
- YOLO-class detection on-device (WebGPU / ONNX Runtime Web) in the camera node
- Lane-line and drivable-area segmentation → lateral control without maps
- Automatic extrinsic calibration from vanishing points and lane lines
- Kalman / IMM tracking with per-camera noise models
- Mobile app: background recording via a development build with a foreground service; camera frames in phone recordings

## v0.3 — know where you are
- Visual-inertial odometry from the front camera + phone IMU
- Map matching to OpenStreetMap lanes; turn restrictions and one-ways from OSM
- More cities from OpenStreetMap (the pipeline is generic; Delhi ships first)

## v0.4 — learn from the fleet
- Scenario mining from disengagements and hard-brake events
- Vector retrieval over ride memories; LLM co-pilot that explains decisions
- Imitation-learned planner evaluated **behind** the safety supervisor, in simulation first

## v0.5 — closed-course drive-by-wire
- Adapter for openpilot/opendbc-supported cars via panda, longitudinal first
- Hardware-in-the-loop tests, override latency measurement
