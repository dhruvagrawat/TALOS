# TALOS documentation

Two kinds of pages live here:

- **[Tutorials](tutorials/README.md)** are step-by-step guides that start from a fresh clone and end with a check that it worked: drive Delhi, run the stack, connect cameras, use the app, record and import drives, train a policy, ask the docs, plug in a detector, build a city, write a vehicle adapter, change the brain, deploy.
- **Reference guides** (below) explain how each part works and why.

New here? Run `npm run setup`, then start with [Getting started](GETTING_STARTED.md) or [Tutorial 1](tutorials/01-drive-delhi.md).

| Guide | What you'll learn |
| --- | --- |
| [Getting started](GETTING_STARTED.md) | Prerequisites, one-command setup, run every part locally, tests, configuration |
| [Tutorials](tutorials/README.md) | 13 hands-on walkthroughs, from 10 to 30 minutes each |
| [Architecture](ARCHITECTURE.md) | The big picture: components, data flow, timing budget, coordinate frames, design principles |
| [Sensors & cameras](SENSORS.md) | Phones, dashcams, GoPros, IP cams, mounting & calibration, bandwidth budgeting, HTTPS |
| [Perception & planning](PERCEPTION_AND_PLANNING.md) | Monocular ranging maths, multi-camera tracking, routing, pure pursuit, IDM, signals, AEB |
| [Safety](SAFETY.md) | Safety supervisor state machine, guarantees, limits, operating rules |
| [Vehicle integration](VEHICLE_INTEGRATION.md) | Adapter interface, shadow mode, drive-by-wire options, what "supported car" means |
| [Protocol & API](PROTOCOL.md) | Binary frame format, WebSocket messages, REST endpoints |
| [Grid simulator](SIMULATOR.md) | The procedural 3D city, virtual sensors, controls, scenarios, bridging to Core, extending it |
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
