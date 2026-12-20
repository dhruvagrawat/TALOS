# AI and machine learning

TALOS's driving brain is hand-written, explainable code: a perception tracker, a planner and a safety supervisor. Learning comes in where it pays off, and always behind the safety supervisor:

- **Better eyes.** Detectors fine-tuned on Indian roads (autos, cycle-rickshaws, cattle, unmarked lanes).
- **Learned planning.** Policies that imitate and then improve on the planner, trained and judged in simulation before they ever see a road.
- **Memory.** A local assistant that answers questions about the system and about recorded drives.

Everything lives in [`ml/`](../ml) as the `talos-ml` Python package. It is sized for a laptop: the defaults train in minutes on a CPU, and a GPU only makes it faster. No cloud account and no API keys are needed. The models are open, and the data stays on your machine.

```bash
cd ml
python -m venv .venv && . .venv/bin/activate
pip install torch --index-url https://download.pytorch.org/whl/cpu   # or the CUDA/MPS build
pip install -e ".[train,dev]"
pytest                                   # 18 tests, ~15 s
```

## The pipeline

```
 OpenStreetMap ─► compiled world (apps/web/sim/worlds/delhi)
                        │
                        ▼
  talos-ml collect ─► expert demonstrations ─► talos-ml train bc ─► talos-ml train dagger ─► talos-ml train ppo
   (planner port)      data/expert/data.npz      runs/bc             runs/dagger              runs/ppo
                                                                         │
                                       talos-ml eval --gate --register ◄─┘
                                       (fixed seeds, safety gates, ml/models/registry.json)
                                                                         │
                                       talos-ml export --onnx / --json ◄─┘
                                       (onnxruntime, TensorRT, browser)
```

### 1. The environment

`talos_ml.sim.env.DrivingEnv` drives one car through a **real city graph**. By default this is the compiled New Delhi world, all of Delhi NCT: 344,597 junctions and 466,099 road segments, with left-hand traffic. In a world this size, routes use the main-road network (motorway down to tertiary, links and unclassified roads: 71,401 junctions). Residential colony lanes turn at right angles tighter than a car's turning circle once the route is offset into its lane. Set `EnvConfig.road_classes` to change this. The environment runs at the brain's 20 Hz, entirely in NumPy, at about 2,000–2,500 steps per second on one CPU core.

**Each episode**

| Part | What it does |
| --- | --- |
| Route | A random start and goal 0.5–1.5 km apart, routed by travel time. Routes with corners tighter than a car's turning circle are rejected; these are U-turns on divided roads. |
| Path | The route becomes a lane-centre path, the same way the simulator builds one: offset into the correct lane for left-hand traffic, corners smoothed, and speed limits from OSM. |
| Traffic | Ahead of you: cars, autos, motorbikes and buses following the Intelligent Driver Model. They stop at red lights, and sometimes brake suddenly for 1–4 s, as Delhi autos and buses do. |
| Signals | Two-phase signals with the simulator's timing (24 s green, 3 s amber, 2 s all-red), with random offsets. |
| Pedestrians | They step into the road ahead at crossings and elsewhere. |
| Ego car | A kinematic bicycle with a 0.9 rad/s steering-rate limit, a 0.25 s actuator lag, +2.5 / −8 m/s² limits and no reverse. |

**Observation (30 numbers)**

This is what TALOS perception and the map hand the planner:

- speed and the speed limit
- lateral offset and heading error to the lane centre
- current steering and acceleration
- road curvature 5–60 m ahead
- the next signal: distance, colour and time to change
- the lead vehicle: gap, relative speed and acceleration
- the nearest crossing pedestrian
- the distance to go
- the previous action

**Action, reward and endings**

- **Action:** `[steer, accel]` in [−1, 1]². Steering maps to ±0.6 rad. Acceleration maps to +2.5 m/s² for positive values and −8 m/s² for negative ones.
- **Reward:** progress, minus penalties for:
  - lateral error
  - jerk
  - speeding
  - steering chatter
- **Terminal penalties:**
  - collision: −100 − 5 × impact speed (m/s)
  - leaving the road: −50
  - running a red light: −20
- **Success bonus:** +20.
- **Why these sizes:** progress pays 0.1 per metre, so a 1 km route is worth about 100. Every failure must cost more than finishing earns, or reinforcement learning will happily trade crashes for speed. An early version charged only 10 + speed per collision, and PPO learned to do exactly that. The constants are `R_*` in [`env.py`](../ml/talos_ml/sim/env.py).

Gymnasium users can use `gymnasium.make("TalosDrive-v0")` after `import talos_ml.sim.gym_env`.

### 2. The expert

`talos_ml.sim.expert.Expert` is a line-by-line port of the TALOS planner ([`planner.js`](../packages/autopilot/src/planner.js)), with the same constants:

- **Lateral:** pure pursuit with a look-ahead of 2.5 m + 0.6 s × speed.
- **Longitudinal:** IDM against the most constraining "virtual lead": the lead vehicle, a predicted pedestrian crossing, a red or stoppable yellow stop line, a curve limit or the end of the route.
- **AEB:** triggers below 1.6 s time-to-collision.

