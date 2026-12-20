import numpy as np
import pytest

torch = pytest.importorskip("torch")

from talos_ml.policy import NumpyPolicy, TorchPolicy  # noqa: E402
from talos_ml.rollout import Dataset  # noqa: E402
from talos_ml.sim.env import OBS_DIM  # noqa: E402
from talos_ml.train.bc import fit  # noqa: E402


def test_bc_fits_and_numpy_matches(tmp_path):
    rng = np.random.default_rng(0)
    X = rng.normal(size=(2000, OBS_DIM)).astype(np.float32)
    Y = np.tanh(X[:, :2] * 0.5).astype(np.float32)
    pol = TorchPolicy(hidden=(32, 32))
    info = fit(pol, Dataset(X, Y), epochs=20, batch=256, log=lambda *_: None)
    assert info["val_loss"] < 0.02
    pol.save(tmp_path / "run")
    npol = NumpyPolicy(tmp_path / "run")
    assert np.allclose(npol(X[:10]), pol(X[:10]), atol=1e-5)
