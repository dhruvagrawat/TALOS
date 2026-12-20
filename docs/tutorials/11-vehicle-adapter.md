# Tutorial 11: Shadow mode and writing a vehicle adapter

> **Time:** 30 minutes · **You need:** Node 20+, the stack from [tutorial 2](02-run-the-stack.md) · **You'll learn:** how Core talks to a vehicle, how shadow mode works, and how to write and register your own adapter.

> ⚠️ **Read [Safety](../SAFETY.md) before connecting anything to a real vehicle.** TALOS is a research project and is not certified for public roads. This tutorial never actuates a car: the only adapter that moves anything is `sim`, the browser simulator.

## How Core talks to a vehicle

Twenty times a second, the brain produces a command, the safety supervisor checks it, and Core passes it to a **vehicle adapter**:

```js
cmd = {
  steer: 0.05,        // rad at the road wheels, + = right
  accel: -1.2,        // m/s², + = speed up, - = brake
  state: 'ENGAGED',   // DISENGAGED | ENGAGED | DEGRADED | MRM | FAULT
  active: true,       // false = never actuate; hand control back to the driver
  reason: '…',
}
```

An adapter is a small class with four methods ([Vehicle integration](../VEHICLE_INTEGRATION.md#adapter-interface)):

| Method | Job |
| --- | --- |
| `get connected()` | Is the actuation path alive? Core refuses to engage while it is `false`, and disengages at once ("vehicle link lost") if it turns `false` while engaged |
| `send(cmd)` | Translate and deliver one command. Return `false` if it couldn't be delivered |
| `attach(ws)`, `detach(ws)` | Only for vehicles that connect over a WebSocket, like the simulator |
| `sendRaw(type, body)` | Optional: routes and UI hints |

## 1. Shadow mode with `dryrun`

Shadow mode is how you test TALOS in a real car: a human drives, TALOS perceives and plans, and its commands are **logged instead of sent**. You then compare what it would have done with what the driver did.

```bash
TALOS_VEHICLE=dryrun npm run dev
```

Connect a camera and a GPS source, set a destination and engage. With the simulator as the source, the simulated car **stays still**, because nothing is actuating it, while Core logs what it would do once a second:

```
core │ safety: DISENGAGED → ENGAGED: engaged by driver
core │ [dry-run] steer=0.0° accel=0.20 m/s² state=ENGAGED
core │ [dry-run] steer=0.0° accel=2.00 m/s² state=ENGAGED
```

## 2. Write your own adapter

Let's write `csvlog`: a shadow-mode adapter that records every command to a CSV file for offline analysis. Create `services/core/src/vehicles/csvlog.js`:

```js
import fs from 'node:fs';
import path from 'node:path';

/** Shadow mode: write every command to a CSV file. Never actuates anything. */
export class CsvLogVehicle {
  name = 'csvlog';

  constructor(log, file = process.env.TALOS_CSV ?? 'data/commands.csv') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.out = fs.createWriteStream(file, { flags: 'a' });
    this.out.write('t_ms,state,active,steer_rad,accel_mps2,reason\n');
    log.info(`[csvlog] writing commands to ${file}`);
  }

  get connected() {
    return true; // no actuation path, so nothing to lose
  }

  attach() {}
  detach() {}

  send(cmd) {
    this.out.write(`${Date.now()},${cmd.state},${cmd.active},${cmd.steer.toFixed(4)},${cmd.accel.toFixed(3)},${JSON.stringify(cmd.reason ?? '')}\n`);
    return true;
  }
}
```

Register it in `services/core/src/vehicles/index.js`:

```js
import { CsvLogVehicle } from './csvlog.js';
// …
    case 'csvlog':
      return new CsvLogVehicle(log);
```

Run it:

```bash
TALOS_VEHICLE=csvlog npm run dev
# core │ [csvlog] writing commands to data/commands.csv
head data/commands.csv
```

```
t_ms,state,active,steer_rad,accel_mps2,reason
1797769338930,DISENGAGED,false,0.0000,0.000,"startup"
…
```

Core sends a command every tick, engaged or not, so the file has about 20 rows a second. Load it next to a drive log with pandas, a spreadsheet, or `talos-ml data report`.

## 3. Toward a real car

A real adapter replaces the body of `send()` with messages to the car. **Don't write CAN messages by hand.** The recommended path reuses openpilot's open-source car interfaces and a comma.ai *panda*, whose firmware rejects out-of-bounds commands on its own, below TALOS. [Vehicle integration](../VEHICLE_INTEGRATION.md) lists the options by level, from shadow mode to longitudinal-only to full drive-by-wire.

Rules your adapter must keep:

1. **`cmd.active === false` means let go.** Release steering and pedals at once, every time.
2. **Overrides flow back.** When the driver touches the wheel, brake or throttle, report it to Core as an `override` message. The supervisor disengages instantly: the human always wins.
3. **Fail closed.** If the actuation path drops, make `connected` return `false`. Core then refuses to engage, or disengages and alerts the driver if it was engaged. A real car also needs its own fallback below TALOS (the panda's safety model, the car's ACC limits).
4. **Rate-limit at the car too.** The supervisor already limits steering rate and jerk; a second limit in the adapter or the hardware is good engineering.

Work through the [checklist before actuating](../VEHICLE_INTEGRATION.md#checklist-before-actuating) in order. Do not skip shadow mode.

## Check it worked

- `TALOS_VEHICLE=csvlog npm run dev` logs `[csvlog] writing commands to data/commands.csv` and `vehicle=csvlog` on the start line.
- `data/commands.csv` grows by about 20 rows a second.
- An unknown name fails loudly: `unknown vehicle adapter "x" (expected sim | dryrun)`. Update that message to include yours.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `unknown vehicle adapter "csvlog"` | The `case` isn't in `vehicles/index.js`, or the name differs |
| Engage refused: "vehicle not connected (csvlog adapter)" | Your `connected` getter returned `false` |
| Nothing in the CSV | Is Core running from the repository root? The path is relative to the working directory |

**Next:** [Tutorial 12](12-change-the-brain.md): change how the brain drives.
