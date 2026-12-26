"""Pixel-level quality checks for camera frames (the telemetry-only checks live in
packages/datalog/src/metrics.js and run before upload).

  sharpness   variance of the Laplacian; < 60 is usually motion blur or a smeared windscreen
  exposure    mean brightness and the share of clipped (near-black / near-white) pixels
  horizon     row of the strongest horizontal edge band, as a fraction of the image height;
              far from ~0.4–0.6 means the camera is pitched up or down

Works with NumPy alone (PIL or OpenCV is used to decode JPEGs if available).
"""

from __future__ import annotations

import io

import numpy as np


def decode(jpeg: bytes) -> np.ndarray:
    """JPEG/PNG bytes → grayscale float array in [0, 255]."""
    try:
        import cv2

        img = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_GRAYSCALE)
        if img is not None:
            return img.astype(np.float32)
    except ImportError:
        pass
    from PIL import Image  # pillow ships with most Python installs that have NumPy

    return np.asarray(Image.open(io.BytesIO(jpeg)).convert("L"), dtype=np.float32)


def laplacian_var(g: np.ndarray) -> float:
    lap = -4 * g[1:-1, 1:-1] + g[:-2, 1:-1] + g[2:, 1:-1] + g[1:-1, :-2] + g[1:-1, 2:]
    return float(lap.var())


def frame_quality(g: np.ndarray) -> dict:
    h = g.shape[0]
    gy = np.abs(np.diff(g, axis=0)).mean(axis=1)
    band = np.convolve(gy, np.ones(9) / 9, mode="same")
    lo, hi = int(h * 0.2), int(h * 0.8)
    horizon = (lo + int(np.argmax(band[lo:hi]))) / h if hi > lo else None
    return {
        "sharpness": round(laplacian_var(g), 1),
        "brightness": round(float(g.mean()), 1),
        "clipped_dark": round(float((g < 8).mean()), 3),
        "clipped_bright": round(float((g > 247).mean()), 3),
        "horizon": round(horizon, 3) if horizon is not None else None,
    }


def assess(frames: list[np.ndarray]) -> dict:
    qs = [frame_quality(f) for f in frames]
    if not qs:
        return {"frames": 0}
    sharp = np.array([q["sharpness"] for q in qs])
    bright = np.array([q["brightness"] for q in qs])
    hz = np.array([q["horizon"] for q in qs if q["horizon"] is not None])
    issues = []
    if np.median(sharp) < 60:
        issues.append(
            "frames are blurry (median Laplacian variance < 60): clean the windscreen, use a faster shutter or a rigid mount"
        )
    if np.mean([q["clipped_bright"] for q in qs]) > 0.15:
        issues.append("over-exposed: lock exposure or avoid pointing at the sky")
    if np.mean([q["clipped_dark"] for q in qs]) > 0.3 and np.median(bright) > 40:
        issues.append("deep shadows clipped: enable HDR if the camera has it")
    if len(hz) and not 0.3 < float(np.median(hz)) < 0.7:
        issues.append(f"horizon at {np.median(hz):.0%} of the height: the camera is pitched; level it")
    return {
        "frames": len(qs),
        "sharpness_p50": round(float(np.median(sharp)), 1),
        "blurry_share": round(float((sharp < 60).mean()), 3),
        "brightness_p50": round(float(np.median(bright)), 1),
        "horizon_p50": round(float(np.median(hz)), 3) if len(hz) else None,
        "issues": issues,
    }
