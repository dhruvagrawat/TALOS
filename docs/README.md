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
| [Fleet server](FLEET.md) | Ride reports, hazard map, KPIs, data model, scaling up, ride memory (RAG) |
| [Machine learning](../ml/README.md) | Perception service, datasets from the fleet, training & retrieval roadmap |
| [Performance & the Rust brain](PERFORMANCE.md) | Where latency goes, why the brain is Rust, engines, benchmarks, what to optimise next |
| [Deployment](DEPLOYMENT.md) | Vercel (website), edge hardware (laptop / Raspberry Pi / Jetson), running as a service |
| [Roadmap](ROADMAP.md) | What's done, what's next |
