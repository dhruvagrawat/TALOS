# Safety

> TALOS is a research and education project. It is **not** certified for public roads. Never use it to control a real vehicle outside a closed course with a trained safety driver, and always follow local law.

## The supervisor is a separate layer

`SafetySupervisor` (`packages/autopilot/src/safety.js`) sits between *any* planner and the actuators. It is small, deterministic and unit-tested, so the planner above it can evolve (or be replaced by a learned model) without re-deriving the safety argument.

```mermaid
stateDiagram-v2
  [*] --> DISENGAGED
  DISENGAGED --> ENGAGED: engage() and all critical sensors healthy and route set
  ENGAGED --> DISENGAGED: driver override / disengage / arrived
  ENGAGED --> DEGRADED: optional sensor stale
  DEGRADED --> ENGAGED: sensors recovered
  DEGRADED --> DISENGAGED: driver override
  ENGAGED --> MRM: critical sensor lost or planner silent
  DEGRADED --> MRM: critical sensor lost or planner silent
  MRM --> FAULT: vehicle stopped
  MRM --> DISENGAGED: driver override
  FAULT --> DISENGAGED: human takes over (acknowledge)
```

| State | Behaviour |
| --- | --- |
| `DISENGAGED` | TALOS observes and plans but sends **nothing** to the actuators. |
| `ENGAGED` | Planner commands pass through the limits below. |
| `DEGRADED` | A non-critical camera is stale: speed capped at 8 m/s. |
| `MRM` (minimal-risk manoeuvre) | Brake at 3 m/s² while holding the lane; hazards on. |
| `FAULT` | Stopped, brake held, cannot re-engage until a human takes over. |

## Guarantees (enforced and tested)

1. **The driver always wins.** Any steering, brake or throttle input moves the system to `DISENGAGED` immediately (`override()`).
2. **No engagement without eyes.** Every forward-facing camera is critical; engagement is refused unless all are fresh.
3. **Watchdogs.** Critical camera silent for `sensorTimeoutMs` (400 ms) or planner silent for 300 ms → `MRM`.
4. **Rate limits.** Steering ≤ 0.7 rad/s at the road wheel; increasing acceleration ≤ 4 m/s³. **Braking is never rate-limited.**
5. **Bounded commands.** |steer| ≤ 0.6 rad, acceleration within [−8, +2] m/s².
6. **Latched faults.** After an MRM the vehicle stays stopped until a human acknowledges.
7. **No engagement without an actuation path.** Core refuses to engage while the vehicle adapter reports `connected = false`. If the adapter disconnects while engaged, Core disengages at once with `vehicle link lost`, because a command it can't deliver can't stop the car either, and the apps alert the driver.

The test suite (`packages/autopilot/test/autopilot.test.js`, and `services/core/test/core.test.js` for rule 7) exercises each guarantee, plus planner scenarios: red lights (including flickering detections), crossing pedestrians, stopped vehicles requiring AEB.

## Operational rules for real-vehicle experiments

* Start in **shadow mode** (`TALOS_VEHICLE=dryrun`): TALOS logs what it would do while a human drives. Compare against the human before ever actuating.
* Closed course only, trained safety driver, hands on the wheel, foot over the brake.
* Physical kill switch that cuts the actuation path independently of software.
* Speed-limit the drive-by-wire layer in firmware (e.g. a panda's safety model) — never rely on TALOS alone.
* Log everything; review every disengagement (they are uploaded to the fleet server automatically).
