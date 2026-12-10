# Vehicle integration

TALOS produces two numbers at 20 Hz: **steering angle** (rad, positive = right) and **longitudinal acceleration** (m/s²). A *vehicle adapter* turns them into something a car understands.

## Adapter interface

```js
// services/core/src/vehicles/<name>.js
export class MyVehicle {
  name = 'my-vehicle';
  get connected() { /* is the actuation path alive? */ }
  attach(ws) {}             // optional: vehicles that connect over WebSocket (the simulator)
  detach(ws) {}
  send(cmd, extra) {        // cmd = { steer, accel, state, reason, active }
    if (!cmd.active) return releaseControl();   // DISENGAGED: never actuate
    // translate + send; return false if the command could not be delivered
  }
  sendRaw(type, body) {}    // optional: routes, UI hints
}
```

Register it in `services/core/src/vehicles/index.js` and select it with `TALOS_VEHICLE=<name>`.

**Overrides must flow back:** report driver steering torque / brake / gas to the Core as an `override` message (`{type:'override', kind:'brake pedal'}`) — the supervisor disengages instantly.

## Built-in adapters

| Adapter | Actuates | Use |
| --- | --- | --- |
| `sim` | The browser simulator | Development, demos, regression tests |
| `dryrun` | Nothing (logs once per second) | **Shadow mode** on a real car: validate perception & planning while a human drives |

## Paths to a real car (where the car supports it)

| Level | How | What TALOS controls |
| --- | --- | --- |
| **0 — Observe** | Phones/dashcams + `dryrun` | Nothing. Collect rides, measure disagreement with the driver. Works on any car. |
| **1 — Read the car** | OBD-II dongle (ELM327 / CAN adapter) | Nothing; adds wheel speed, steering angle, pedal state for better localisation and override detection. |
| **2 — Drive-by-wire via CAN** | A CAN interface (e.g. comma.ai *panda*) on cars whose steering/ACC accept CAN commands — the cars supported by the open-source **openpilot/opendbc** car interfaces | Steering torque/angle and ACC acceleration *within the limits enforced by the panda's safety firmware* |
| **3 — Vendor API** | Manufacturer or fleet-platform drive-by-wire APIs | Whatever the API exposes |

For level 2 the recommended route is to **reuse openpilot's car interfaces rather than writing CAN messages by hand**: they encode per-model message formats and, crucially, the panda safety model rejects out-of-bounds commands in firmware. A TALOS adapter then only needs to forward `{steer, accel}` to that layer.

TALOS deliberately ships **no** CAN-writing adapter enabled by default. Real actuation must be added consciously, tested in shadow mode, and used only on a closed course — see [SAFETY.md](SAFETY.md).

## Checklist before actuating

- [ ] Weeks of shadow-mode data with low disagreement and zero missed hazards in review
- [ ] Hardware kill switch, firmware-level limits (panda safety model or equivalent)
- [ ] Override detection verified (torque, brake, gas) — disengages within one control cycle
- [ ] Watchdog tested: unplug the front camera → controlled stop
- [ ] Closed course, safety driver, legal permission
