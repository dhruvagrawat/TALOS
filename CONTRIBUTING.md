# Contributing to TALOS

TALOS is open source under the MIT licence, and every kind of help counts:

- driving and recording data
- fixing a typo in the docs
- improving the map compiler
- tuning the planner
- training a better detector

## Ways to help

| If you… | Start here |
| --- | --- |
| Drive a car or ride a bike in India (or anywhere) | Record drives with your phone or dashcam and upload them. See [Recording drives](docs/RECORDING.md). |
| Write JavaScript, TypeScript or Rust | Pick an issue labelled `good first issue`, or one from the [roadmap](docs/ROADMAP.md). |
| Know machine learning | Train and evaluate policies and detectors on a laptop. See [AI / ML](docs/AI_ML.md). |
| Map with OpenStreetMap | Better tags (`lanes`, `maxspeed`, `layer`, `traffic_signals`) make the simulator more realistic for everyone, in OSM itself. |
| Design or write | Improve the docs and the website (`apps/site`, `docs/`). Each [tutorial](docs/tutorials/README.md) is tested by hand; following one on your machine and reporting where it went wrong is a great first contribution. |
| Test | Run the simulator on autoplay, find a scenario where the autopilot misbehaves, and file it with the URL (`lat`, `lon`, `dest`, `seed`) so it can be reproduced. |

## Setup

```bash
git clone https://github.com/dhruvagrawat/TALOS && cd TALOS
npm run setup       # checks your tools, installs, creates .env (add --all for the app and ML)
npm test            # must pass (includes the Rust ⇄ JavaScript parity tests)
npm run check:docs  # if you touched Markdown: links, anchors and the tutorial format
npm run dev         # Core :8080 (also serves the web apps) + Fleet :8090
npm run serve:web   # static web apps only, :5173
```

Node 20 or newer is required.

**Working on the brain** also needs Rust (stable) with the WebAssembly target:

```bash
rustup target add wasm32-unknown-unknown
npm run test:rust   # native Rust tests
npm run build:brain # rebuild packages/brain/wasm/talos_brain.wasm (commit it)
npm run bench:brain # JS vs WebAssembly vs native timings
cargo fmt && cargo clippy --all-targets -- -D warnings
```

**Website** (`apps/site`, React + Tailwind, prerendered):

```bash
npm run dev -w @talos/site          # http://localhost:5173 (landing page only, no docs data)
npm run build -w @talos/site        # full prerender into apps/site/dist
npm run build:web                   # everything Vercel deploys, into _site/
```

**Maps** (OpenStreetMap → simulator world):

```bash
npm run osm:fetch     # Delhi NCT, cached in .osm-cache/ (resumable)
npm run osm:compile   # → apps/web/sim/worlds/delhi/
```

**ML** (Python 3.10+):

```bash
cd ml && python -m venv .venv && . .venv/bin/activate && pip install -e ".[dev]" && pytest
```

**Mobile app** (Expo):

```bash
cd apps/mobile && npm install && npx expo start    # scan the QR code with Expo Go
```

## Ground rules

- **Safety first.** Some changes need a test that demonstrates the behaviour, and a second reviewer:
  - the safety supervisor (`crates/talos-brain/src/safety.rs` and its reference `packages/autopilot/src/safety.js`)
  - anything that sends commands to a vehicle
  - the mobile app's engage and command flow
- **One brain.** Driving logic belongs in `crates/talos-brain` (Rust), mirrored in the JavaScript reference `packages/autopilot`.
  - Change both in the same pull request, rebuild the `.wasm`, and keep the parity test green.
  - Don't fork logic into the simulator, Core or the app.
- **Never queue sensor data on the hot path.** Drop stale work instead.
- **No build step for `apps/web`.** It uses plain ES modules and import maps. The website (`apps/site`) and the mobile app have their own builds.
- **Keep formats backwards compatible.**
  - Bump `PROTOCOL_VERSION` for breaking protocol changes.
  - Bump the drive-log `version` for breaking data-format changes.
- **Data licences.**
  - Map data is © OpenStreetMap contributors (ODbL). Keep the attribution wherever the map is shown.
  - Contributed drives are CC-BY-4.0 unless the contributor chose otherwise.

## Style

- **Rust:** `cargo fmt`, clippy-clean, no `unsafe`, and no allocation in the per-tick path where it can be avoided.
- **JavaScript and TypeScript:** 2-space indentation, single quotes, semicolons, `const` by default.
- **Python:** `ruff` formatting, type hints on public functions, and NumPy-style docstrings with units.
- **Comments:** document *why*, not *what*. Public functions get a short docstring with units: metres, m/s, radians, ms.
- **Coordinate frames:** see `docs/ARCHITECTURE.md#coordinate-frames`. The map is x east, y south, z up. The vehicle frame is x forward, y left.

## Pull requests

- Describe the behaviour change and how you tested it: a unit test, a simulator scenario URL, or a drive-log replay.
- Include screenshots or GIFs for UI changes.
- If you change how something is used, update its tutorial in `docs/tutorials/` (keep the format: the Time / You need / You'll learn line, numbered steps, "Check it worked" and "Troubleshooting"; `npm run check:docs` enforces it).
- Keep pull requests focused. One behaviour change per pull request is easier to review and to revert.
- Do not commit:
  - credentials
  - raw recordings of public roads with identifiable people (upload them through the contribution pipeline, which blurs them)
  - model weights (publish them as release assets)

## Reporting a safety issue

If you find behaviour that could hurt someone when TALOS is connected to a real vehicle, open an issue titled `[safety]` with a reproduction. Fixes for these come before everything else.
