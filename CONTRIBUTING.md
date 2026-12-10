# Contributing to TALOS

Thanks for helping build open, affordable autonomy!

## Setup
```bash
npm install
npm test            # must pass (includes the Rust ⇄ JavaScript parity tests)
npm run dev         # Core :8080 + Fleet :8090
npm run serve:web   # static web apps only, :5173
```

Working on the brain also needs Rust (stable) with the WebAssembly target:

```bash
rustup target add wasm32-unknown-unknown
npm run test:rust   # native Rust tests
npm run build:brain # rebuild packages/brain/wasm/talos_brain.wasm (commit it)
npm run bench:brain # JS vs WebAssembly vs native timings
cargo fmt && cargo clippy --all-targets -- -D warnings
```

## Ground rules
* **Safety first.** Changes to the safety supervisor (`crates/talos-brain/src/safety.rs` and its reference `packages/autopilot/src/safety.js`) or anything that sends commands to a vehicle need a test that demonstrates the behaviour, and a second reviewer.
* **One brain.** Driving logic belongs in `crates/talos-brain` (Rust), mirrored in the JavaScript reference `packages/autopilot`. Change both in the same pull request, rebuild the `.wasm`, and keep the parity test green. Don't fork logic into the simulator or Core.
* **Never queue sensor data on the hot path.** Drop stale work instead.
* **No build step for `apps/web`.** Plain ES modules + import maps.
* Keep the protocol backwards compatible; bump `PROTOCOL_VERSION` for breaking changes.

## Style
* Rust: `cargo fmt`, clippy-clean, no `unsafe`, no allocation in the per-tick path where it can be avoided.
* JavaScript: 2-space indentation, single quotes, semicolons, `const` by default.
* Document *why*, not *what*. Public functions get a short JSDoc with units (metres, m/s, radians, ms).
* Coordinate frames: see `docs/ARCHITECTURE.md#coordinate-frames`.

## Pull requests
* Describe the behaviour change and how you tested it (unit test, simulator scenario, recording replay).
* Screenshots/GIFs for UI changes.
* Do not commit credentials, recordings of public roads with identifiable people, or model weights.
