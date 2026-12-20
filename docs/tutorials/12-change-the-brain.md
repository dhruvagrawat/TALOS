# Tutorial 12: Change the Rust brain

> **Time:** 30 minutes · **You need:** [Rust](https://rustup.rs) with the WebAssembly target (`rustup target add wasm32-unknown-unknown`) · **You'll learn:** how the brain is built and tested, the parity rule between Rust and JavaScript, and how to see your change drive.

The brain (camera geometry, tracking, routing, planning, the safety supervisor and the bandwidth budget) lives in [`crates/talos-brain`](../../crates/talos-brain). It is compiled twice: **natively**, for tests and benchmarks, and to **WebAssembly**, which is what Core and the browser simulators actually run (`packages/brain/wasm/talos_brain.wasm`, committed, so nobody else needs Rust).

A JavaScript reference implementation in [`packages/autopilot`](../../packages/autopilot) mirrors it line for line. The **parity tests** drive both through the same scenarios and require identical decisions on every tick. That is how a change to the Rust brain is checked against an implementation you can read and step through in a debugger.

## The change: a larger following gap

The planner follows the car ahead with the Intelligent Driver Model. Its desired gap is `minGap + v × timeHeadway + …`. In Delhi traffic, 1.4 s of headway is assertive; let's make it a calmer 1.8 s.

## 1. Change the Rust side

In `crates/talos-brain/src/planner.rs`, inside `impl Default for PlannerOptions`:

```rust
time_headway: 1.8,   // was 1.4
```

Run the native tests and rebuild the WebAssembly:

```bash
cargo test --release -p talos-brain      # test result: ok. 12 passed
npm run build:brain                      # wrote packages/brain/wasm/talos_brain.wasm (329 KiB)
```

## 2. Watch parity catch it

```bash
node --test packages/brain/test/*.test.js
```

```
not ok 2 - closed-loop drive: Rust makes the same decisions as JavaScript on every tick
  actual: 'FOLLOW'
not ok 5 - pedestrian yield and emergency braking: Rust matches JavaScript
# pass 3
# fail 2
```

This failure is the point: Rust now keeps a bigger gap than the reference, so on some tick their decisions differ.

## 3. Change the JavaScript reference

In `packages/autopilot/src/planner.js`, in the defaults at the top:

```js
timeHeadway: 1.8, // s   (was 1.4)
```

```bash
npm test
# pass 45, fail 0
```

`npm test` covers the planner scenarios (red lights, flickering detections, pedestrians, AEB), the safety supervisor, parity, and a closed loop where a real Core drives a vehicle to its destination.

## 4. See it drive

```bash
npm run serve:web
```

Open <http://localhost:5173/apps/web/sim/delhi.html?traffic=90>, set a destination and engage. Behind a lead car, the **Lead** gap on the right panel now settles further back at the same speed. Compare with `?engine=js` (should match) and with the old value by stashing your change (`git stash`).

## 5. Measure it

```bash
npm run bench:brain        # JS vs WebAssembly vs native Rust, µs per decision
cargo clippy --release --all-targets -- -D warnings
cargo fmt --check
```

CI runs exactly these, plus the whole Node test suite against both the committed `.wasm` and one freshly built from your source. Commit the rebuilt `.wasm` with your change.

## Where things live

| Module (Rust ↔ JS) | What it does |
| --- | --- |
| `camera.rs` ↔ `camera.js` | Pinhole model: pixel ↔ ray, ground-plane ranging from mount height and pitch |
| `tracker.rs` ↔ `tracker.js` | Fuses detections from every camera into tracks with velocity |
| `roadgraph.rs`, `path.rs` | A* routing, lane-centre paths, curvature |
| `planner.rs` ↔ `planner.js` | Pure pursuit steering; IDM speed against lead, pedestrians, signals and curves; AEB |
| `safety.rs` ↔ `safety.js` | The supervisor state machine, watchdogs, rate limits |
| `budget.rs` ↔ `budget.js` | Shares bandwidth between cameras |

The maths is explained in [Perception & planning](../PERCEPTION_AND_PLANNING.md), and the speed comparisons in [Performance](../PERFORMANCE.md).

## Check it worked

- `cargo test`, `npm test` and `cargo clippy` all pass.
- `git diff --stat` shows `planner.rs`, `planner.js` and `talos_brain.wasm`.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `can't find crate for core` … `wasm32-unknown-unknown` | `rustup target add wasm32-unknown-unknown` |
| Parity fails after changing both | The same constant may appear twice, or the JS uses a different unit. Search both files for the name |
| Simulator still behaves the old way | Hard-refresh (Ctrl/Cmd-Shift-R): the browser cached the old `.wasm` |
| Changes to the safety supervisor | Read [Safety](../SAFETY.md) first: every guarantee there has a test, and those tests must keep passing unchanged |

**Next:** [Tutorial 13](13-deploy.md): put it all online.
