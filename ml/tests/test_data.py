import numpy as np
import pytest

from talos_ml.data.quality import frame_quality, laplacian_var
from talos_ml.data.tdl import DriveLog, write_minimal


def test_read_drive_log(tmp_path):
    recs = [
        {"t": 0, "type": "gps", "lat": 28.63, "lon": 77.21, "speed": 0},
        {"t": 20, "type": "imu", "ax": 0.1, "ay": 0, "az": 9.8},
        {"t": 1000, "type": "event", "kind": "hard_brake", "value": -3.4},
    ]
    p = write_minimal(tmp_path / "d.talos.zip", recs, {"region": {"city": "New Delhi", "country": "IN"}})
    dl = DriveLog.open(p)
    assert len(dl.of("gps")) == 1
    t = dl.table("imu", ["ax", "az"])
    assert t.shape == (1, 3) and t[0, 0] == pytest.approx(0.02)
    card = dl.summary_card()
    assert "New Delhi" in card and "hard_brake ×1" in card and "28.63" not in card  # no coordinates in the card


def test_rejects_other_versions(tmp_path):
    p = write_minimal(tmp_path / "d.zip", [], {"version": 2})
    with pytest.raises(ValueError, match="version"):
        DriveLog.open(p)


def test_blur_detector():
    rng = np.random.default_rng(0)
    sharp = rng.uniform(0, 255, (120, 160)).astype(np.float32)
    k = np.ones(9) / 9
    blurry = np.apply_along_axis(lambda r: np.convolve(r, k, mode="same"), 1, sharp)
    blurry = np.apply_along_axis(lambda c: np.convolve(c, k, mode="same"), 0, blurry)
    assert laplacian_var(sharp) > 20 * laplacian_var(blurry)
    q = frame_quality(sharp)
    assert 0 <= q["clipped_bright"] <= 1 and q["horizon"] is not None
