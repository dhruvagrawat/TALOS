# ml/ — learning for TALOS

TALOS Core is model-agnostic: anything that turns a JPEG into `{cls, score, bbox, state?}` boxes can be its eyes, and every ride produces data that can make the next ride better. This folder holds the Python side.

```
ml/
├── serve/        perception service — the `http` backend for TALOS Core (YOLO via Ultralytics)
└── rag/          ride memory — retrieval over fleet ride reports and hazards
```

## Perception service (`serve/`)

```bash
python -m venv ml/.venv && source ml/.venv/bin/activate
pip install -r ml/serve/requirements.txt
uvicorn ml.serve.server:app --host 0.0.0.0 --port 8500

# point TALOS Core at it
TALOS_PERCEPTION=http TALOS_PERCEPTION_URL=http://localhost:8500/detect npm run dev
```

* Default model: `yolo11n.pt` (downloaded on first run). Override with `TALOS_MODEL=yolo11s.pt` or a fine-tuned checkpoint / exported ONNX/TensorRT engine.
* Traffic-light colour is classified from the crop's lit hue (simple, replaceable by a small classifier).
* Contract: see the docstring in `serve/server.py`. Core sends at most one request in flight per camera, so latency never piles up.

## Ride memory (`rag/`)

```bash
python ml/rag/ride_memory.py "hard-brake pedestrian"
python ml/rag/ride_memory.py --near 37.7749,-122.4194 --radius 300
```

Builds text "scenario cards" from `data/fleet/reports.jsonl` and ranks them with BM25 and an optional geofence. The cards are designed to be fed to an LLM as context or to select training clips. Swap BM25 for embeddings + a vector index when the fleet grows — the card format stays the same.

## Training roadmap (cheap by design)

1. **Data from the fleet, not from a data centre.** Core already uploads where hard brakes and disengagements happen. Next step: phones keep a rolling 20 s buffer and upload clips only around those events (with consent) — a tiny, high-value dataset.
2. **Auto-labelling.** Run a large detector offline on uploaded clips; humans only review disagreements.
3. **Small, fast students.** Fine-tune YOLO-n/s class models and export to ONNX / TFLite / CoreML so they run on the phones themselves (the camera node already supports on-device detection).
4. **Lane & drivable-area segmentation** for map-free lateral control.
5. **Learned planning in simulation first.** Train imitation policies on fleet rides, evaluate in `apps/web/sim` at scale (headless, via `window.talos`), and only ever deploy them **behind** the safety supervisor.
