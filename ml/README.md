# ml/: learning for TALOS

Everything here runs on a laptop CPU. A GPU only makes it faster, and nothing needs a cloud account or an API key. The full guide, with the reasoning behind each step, is [docs/AI_ML.md](../docs/AI_ML.md).

```
ml/
├── talos_ml/            the `talos-ml` package
│   ├── world/           the compiled OpenStreetMap road graph (Delhi by default) and lane-centre paths
│   ├── sim/             DrivingEnv: a 20 Hz driving gym with signals, traffic and pedestrians (+ Gymnasium wrapper)
│   ├── expert.py        the rule-based planner the learners imitate (pure pursuit + IDM + AEB)
│   ├── policy.py        MLP policies: PyTorch for training, pure NumPy for inference
│   ├── train/           collect (DART noise), bc, dagger, ppo
│   ├── evaluate.py      closed-loop metrics on fixed routes, promotion gate, model registry
│   ├── export.py        ONNX and JSON weights, checked against the NumPy policy
│   ├── data/            drive-log reports, YOLO auto-labelling, face/plate blurring, checkerboard calibration
│   └── rag/             retrieval over the docs and your drives, answered by an open model (Ollama or OpenAI-compatible)
├── serve/               perception service: the `http` backend for TALOS Core (YOLO via Ultralytics)
├── rag/ride_memory.py   retrieval over the fleet server's ride reports, with a geofence
├── models/registry.json which model is current, and every candidate's scores (the only tracked file in models/)
└── tests/               pytest, NumPy only
```

## Install

```bash
cd ml
python -m venv .venv && . .venv/bin/activate
pip install -e .              # gym, expert, NumPy inference, evaluation, RAG (BM25)
pip install -e ".[train]"     # + PyTorch, ONNX export
pip install -e ".[vision]"    # + Ultralytics / OpenCV for auto-labelling, blurring, calibration
pip install -e ".[gym,rag]"   # + Gymnasium wrapper, dense embeddings for RAG
pip install -e ".[dev]" && pytest
```

## The pipeline

```bash
talos-ml world                                              # what the gym drives on
talos-ml eval expert --episodes 50                          # the bar: ~98 % success
talos-ml collect --episodes 200 --out data/expert           # ~4 min
talos-ml train bc     --data data/expert --out runs/bc
talos-ml train dagger --init runs/bc --data data/expert --iters 5 --out runs/dagger
talos-ml train ppo    --init runs/dagger --steps 2000000 --out runs/ppo
talos-ml eval runs/ppo --episodes 100 --gate --register     # promoted only if no worse on safety
talos-ml export runs/ppo --onnx runs/ppo/policy.onnx --json runs/ppo/policy.json
```

All commands take `--world delhi | synthetic | path/to/graph.json.gz`. Datasets, runs and weights go in `data/`, `runs/` and `models/`, which git ignores.

**On PPO.** Fine-tuning a policy that already drives well is fragile: a few noisy policy-gradient steps can undo what imitation learned. `train ppo` defends against that. It warms the critic up before touching the actor, starts with small exploration noise, anchors the actor to its starting point, scales rewards for the critic, and evaluates as it goes. It always returns the best checkpoint it saw, which can be the one it started from. Short runs (under ~100k steps) usually end there. Gains need long runs with large batches.

## Data, perception and retrieval

```bash
talos-ml data report drive.talos.zip                        # quality, coverage, events
talos-ml data autolabel drive.talos.zip --model yolo11n.pt  # boxes for review
talos-ml privacy blur drive.talos.zip --out drive.blurred.zip  # faces and plates
talos-ml calib photos/*.jpg --board 9x6 --square-mm 25       # camera intrinsics
talos-ml rag index && talos-ml rag ask "how does the safety supervisor decide to stop?"
```

The perception service gives TALOS Core real detections:

```bash
pip install -r serve/requirements.txt
uvicorn ml.serve.server:app --host 0.0.0.0 --port 8500      # run from the repository root
TALOS_PERCEPTION=http TALOS_PERCEPTION_URL=http://localhost:8500/detect npm run dev
```

The default model is `yolo11n.pt`, downloaded on first run. Override it with `TALOS_MODEL`, or point it at a fine-tuned or exported checkpoint. Core keeps at most one request in flight per camera, so latency never piles up.

Every learned policy runs **behind** the safety supervisor, never instead of it.
