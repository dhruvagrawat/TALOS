# Tutorial 1: Drive New Delhi in your browser

> **Time:** 10 minutes · **You need:** a desktop browser (Chrome, Edge, Firefox or Safari) · **You'll learn:** how to drive, engage the autopilot, read the telemetry panels and record a drive log.

The Delhi simulator is all of Delhi NCT rebuilt from OpenStreetMap at 1:1, with the real TALOS brain driving. It runs entirely in the browser: no install, no server.

<img src="../media/delhi-panels.gif" alt="The Delhi simulator with telemetry panels on the left and the brain's view on the right" width="800" />

## 1. Open it

**Online:** go to [talos.dhruvagrawat.com/drive](https://talos.dhruvagrawat.com/drive).

**Locally** (Node 20+, nothing to install):

```bash
npm run serve:web
```

Then open <http://localhost:5173/apps/web/sim/delhi.html>.

Loading takes about 6 seconds: the page reads the world index, the routing graph of 344,597 junctions, and an overview layer. You start on the Outer Circle of Connaught Place.

## 2. Drive by hand

| Key | Does |
| --- | --- |
| W / ↑ | Throttle (progressive: hold longer for more) |
| S / ↓ | Brake; hold at a standstill to select reverse |
| A D / ← → | Steer |
| Space | Hard brake |
| C | Change camera: chase, hood, orbit, top, heli, cinematic |
| M | Big map |

Drive around the circle. Watch the **left panel**:

- **speed**, the **speed limit** of the road you're on (from OSM `maxspeed`, or the class default), **rpm** and **gear**;
- the **pedals** and **steering wheel**, and the **friction circle**. The dot moves as you brake and corner, and grows toward the edge as the tyres approach their grip limit;
- **accelerations**, yaw rate, slip angle, power, fuel use, road grade, the **level** you're on (ground, flyover, underpass), odometer and GPS position.

## 3. Let TALOS drive

1. Press **R** for a random destination, pick a landmark from **Drive to…**, or click a point on the minimap.
2. Press **E** to engage. The badge at the top switches from MANUAL to the planner's mode.
3. Take your hands off. Any key you press now is a **takeover**: the autopilot disengages at once, as it would in a real car.

The **right panel** is everything the brain sees and decides:

| Field | Meaning |
| --- | --- |
| Planner | CRUISE, FOLLOW (a lead car), YIELD (a pedestrian), STOP_SIGNAL, CAUTION, AEB (emergency braking), ARRIVING, ARRIVED |
| Target / Lead | The speed it is aiming for, and the gap to the car ahead |
| Next signal | State and distance of the next traffic light, with its countdown |
| Camera feeds | The four virtual cameras, with detection boxes. The brain sees the world **only** through these |
| Perception | Every tracked object: class, range, relative speed and time to collision |
| Brain | Rust/WebAssembly or JS, and how long each 20 Hz decision takes (well under a millisecond) |

## 4. Test it

- Press **J** to make a pedestrian step out ahead. Watch the planner go to YIELD, or AEB if it is close.
- Drag **Time** to 19:30: street lights come on (241,000 of them across Delhi), along with headlights and lit windows.
- Raise **Traffic** and **Haze** and see how the perception table changes.
- Press **T** to run at 2× or 4×.

## 5. Record a drive log

Press **L** (or **REC** at the top) to start recording and **L** again to stop. You get a `.talos.zip` drive log: GPS, IMU, the camera frames, and every TALOS decision. It is the same format phones and dashcams produce ([Drive log format](../DATA_FORMAT.md)). Check it from a terminal:

```bash
npx talos-log report ~/Downloads/<the file>.talos.zip
```

## Check it worked

- The top bar shows the road name, for example "Sansad Marg", and its class.
- With E pressed and a destination set, the car drives itself and the Planner field changes as it meets traffic and signals.
- `talos-log report` prints a quality score and "valid".

## Useful URL options

Add these to the address, for example `delhi.html?hour=20&cam=heli`:

| Option | Effect |
| --- | --- |
| `?lat=28.6129&lon=77.2295` | Start near a point (here, India Gate) |
| `?dest=28.5562,77.0889` | Route to a point on load (Airport T3) |
| `?autoplay=1` | Keep choosing destinations and driving: a hands-off demo |
| `?lowres&noshadows` | For slower laptops |
| `?engine=js` | Use the JavaScript brain instead of Rust |

The full list is in [The New Delhi simulator](../DELHI_SIMULATOR.md#url-parameters).

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Black or frozen 3D view | Turn on hardware acceleration in your browser settings, or add `?lowres&noshadows` |
| Low frame rate | `?lowres&noshadows&radius=600` streams fewer tiles |
| "Could not load the delhi map from worlds/delhi" | Start the local server from the repository root, so `apps/web/sim/worlds/delhi/` is reachable. `npm run doctor` checks that the world files are present |
| The car won't engage | Set a destination first (R, Drive to…, or a click on the map) |

**Next:** [Tutorial 2](02-run-the-stack.md) moves the brain out of the browser into TALOS Core, the same process that runs in a car.
