# TALOS documentation

| Guide | What you'll learn |
| --- | --- |
| [Getting started](GETTING_STARTED.md) | Install, run the whole stack locally, drive the simulator from the server, connect a phone |
| [Architecture](ARCHITECTURE.md) | The big picture: components, data flow, timing budget, coordinate frames, design principles |
| [Sensors & cameras](SENSORS.md) | Phones, dashcams, GoPros, IP cams, mounting & calibration, bandwidth budgeting, HTTPS |
| [Perception & planning](PERCEPTION_AND_PLANNING.md) | Monocular ranging maths, multi-camera tracking, routing, pure pursuit, IDM, signals, AEB |
| [Safety](SAFETY.md) | Safety supervisor state machine, guarantees, limits, operating rules |
| [Vehicle integration](VEHICLE_INTEGRATION.md) | Adapter interface, shadow mode, drive-by-wire options, what "supported car" means |
| [Protocol & API](PROTOCOL.md) | Binary frame format, WebSocket messages, REST endpoints |
| [Simulator](SIMULATOR.md) | The 3D world, virtual sensors, controls, scenarios, bridging to Core, extending it |
| [Delhi simulator](DELHI_SIMULATOR.md) | New Delhi from OpenStreetMap at 1:1: roads, flyovers, metro, signals, street lights; the car model; building another city |
| [Drive log format](DATA_FORMAT.md) | TALOS Drive Log (TDL v1): manifest, telemetry records, calibration, quality score, privacy |
| [Recording drives](RECORDING.md) | Record with a phone or dashcam, calibrate, score, contribute to the open dataset |
| [Mobile app](MOBILE_APP.md) | The Expo Go Android app: dashboard, map, cameras, engage, hazards, drive recorder, demo car |
| [Fleet server](FLEET.md) | Ride reports, hazard map, KPIs, data model, scaling up, ride memory (RAG) |
| [AI / ML](AI_ML.md) | Laptop-runnable training (behaviour cloning, DAgger, PPO), evaluation gates, ONNX export, perception data, RAG over docs and drives with open models |
| [Performance & the Rust brain](PERFORMANCE.md) | Where latency goes, why the brain is Rust, engines, benchmarks, what to optimise next |
| [Deployment](DEPLOYMENT.md) | Vercel (website), edge hardware (laptop / Raspberry Pi / Jetson), running as a service |
| [Contributing](../CONTRIBUTING.md) | Ways to help, setup for every part of the repo, ground rules |
| [Roadmap](ROADMAP.md) | What's done, what's next |
