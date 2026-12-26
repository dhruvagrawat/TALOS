# Tutorial 2: Run the whole stack, with TALOS Core driving the simulator

> **Time:** 15 minutes · **You need:** Node 20+ and the repository set up (`npm run setup`) · **You'll learn:** how Core, Fleet, the simulator and the driver app fit together, and how a ride gets from a tap on a map to a report on the fleet server.

In tutorial 1 the brain ran inside the browser tab. In a car it runs in **TALOS Core**, a Node process on a laptop or mini-PC that receives the camera feeds, plans, and sends commands to the vehicle. Here the "vehicle" is the simulator, connected to Core over a WebSocket, exactly as a real drive-by-wire adapter would be.

```
 simulator tab ──camera frames, pose──►  TALOS Core :8080  ──ride reports──►  TALOS Fleet :8090
 (the "car")   ◄──steer, accel────────   brain + safety     ◄──hazard map───   (master server)
                                              ▲
 driver app / Android app ──destination, engage, hazards──┘
```

## 1. Start Core and Fleet

```bash
npm run dev
```

You should see both services start, each with its own colour:

```
fleet │ TALOS Fleet listening on http://0.0.0.0:8090
core  │ TALOS Core listening on http://0.0.0.0:8080 …
```

Open <http://localhost:8080>. This launcher page shows a green **Core: online · disengaged** and **Fleet: online** pill, with links to every app.

## 2. Connect the "car"

Open **Grid city, driven by Core** (<http://localhost:8080/apps/web/sim/?brain=core>). The simulator now:

- streams its four virtual cameras and the car's position to Core (`/ws/sim`);
- obeys the steering and acceleration commands Core sends back.

The Core terminal logs the connection, and the simulator's side panel shows **TALOS Core** as the brain.

## 3. Pick a destination and engage

Open the **driver app** in a second window: <http://localhost:8080/apps/web/app/>.

1. Click a point on the map near the car, or type an address. The route appears.
2. Press **Engage autopilot**. If no destination is set, Core refuses and says why ("set a destination first"). Every command is checked by the safety supervisor.
3. Watch the simulator window: the car drives itself to the destination.

The driver app shows what the car shows: the planner's mode, speed, the next signal, live camera thumbnails, and the event log.

## 4. Break something on purpose

The safety supervisor is the part of TALOS you most want to trust. Test it:

| Do this | Expected |
| --- | --- |
| Close the simulator tab while engaged | The "car" is gone, so there is nothing left to steer or brake: Core disengages at once with **vehicle link lost (sim adapter)**, and the apps alert you. Reopen the tab and it reconnects. |
| Engage before the simulator is open | Refused: **vehicle not connected (sim adapter)** |
| Press any driving key in the simulator while engaged | A **takeover**: it disengages immediately. The human always wins. |
| In the simulator, press **J** (a pedestrian steps out) | YIELD, or AEB if the pedestrian is too close |
| Tap a hazard button in the driver app (pothole, works…) | The hazard goes to Fleet and appears on the hazard map |

## 5. See the fleet side

When a ride ends, Core sends a report to Fleet. Look at it:

```bash
curl http://localhost:8090/v1/stats      # km, autonomous km, km per disengagement
curl http://localhost:8090/v1/hazards    # reported hazards, clustered, with confidence
curl http://localhost:8090/v1/rides      # the latest ride reports
```

Fleet stores everything under `data/fleet/` as plain JSONL, so you can open it in any editor.

## 6. Switch the brain engine

Core runs the Rust brain compiled to WebAssembly by default. To compare it with the JavaScript reference implementation:

```bash
TALOS_BRAIN_ENGINE=js npm run dev
```

The two are parity-tested to give the same decisions (`npm test`).

## Check it worked

- <http://localhost:8080> shows both services online.
- After a ride, `curl localhost:8090/v1/stats` shows `rides` ≥ 1 and some `engagedKm`.
- `npm test` passes; it includes a closed-loop test where a real Core drives a vehicle to its destination.

## Configuration

Everything is set with environment variables. `npm run setup` creates a `.env` from [`.env.example`](../../.env.example), where each variable is explained. The ones you'll touch first:

| Variable | Default | What it does |
| --- | --- | --- |
| `TALOS_VEHICLE` | `sim` | `sim` (the browser simulator) or `dryrun` (shadow mode: log only, never actuate) |
| `TALOS_BRAIN_ENGINE` | `rust` | `rust` or `js` |
| `TALOS_SENSOR_TIMEOUT_MS` | `400` | How long a critical camera may go silent before a minimal-risk stop |
| `TALOS_BANDWIDTH_KBPS` | `6000` | The uplink budget shared by every camera |

> **On a shared network?** Core accepts commands from anything that can reach port 8080. Set `TALOS_TOKEN` in `.env` and add `?token=…` to each client's Core address; [Deployment](../DEPLOYMENT.md#access-control) shows where it goes for each one.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `EADDRINUSE :8080` | Something is already on the port, often an earlier `npm run dev`. `npm run doctor` shows which ports are in use. |
| "vehicle position unknown" when engaging | The simulator tab isn't connected: open it with `?brain=core` |
| Engages, then immediately **MRM → FAULT: lost front** | The simulator is rendering too slowly (under ~3 fps, so camera frames arrive more than 400 ms apart), and the supervisor stops the car, as it should. Close other tabs, use `?brain=core&lowres`, or make the window smaller. For testing on a slow machine only, raise the limit: `TALOS_SENSOR_TIMEOUT_MS=1500 npm run dev`. Disengage in the driver app (or **Acknowledge fault** in the Android app) to clear the FAULT. |
| Driver app map is blank | Map tiles come from the internet; check your connection |
| Fleet shows no rides | Rides are reported when they end (arrival or disengage). Check that `TALOS_FLEET_URL` points at Fleet |
| Core logs a Fleet 403 "this server still uses the default token" | Core and Fleet run on different machines: set the same `FLEET_TOKEN` (Fleet) and `TALOS_FLEET_TOKEN` (Core) |
| A browser app on another domain can't connect (403) | Add that site to `TALOS_ALLOWED_ORIGINS` |

**Next:** [Tutorial 3](03-phone-as-camera.md) replaces the simulator's virtual cameras with real ones.
