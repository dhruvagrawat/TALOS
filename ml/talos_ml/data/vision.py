"""Vision tools that need OpenCV / Ultralytics (``pip install talos-ml[vision]``).

autolabel  run a pretrained detector over drive-log frames → a YOLO-format dataset
           (pseudo-labels; review the low-confidence ones before training on them)
blur       blur faces and number plates in frames before they are published
calibrate  pinhole intrinsics + distortion from checkerboard photos
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from .tdl import DriveLog

#: detector classes TALOS cares about (COCO ids) → dataset ids
CLASSES = {
    0: ("person", 0),
    1: ("bicycle", 1),
    2: ("car", 2),
    3: ("motorcycle", 3),
    5: ("bus", 4),
    7: ("truck", 5),
    9: ("traffic light", 6),
    11: ("stop sign", 7),
}


def _cv2():
    try:
        import cv2
    except ImportError as e:  # pragma: no cover
        raise SystemExit("OpenCV is needed: pip install -e 'ml[vision]'") from e
    return cv2


def autolabel(
    logs: list[str], out: str, model: str = "yolo11n.pt", conf: float = 0.35, val_every: int = 10, log=print
) -> dict:
    cv2 = _cv2()
    try:
        from ultralytics import YOLO
    except ImportError as e:  # pragma: no cover
        raise SystemExit("Ultralytics is needed: pip install -e 'ml[vision]'") from e
    det = YOLO(model)
    root = Path(out)
    for split in ("train", "val"):
        (root / "images" / split).mkdir(parents=True, exist_ok=True)
        (root / "labels" / split).mkdir(parents=True, exist_ok=True)
    n = boxes = 0
    for path in logs:
        dl = DriveLog.open(path)
        for rec, data in dl.frames():
            img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
            if img is None:
                continue
            h, w = img.shape[:2]
            res = det.predict(img, conf=conf, verbose=False)[0]
            lines = []
            for b in res.boxes:
                c = int(b.cls)
                if c not in CLASSES:
                    continue
                x1, y1, x2, y2 = b.xyxy[0].tolist()
                lines.append(
                    f"{CLASSES[c][1]} {(x1 + x2) / 2 / w:.6f} {(y1 + y2) / 2 / h:.6f} {(x2 - x1) / w:.6f} {(y2 - y1) / h:.6f}"
                )
            split = "val" if n % val_every == 0 else "train"
            name = f"{dl.manifest['id']}_{rec.get('camera', 'cam')}_{rec['index']:06d}"
            cv2.imwrite(str(root / "images" / split / f"{name}.jpg"), img)
            (root / "labels" / split / f"{name}.txt").write_text("\n".join(lines))
            n += 1
            boxes += len(lines)
        log(f"  {path}: {n} frames so far, {boxes} boxes")
    names = {i: name for _, (name, i) in CLASSES.items()}
    (root / "data.yaml").write_text(
        f"path: {root.resolve()}\ntrain: images/train\nval: images/val\nnames: {json.dumps(names)}\n"
    )
    return {"frames": n, "boxes": boxes, "dataset": str(root / "data.yaml")}


def blur_image(img: np.ndarray, plate_model: str | None = None) -> tuple[np.ndarray, int]:
    """Faces with OpenCV's bundled Haar cascade (frontal + profile), plates with an optional
    YOLO plate model. Returns the image and the number of regions blurred."""
    cv2 = _cv2()
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    regions = []
    for name in ("haarcascade_frontalface_default.xml", "haarcascade_profileface.xml"):
        casc = cv2.CascadeClassifier(cv2.data.haarcascades + name)
        regions += [tuple(r) for r in casc.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=4, minSize=(16, 16))]
    if plate_model:
        from ultralytics import YOLO

        for b in YOLO(plate_model).predict(img, conf=0.25, verbose=False)[0].boxes:
            x1, y1, x2, y2 = map(int, b.xyxy[0].tolist())
            regions.append((x1, y1, x2 - x1, y2 - y1))
    for x, y, w, h in regions:
        pad = int(0.15 * max(w, h))
        x0, y0 = max(0, x - pad), max(0, y - pad)
        roi = img[y0 : y + h + pad, x0 : x + w + pad]
        if roi.size:
            k = max(15, (max(w, h) // 3) | 1)
            img[y0 : y + h + pad, x0 : x + w + pad] = cv2.GaussianBlur(roi, (k, k), 0)
    return img, len(regions)


def blur_log(path: str, out: str, plate_model: str | None = None) -> dict:
    """Copy a drive log with every stored frame blurred; sets ``privacy.blurred`` in the manifest."""
    import zipfile

    cv2 = _cv2()
    total = frames = 0
    with zipfile.ZipFile(path) as zin, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == "manifest.json":
                m = json.loads(data)
                m.setdefault("privacy", {})["blurred"] = True
                data = json.dumps(m).encode()
            elif item.filename.startswith("frames/") and item.filename.lower().endswith(
                (".jpg", ".jpeg", ".png", ".webp")
            ):
                img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
                if img is not None:
                    img, n = blur_image(img, plate_model)
                    total += n
                    frames += 1
                    data = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 90])[1].tobytes()
            zout.writestr(
                item.filename,
                data,
                compress_type=zipfile.ZIP_STORED if item.filename.startswith("frames/") else zipfile.ZIP_DEFLATED,
            )
    return {"frames": frames, "regions_blurred": total, "out": out}


def calibrate(images: list[str], board: tuple[int, int] = (9, 6), square_mm: float = 25.0) -> dict:
    """Checkerboard calibration. ``board`` counts inner corners (columns, rows).

    Print a checkerboard, photograph it 15–30 times from different angles and distances with
    the camera *as mounted* (same zoom/resolution), then pass the photos here. Paste the result
    into the drive-log manifest as ``cameras[].intrinsics``.
    """
    cv2 = _cv2()
    objp = np.zeros((board[0] * board[1], 3), np.float32)
    objp[:, :2] = np.mgrid[0 : board[0], 0 : board[1]].T.reshape(-1, 2) * square_mm / 1000.0
    obj_pts, img_pts, size, used = [], [], None, 0
    for f in images:
        img = cv2.imread(f, cv2.IMREAD_GRAYSCALE)
        if img is None:
            continue
        size = img.shape[::-1]
        ok, corners = cv2.findChessboardCorners(img, board, cv2.CALIB_CB_ADAPTIVE_THRESH + cv2.CALIB_CB_NORMALIZE_IMAGE)
        if not ok:
            continue
        corners = cv2.cornerSubPix(
            img, corners, (11, 11), (-1, -1), (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 1e-3)
        )
        obj_pts.append(objp)
        img_pts.append(corners)
        used += 1
    if used < 5:
        raise SystemExit(f"the checkerboard was found in only {used} photos; need at least 5 (15+ recommended)")
    rms, K, dist, _, _ = cv2.calibrateCamera(obj_pts, img_pts, size, None, None)
    k1, k2, p1, p2, k3 = dist.ravel()[:5]
    fov = 2 * np.degrees(np.arctan(size[0] / (2 * K[0, 0])))
    return {
        "width": size[0],
        "height": size[1],
        "fov": round(float(fov), 2),
        "rms_px": round(float(rms), 3),
        "images_used": used,
        "intrinsics": {
            "fx": round(float(K[0, 0]), 2),
            "fy": round(float(K[1, 1]), 2),
            "cx": round(float(K[0, 2]), 2),
            "cy": round(float(K[1, 2]), 2),
            "k1": round(float(k1), 5),
            "k2": round(float(k2), 5),
            "p1": round(float(p1), 5),
            "p2": round(float(p2), 5),
            "k3": round(float(k3), 5),
        },
    }
