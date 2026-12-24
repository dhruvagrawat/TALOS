"""
TALOS perception service — the `http` perception backend for TALOS Core.

    pip install -r ml/serve/requirements.txt
    uvicorn ml.serve.server:app --host 0.0.0.0 --port 8500
    # then run TALOS Core with:
    TALOS_PERCEPTION=http TALOS_PERCEPTION_URL=http://<this-host>:8500/detect npm run dev

Contract (kept deliberately tiny so any model/runtime can implement it):

    POST /detect            body: one JPEG image (Content-Type: image/jpeg)
                            header X-Talos-Sensor: <camera id> (optional, for logging)
    200 {"detections": [{"cls": "car", "score": 0.91, "bbox": [x, y, w, h], "state": "red"?}],
         "model": "yolo11n.pt", "ms": 7.3}

bbox is in pixels of the image that was sent. Core rescales to the camera's calibrated
resolution and does all the 3D geometry, tracking and planning itself.
"""

from __future__ import annotations

import os
import time

import cv2
import numpy as np
from fastapi import FastAPI, Request, Response
from starlette.concurrency import run_in_threadpool
from ultralytics import YOLO

try:
    from .guard import MAX_BODY_BYTES, check_image
except ImportError:  # run as a plain script from ml/serve
    from guard import MAX_BODY_BYTES, check_image

MODEL_PATH = os.environ.get("TALOS_MODEL", "yolo11n.pt")  # downloaded automatically on first run
CONF = float(os.environ.get("TALOS_CONF", "0.35"))
IMG_SIZE = int(os.environ.get("TALOS_IMGSZ", "640"))

# COCO -> TALOS classes (everything else is ignored by the planner anyway)
CLASS_MAP = {
    "person": "person",
    "bicycle": "bicycle",
    "car": "car",
    "motorcycle": "motorcycle",
    "bus": "bus",
    "truck": "truck",
    "traffic light": "traffic_light",
    "stop sign": "stop_sign",
}

app = FastAPI(title="TALOS perception", version="0.1.0")
model = YOLO(MODEL_PATH)


def light_state(crop: np.ndarray) -> str:
    """Classify a traffic-light crop as red / yellow / green by its brightest lit hue."""
    if crop.size == 0:
        return "unknown"
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    lit = (hsv[..., 2] > 170) & (hsv[..., 1] > 90)
    if lit.sum() < 4:
        return "unknown"
    hue = hsv[..., 0][lit]
    red = np.count_nonzero((hue < 10) | (hue > 165))
    yellow = np.count_nonzero((hue >= 15) & (hue < 35))
    green = np.count_nonzero((hue >= 45) & (hue < 95))
    best = max((red, "red"), (yellow, "yellow"), (green, "green"))
    return best[1] if best[0] > 0 else "unknown"


@app.get("/health")
def health():
    return {"ok": True, "model": MODEL_PATH}


@app.post("/detect")
async def detect(request: Request):
    declared = int(request.headers.get("content-length") or 0)
    if declared > MAX_BODY_BYTES:
        return Response(status_code=413, content=f"image larger than {MAX_BODY_BYTES // 2**20} MB")
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY_BYTES:
            return Response(status_code=413, content=f"image larger than {MAX_BODY_BYTES // 2**20} MB")
    refused = check_image(bytes(body))
    if refused:
        return Response(status_code=refused[0], content=refused[1])
    img = cv2.imdecode(np.frombuffer(body, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return Response(status_code=415, content="body must be a JPEG or PNG image")
    t0 = time.perf_counter()
    # inference takes tens of milliseconds on a CPU: keep it off the event loop so other cameras are served
    result = (await run_in_threadpool(model.predict, img, imgsz=IMG_SIZE, conf=CONF, verbose=False))[0]
    names = result.names
    detections = []
    for box, score, cls_id in zip(result.boxes.xyxy.tolist(), result.boxes.conf.tolist(), result.boxes.cls.tolist()):
        cls = CLASS_MAP.get(names[int(cls_id)])
        if not cls:
            continue
        x1, y1, x2, y2 = box
        det = {
            "cls": cls,
            "score": round(float(score), 3),
            "bbox": [round(x1, 1), round(y1, 1), round(x2 - x1, 1), round(y2 - y1, 1)],
        }
        if cls == "traffic_light":
            det["state"] = light_state(img[int(y1) : int(y2), int(x1) : int(x2)])
        detections.append(det)
    return {"detections": detections, "model": MODEL_PATH, "ms": round((time.perf_counter() - t0) * 1000, 1)}