On 50 fixed Delhi routes (98 km), the expert scores:

| Metric | Result |
| --- | --- |
| Success | 98 % |
| Collisions | 1 (1.0 per 100 km) |
| Red-light violations | 0 |
| Off-road | 0 |
| Mean speed | 23.7 km/h |

The one failure is a collision in dense traffic: the expert is strong, not perfect, and that is the bar a learned policy is measured against. Check it yourself with `talos-ml eval expert`.

### 3. Imitation learning

```bash
talos-ml collect --episodes 200 --out data/expert          # ~4 min, ~1.3 M samples
talos-ml train bc --data data/expert --out runs/bc          # behaviour cloning
talos-ml train dagger --init runs/bc --data data/expert --iters 5 --out runs/dagger
```

**Collection** uses [DART](https://arxiv.org/abs/1703.09327) noise: the executed action is perturbed, but the expert's clean action is recorded. This way the data contains recoveries from small mistakes.

**Behaviour cloning** is supervised regression with a validation split. On its own it suffers from compounding errors: the student drifts into states the expert never visited. With little data this is severe: 30 demonstration episodes gave a policy that finished only 10 % of its routes. With 60 episodes (484k samples) it reaches 87 %, and DAgger closes more of the gap (see the [smoke run](#a-full-smoke-run)).

**[DAgger](https://arxiv.org/abs/1011.0686)** fixes that. The student drives, the expert labels the states the student actually visits, and the data is aggregated and the student retrained. The expert's share of the driving, β, halves every iteration. Each iteration prints closed-loop metrics.

### 4. Reinforcement learning

```bash
talos-ml train ppo --init runs/dagger --steps 2000000 --envs 8 --out runs/ppo
```

This is PPO with generalised advantage estimation, a clipped objective and early stopping on KL divergence. It is written in about 200 lines you can read in one sitting ([`ppo.py`](../ml/talos_ml/train/ppo.py)).

Starting from the DAgger policy is strongly recommended. Imitation gets the car driving, and PPO then optimises the reward directly, especially safety margins and comfort. Fine-tuning a policy that already drives well is fragile, though: a few noisy gradient steps can undo what imitation learned. An early version of this trainer took a 80 % policy down to 5 % in three updates. So when `--init` is given, `train ppo`:

- **warms up the critic first** with the actor frozen, so the first advantages are not noise;
- **starts with small exploration noise** (σ = 0.15) and a lower learning rate for the actor;
- **anchors the actor** to its starting point with a penalty that fades over the run (as in DAPG);
- **scales rewards for the critic** (terminal rewards are ±20–100) and clips actor and critic gradients separately, so a large value gradient cannot shrink the policy's step;
- **evaluates as it goes and keeps the best checkpoint**, which can be the one it started from.

Two million steps take roughly 15–40 minutes on a 4-core machine, depending on how often it evaluates.

### 5. Evaluation and promotion gates

```bash
talos-ml eval runs/ppo --episodes 100 --gate --register
```

Every candidate drives the **same fixed routes** (seeds from 10 000). The run reports:

- success rate
- collisions per episode and per 100 km
- red-light violations
- off-road and timeout rates
- mean speed
- RMS jerk and RMS lateral error

It replaces the current model in `ml/models/registry.json` only if it passes every gate:

| Gate | Rule |
| --- | --- |
| Collisions per episode | ≤ current |
| Red-light violations | ≤ current |
| Off-road rate | ≤ current |
| Success rate | ≥ current − 2 % |
| RMS jerk | ≤ current × 1.10 |

A failing gate exits with code 2, so CI can block a regression.

### 6. Export

```bash
talos-ml export runs/ppo --onnx models/policy.onnx --json models/policy.json
```

| File | Use it with |
| --- | --- |
| `policy.onnx` | onnxruntime, TensorRT on a Jetson, or onnxruntime-web in the browser |
| `policy.json` | Plain weights for a few lines of JavaScript |
| `policy.npz` | `talos_ml.policy.NumpyPolicy`, with no PyTorch needed |

The policy maps 30 floats to 2 and runs in about 20 µs.

**Deployment rule.** A learned policy replaces the *planner*, never the safety supervisor. The supervisor ([`safety.rs`](../crates/talos-brain/src/safety.rs)) still limits every command, watches sensor health and hands control back to the driver. Weights are published as release assets and never committed.

## Perception data

| Command | What it does |
| --- | --- |
| `talos-ml data report drive.talos.zip` | Pixel-level checks on stored frames: sharpness (variance of the Laplacian), exposure clipping and horizon position. These complement the telemetry metrics in the [data format](DATA_FORMAT.md#quality-metrics). |
| `talos-ml data autolabel logs/*.zip --out data/yolo` | Runs a pretrained YOLO over contributed frames and writes a YOLO-format dataset of pseudo-labels. Classes: person, bicycle, car, motorcycle, bus, truck, traffic light and stop sign. Review low-confidence boxes before training. |
| `yolo train data=data/yolo/data.yaml model=yolo11n.pt epochs=50 imgsz=640` | Fine-tunes the detector (Ultralytics). Export with `yolo export format=onnx` and point the [perception service](../ml/serve/server.py) at it. |
| `talos-ml privacy blur drive.talos.zip` | Blurs faces (OpenCV cascades) and, given `--plate-model`, number plates, in every frame. It marks the manifest `privacy.blurred: true`. Run it before frames are published. |
| `talos-ml calib photos/*.jpg --board 9x6 --square-mm 25` | Checkerboard calibration. It prints `fx, fy, cx, cy`, the distortion coefficients and the horizontal field of view, ready for `cameras[].intrinsics` in a drive log. |

These commands need `pip install -e ".[vision]"`, which installs OpenCV and Ultralytics.

## The assistant (local RAG)

```bash
talos-ml rag index                         # docs, READMEs and source-file headers (+ --logs data/fleet/contributions/accepted)
talos-ml rag search "how long is the amber light"
talos-ml rag ask "why did the car brake at the signal?"
```

**Retrieval** is hybrid:

- **BM25** with light stemming. It is pure Python and always available.
- **Dense embeddings**, when available, fused with BM25 by reciprocal rank. Two backends are tried:
  - `nomic-embed-text` through [Ollama](https://ollama.com)
  - `BAAI/bge-small-en-v1.5` through sentence-transformers on the CPU

**Answers** come from an open model:

- **Ollama.** The default is `qwen2.5:3b`; `llama3.2:3b`, `phi4-mini` and `gemma3:4b` also work well on a laptop.
- **Any OpenAI-compatible local server.** Set `TALOS_LLM_URL`, for example llama.cpp's `llama-server`, LM Studio or vLLM.

The prompt tells the model to answer only from numbered passages and to cite them. Without a running model, the command prints the most relevant passages instead.

```bash
ollama pull qwen2.5:3b && ollama pull nomic-embed-text
talos-ml rag index --embed ollama
talos-ml rag ask "what does the quality score's camera part measure?"
```

Drive-log summaries are indexed without coordinates. They contain the duration, distance, quality grade, cameras and event counts, so you can ask "which drives had hard braking at night?" across a fleet. [`ml/rag/ride_memory.py`](../ml/rag/ride_memory.py) does the same for the fleet server's ride reports and adds geofenced search.

## Laptop budgets

### A full smoke run

The whole pipeline at small scale, on the full Delhi world, on a 4-vCPU cloud machine with no GPU. Total time: **7 min 30 s**.

```bash
talos-ml collect --episodes 60 --out data/expert                                   # 484k samples
talos-ml train bc --data data/expert --out runs/bc --epochs 15
talos-ml train dagger --init runs/bc --data data/expert --iters 3 --episodes 20 --epochs 10 --out runs/dagger
talos-ml train ppo --init runs/dagger --steps 49152 --envs 8 --out runs/ppo
```

Evaluated on the same 50 fixed routes (about 94 km):

| Policy | Success | Collisions / episode | Red lights | Off-road |
| --- | --- | --- | --- | --- |
| Expert (the bar) | 98 % | 0.02 | 0 | 0 % |
| Behaviour cloning, 15 epochs | 87 % | 0.10 | 0 | 0 % |
| DAgger, 3 iterations | 90 % | 0.08 | 2 | 0 % |
| PPO from DAgger, 49k steps | **94 %** | 0.06 | 2 | 0 % |

The BC row comes from its own 30-route check at the end of training. Treat these as a smoke test, not a benchmark: 50 routes give a success rate within roughly ±7 points. Run the defaults (200 episodes, 5 DAgger iterations, 2 M PPO steps) for a real model, and always gate on the 100-route evaluation.

### Time per step

Same machine:

| Step | Time |
| --- | --- |
| Environment | ~2,000–2,500 steps/s on one core |
| Expert evaluation, 50 routes | ~45 s |
| Collecting 60 / 200 episodes | ~2 / ~7 min |
| Behaviour cloning, 484k samples, 15 epochs, 128×128 MLP | ~20 s |
| Behaviour cloning, 1.6 M samples, 30 epochs | ~10 min on CPU |
| DAgger, 3 iterations of 20 episodes | ~2.5 min |
| PPO | ~1,000 steps/s with evaluations, ~5,000 without |
| RAG index of the docs, BM25 only | < 1 s |
| RAG index with Ollama embeddings | ~30 s |

Datasets, runs and weights go in `ml/data/`, `ml/runs/` and `ml/models/`, which are ignored by git. Only `ml/models/registry.json` is tracked.

## What's next

- **A pixels-to-features perception head.** Distil the tracker's object list from camera frames recorded in the simulator, where ground truth is free. This closes the loop from images to the policy.
- **The browser simulator as an evaluation backend.** Run candidates in the full 3D Delhi world through `window.talos` in headless Chromium for the final gate.
- **Learning from contributed drives.** Fit the IDM and traffic parameters to real Delhi traffic, and mine hard-brake events into scenario tests.
