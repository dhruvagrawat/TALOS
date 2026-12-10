# Performance & the Rust brain

TALOS has to be *snappy*: the time from something happening on the road to the
car reacting must be as short and as predictable as possible. This page explains
where that time goes, why the driving brain is written in Rust, and what to
optimise next.

## Where the milliseconds actually go

One control cycle at the default 20 Hz has a 50 ms budget. Measured / typical
cost of each stage between "a pedestrian steps out" and "the brakes are commanded":

| Stage | Typical cost | Share | What drives it |
| --- | ---: | ---: | --- |
| Camera exposure + frame interval (30 fps) | 0–33 ms (avg ≈ 17) | ███████ | Frame rate. 60 fps halves it. |
| JPEG encode on the phone / bridge | 5–15 ms | ████ | Resolution × quality (set by the bandwidth budget) |
| Network (Wi-Fi / USB tether / LTE) | 2–40 ms | ███████ | Link quality; latest-wins drops stale frames |
| Object detection | 5–30 ms GPU · 50–200 ms CPU | ████████ | Model size, GPU, input resolution |
| **Tracking + planning + safety (the brain)** | **0.001–0.013 ms** | ▏ | **This is what the language choice affects** |
| Actuation | < 1 ms + vehicle | ▏ | Simulator / CAN bus |

**The brain is well under 0.1 % of the latency.** Rewriting it in a faster
language does not by itself make the car react faster — the camera, the network
and the detector dominate. That said, the brain *is* now Rust, for reasons that
matter more than average speed (below), and the roadmap at the end attacks the
stages that dominate.

## Why the brain is Rust

The driving brain — camera model and monocular ranging, multi-camera tracker,
A\* routing and lane paths, pure-pursuit + IDM planner, traffic-light logic, AEB
and the safety supervisor — lives in [`crates/talos-brain`](../crates/talos-brain).

1. **Predictable worst case.** A garbage-collected runtime occasionally pauses.
   Native Rust has no GC: in the benchmark below its *worst* cycle is ~10–25×
   better than JavaScript's. For a safety loop the tail matters more than the mean.
2. **Fastest on the vehicle.** Native Rust is ~3–4× faster than the (already
   JIT-optimised) JavaScript on the same inputs.
3. **One codebase everywhere.** The same crate compiles to native code for the
   car's computer *and* to WebAssembly for the browser simulator and for TALOS
   Core on Node — what you test in the browser is literally what drives.
4. **Memory safety without a runtime** — no use-after-free, no data races, no
   `unsafe` in the brain.
5. **A path to native perception.** The biggest remaining cost (detection) can
   move into the same native process with ONNX Runtime / TensorRT bindings.

The original JavaScript implementation (`@talos/autopilot`) is kept as the
**reference implementation and fallback**. A parity test
([`packages/brain/test/parity.test.js`](../packages/brain/test/parity.test.js))
replays recorded drives — 1 400 ticks with following, red lights, flickering
detections, a stale camera, a driver override, a jaywalker and an emergency
stop — through both and requires the same decision (mode, lead, signal, safety
state, tracks, steering and acceleration to 1e-6) on **every tick**.

## Engines

| Engine | Where | How it's selected |
| --- | --- | --- |
| `rust-wasm` (default) | Browser simulator, TALOS Core on Node | default; falls back to `js` automatically if the `.wasm` can't load |
| `js` | Anywhere | `TALOS_BRAIN_ENGINE=js` (Core) · `?engine=js` (simulator) |
| native Rust | Your own binary / the vehicle | `talos-brain` as a Rust library (see the [crate README](../crates/talos-brain/README.md)) |

The simulator's *Brain* panel and Core's `/api/status` (`loop.engine`) show which
engine is driving.

## Benchmark

`npm run bench:brain` replays the recorded scenario through every engine
(µs per control cycle; *mean · p99 · worst* over 7 × 1 400 ticks):

| Scene | Detections / tick | JavaScript (V8) | Rust → WASM (V8) | Rust native |
| --- | ---: | ---: | ---: | ---: |
| typical — 3 objects, 3 cameras | 8 | 3.5 · 16 · 1268 | 5.3 · 26 · 831 | **1.2 · 2.8 · 86** |
| dense — ~30 objects, 3 cameras | 21 | 11 · 58 · 626 | 13 · 48 · 2190 | **3.1 · 10 · 52** |

Measured on a shared 4-vCPU cloud VM (Intel Xeon @ 2.3 GHz), Node 22, Rust 1.97.
Worst-case figures on a shared VM include OS scheduling noise; run it on your
own hardware for real numbers.

Reading the table honestly:

* **Native Rust is the fastest and by far the most predictable** — use it on the vehicle.
* **Inside V8, WebAssembly ≈ JavaScript.** V8's JIT is excellent at this kind of
  numeric code, and crossing the JS↔WASM boundary costs a few µs. TALOS uses
  WASM there for the single source of truth, not for raw speed.
* **Every engine is > 1 000× under budget.** None of them is the bottleneck.

### The JS ↔ WebAssembly boundary

The first version passed JSON across the boundary and was 3–4× *slower* than
plain JavaScript — serialisation cost more than driving. The tick now uses a
**zero-JSON fast path** ([`fastpath.rs`](../crates/talos-brain/src/fastpath.rs)):
the pose and detections are written as a flat `Float64Array` straight into WASM
memory and the plan, command, tracks and lights come back the same way
(rare calls such as engage/route still use JSON). Safety transitions are fetched
only on ticks that produced one.

## Making the car faster — in order of impact

1. **Faster detection.** Run a small, quantised detector (INT8 YOLO-n/s at 640 px)
   on a GPU/NPU with TensorRT or ONNX Runtime: 3–8 ms instead of 20–200 ms.
2. **Detect at the camera, send boxes not pixels.** Phones can run the detector
   (WebGPU / ONNX Runtime Web) and send detections (~1 KB) alongside low-rate
   video: removes encode + network + server inference from the critical path.
3. **Higher frame rate on the front camera.** 60 fps cuts the average exposure
   wait from ~17 ms to ~8 ms; the bandwidth allocator already prioritises the
   front camera.
4. **Wired links.** USB tethering / Ethernet instead of Wi-Fi: 2–5 ms with far less jitter.
5. **Native Rust Core.** Move the sensor hub and control loop from Node into a
   native binary around `talos-brain` (tokio + WebSockets), with perception in-process.
6. **Faster control loop.** With a native core the brain easily runs at 50–100 Hz.

## Reproducing

```bash
npm run bench:brain                 # JS vs WASM vs native (needs cargo for the native column)
npm run test:rust                   # native Rust tests
npm test                            # includes the Rust ⇄ JS parity tests
npm run build:brain                 # rebuild packages/brain/wasm/talos_brain.wasm
```
