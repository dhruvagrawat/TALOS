# Tutorial 9: Plug in a real object detector

> **Time:** 20 minutes · **You need:** Python 3.10+, about 1 GB of disk (PyTorch and Ultralytics), and the stack from [tutorial 2](02-run-the-stack.md) · **You'll learn:** how TALOS Core uses a perception service, and how to swap in your own model.

The simulator hands Core its detections directly (the `passthrough` backend). Real cameras send only pixels, so something has to find the cars, people and traffic lights in them. That is the **perception service**: a small HTTP server in [`ml/serve`](../../ml/serve/server.py) that runs YOLO. Core sends it each frame (latest-wins: at most one request in flight per camera, so latency never piles up) and does all the 3D geometry, tracking and planning itself.

```
camera ──JPEG──► TALOS Core ──POST /detect (JPEG)──► perception service (YOLO)
                    ▲                                         │
                    └──── {detections:[{cls, score, bbox, state?}]} ◄──┘
```

## 1. Install and start the service

```bash
python -m venv ml/.venv && source ml/.venv/bin/activate        # or reuse the one from npm run setup -- --ml
pip install -r ml/serve/requirements.txt
uvicorn ml.serve.server:app --host 0.0.0.0 --port 8500         # from the repository root
```

The first request downloads `yolo11n.pt` (about 6 MB).

## 2. Test it on its own

Any JPEG with a street scene works. Ultralytics ships one:

```bash
IMG=$(python -c "import ultralytics,os;print(os.path.join(os.path.dirname(ultralytics.__file__),'assets','bus.jpg'))")
curl -s -X POST --data-binary @"$IMG" -H 'content-type: image/jpeg' localhost:8500/detect
```

```json
{"detections":[{"cls":"bus","score":0.94,"bbox":[3.8,229.4,792.4,499.0]},
               {"cls":"person","score":0.888,"bbox":[671.0,394.8,138.8,483.9]}, …],
 "model":"yolo11n.pt","ms":40.3}
```

`bbox` is `[x, y, width, height]` in pixels of the image sent. On a 4-core CPU with no GPU, YOLO11n takes **about 45 ms** a frame. The first call is slower (about 0.6 s) while the model loads.

## 3. Connect it to Core

```bash
TALOS_PERCEPTION=http TALOS_PERCEPTION_URL=http://localhost:8500/detect npm run dev
```

Core's start line confirms it: `perception=http`. Now give it a camera, a phone ([tutorial 3](03-phone-as-camera.md)) or a video:

```bash
npm run camera:bridge -- --input street.mp4 --position front --fov 90 --realtime
```

Check what Core sees:

```bash
curl -s localhost:8080/api/status | python -m json.tool | grep -A4 '"perception"'
# "backend": "http", "latencyMs": 40, "errors": 0
```

Each camera in `/api/status` now reports a `detections` count, and the tracked objects feed the planner.

## 4. Use a better or your own model

| Setting | Default | Notes |
| --- | --- | --- |
| `TALOS_MODEL` | `yolo11n.pt` | `yolo11s.pt` is more accurate and ~2× slower; any Ultralytics checkpoint, `.onnx` or TensorRT `.engine` |
| `TALOS_CONF` | `0.35` | Minimum confidence |
| `TALOS_IMGSZ` | `640` | Inference size; 480 is faster, 960 sees farther |

**Fine-tune for Indian roads** (autos, cycle-rickshaws, cattle) on frames from contributed drives:

```bash
talos-ml data autolabel drives/*.talos.zip --model yolo11s.pt --out data/yolo   # draft labels for review
yolo train data=data/yolo/data.yaml model=yolo11n.pt epochs=50 imgsz=640
TALOS_MODEL=runs/detect/train/weights/best.pt uvicorn ml.serve.server:app --port 8500
```

**Use any other model or runtime.** The contract is deliberately tiny: accept a JPEG at `POST /detect` and return `{"detections": [{"cls", "score", "bbox": [x, y, w, h], "state"?}]}`. `state` is the traffic-light colour: `red`, `yellow`, `green` or `unknown`. Core tracks `person`, `bicycle`, `car`, `motorcycle`, `bus` and `truck`, and reads signals from `traffic_light`. Other classes are ignored by the tracker, so map new ones (an auto-rickshaw is a `car`-sized vehicle) onto these. Write it in anything.

## Check it worked

- `curl …/detect` returns detections for a street image.
- `/api/status` shows `"backend": "http"` with `errors: 0` and a latency in milliseconds.
- In the Core log, no `perception backend error` lines.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `perception backend error (…): fetch failed` in Core's log | The service isn't reachable at `TALOS_PERCEPTION_URL`; check host and port |
| Detection takes over 150 ms | Use `yolo11n`, lower `TALOS_IMGSZ`, or export to ONNX/OpenVINO; with a GPU, install the CUDA build of PyTorch |
| No traffic-light colours | Colour comes from the lit area of the light's crop; tiny, distant lights may have none. A higher `TALOS_IMGSZ` helps |
| `ModuleNotFoundError: ml` | Start `uvicorn` from the repository root |

**Next:** [Tutorial 10](10-your-city.md): build another city for the simulator.
