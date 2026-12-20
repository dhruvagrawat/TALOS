# Tutorial 7: Train a driving policy on your laptop

> **Time:** 30 minutes (about 8 of them waiting) · **You need:** Python 3.10+ and about 2 GB of disk for PyTorch. No GPU · **You'll learn:** imitation learning, DAgger, PPO fine-tuning, closed-loop evaluation with a promotion gate, and ONNX export.

TALOS's driving brain is hand-written, explainable code. Learning is added only where it pays off, and only behind the safety supervisor. This tutorial trains a small neural network to drive the real Delhi road graph: first by copying the planner (imitation), then by improving on it with reinforcement learning. Every number below comes from a real run on a 4-core machine without a GPU.

## 1. Install

```bash
npm run setup -- --ml-train          # creates ml/.venv with talos-ml, PyTorch and ONNX
source ml/.venv/bin/activate         # Windows: ml\.venv\Scripts\activate
cd ml
talos-ml --help
```

On a CPU-only machine, the CPU build of PyTorch is much smaller. To get it, install it before setup: `pip install torch --index-url https://download.pytorch.org/whl/cpu`.

## 2. Meet the environment and the expert

```bash
talos-ml world
# 344,597 junctions, 466,099 edges, 32,219 km of road, driving side: left
# signalised junctions: 1,190
talos-ml eval expert --episodes 50
```

Each episode is a random 0.5–1.5 km route on Delhi's main roads, with traffic (cars, autos, bikes, buses that brake suddenly), signals on real cycles and crossing pedestrians. The policy sees **30 numbers** (its speed, lane offset, curvature ahead, the lead vehicle, the next signal, the nearest pedestrian…) and outputs **2**: acceleration and steering.

The **expert** is the rule-based planner: pure pursuit, IDM car-following and AEB. It is the bar to beat: about **98 %** of routes completed, 1 collision in 98 km, no red lights run.

## 3. Collect demonstrations

```bash
talos-ml collect --episodes 60 --out data/expert
# 60/60 episodes, 483,902 samples      (~2 min)
```

The expert drives while small random perturbations (DART noise) are added to what is *executed*. The *recorded* action stays the expert's clean one. That way the data includes recovering from mistakes, which pure copying lacks.

## 4. Behaviour cloning

```bash
talos-ml train bc --data data/expert --out runs/bc --epochs 15
# epoch 15/15  train 0.00119  val 0.00121  (20 s)
# saved → runs/bc  (success 0.867, collisions/ep 0.1, red 0)
```

Supervised regression: observations in, expert actions out. 87 % already, but cloning has a known flaw. Small errors push the car into situations the expert never visited, and the errors compound.

## 5. DAgger

```bash
talos-ml train dagger --init runs/bc --data data/expert --iters 3 --episodes 20 --epochs 10 --out runs/dagger
# iteration 1/3: β=0.50  success 95%  collisions 0.05/ep
# iteration 3/3: β=0.12  success 90%  collisions 0.10/ep        (~2.5 min)
```

DAgger fixes compounding errors. The **student** drives, the **expert** labels what it should have done in the states the student actually reached, and the student retrains on everything collected so far. β, the share of driving the expert still does, halves each iteration.

## 6. PPO fine-tuning

```bash
talos-ml train ppo --init runs/dagger --steps 49152 --envs 8 --out runs/ppo
#   start: success 90%  (critic warm-up: 4 updates)
#   update 15/24  eval: success 95%  collisions 0.05/ep
#   keeping the best checkpoint: update 15
```

Reinforcement learning optimises the reward directly: progress, comfort, and large penalties for collisions, red lights and leaving the road. Fine-tuning a policy that already drives well is fragile, so the trainer warms up the critic first, explores gently, anchors the policy to where it started, and **always returns the best checkpoint it saw**. That can be the starting one: PPO here can only help. Why each of these is needed is in [AI / ML → Reinforcement learning](../AI_ML.md#4-reinforcement-learning).

## 7. Evaluate and gate

```bash
talos-ml eval runs/dagger --episodes 50
talos-ml eval runs/ppo --episodes 50
```

Every candidate drives **the same fixed 50 routes**, so the numbers are comparable:

| Policy | Success | Collisions / episode | Red lights | Off-road |
| --- | --- | --- | --- | --- |
| Expert | 98 % | 0.02 | 0 | 0 % |
| DAgger | 90 % | 0.08 | 2 | 0 % |
| **PPO from DAgger** | **94 %** | 0.06 | 2 | 0 % |

Now the gate: a model is promoted only if it is **no worse on safety** (collisions, red lights, off-road) than the current one:

```bash
talos-ml eval runs/ppo --episodes 100 --gate --register
```

The decision and the scores are recorded in `ml/models/registry.json`, the only file under `models/` that git tracks.

## 8. Export

```bash
talos-ml export runs/ppo --onnx runs/ppo/policy.onnx --json runs/ppo/policy.json
```

The ONNX file runs in onnxruntime, TensorRT or a browser. The JSON holds plain weights for a dependency-free runtime. Export runs each file on 256 test inputs and refuses it unless it matches the trained policy:

```
  checked: onnx output matches the trained policy (max difference 3.7e-07 over 256 inputs)
  checked: json output matches the trained policy (max difference 7.4e-06 over 256 inputs)
```

## Go further

- **Scale up:** the defaults (200 episodes, 5 DAgger iterations, 2 M PPO steps) take about an hour on a CPU and give a stronger model.
- **Change the reward** in `ml/talos_ml/sim/env.py`. The constants at the top are commented, then compare runs with `talos-ml eval`.
- **Use other RL libraries:** `pip install -e ".[gym]"` gives a Gymnasium wrapper (`talos_ml.sim.gym_env`).
- **Train on a smaller graph:** `--world synthetic` (an 8×8 grid city) for quick experiments.

## Check it worked

- `ls runs/` shows `bc`, `dagger` and `ppo`, each with `policy.npz` (NumPy weights), `policy.pt`, `model.json` and `train.json` (the training history).
- `talos-ml eval runs/ppo --episodes 50` succeeds on 85 % or more of routes. Exact numbers vary with your random seed.
- `pytest` in `ml/` passes.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `No module named torch` | Install the train extra: `pip install -e ".[train]"` |
| ONNX export: `onnxscript` missing | `pip install onnxscript` (included in `[train]`) |
| PPO keeps the starting checkpoint | Expected on short runs: it never makes the policy worse. Train longer (`--steps 2000000`) for gains |
| Very slow | `--envs` should be about your number of CPU cores; close other heavy programs |

**Next:** [Tutorial 8](08-ask-the-docs.md): a local assistant that answers questions about TALOS and your drives.
