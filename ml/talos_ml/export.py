"""Export a trained policy for deployment: ONNX (onnxruntime, TensorRT, the browser via
onnxruntime-web) and a JSON weight file the JavaScript simulator can run directly."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from .sim.env import OBS_DIM


def export_onnx(run_dir: str | Path, out: str | Path) -> Path:
    from .policy import TorchPolicy, require_torch

    torch = require_torch()
    pol = TorchPolicy.load(run_dir)

    class Actor(torch.nn.Module):
        def __init__(self, net):
            super().__init__()
            self.net = net

        def forward(self, obs):
            return torch.tanh(self.net(obs))

    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    try:
        import onnxscript  # noqa: F401  (torch ≥ 2.9 exports through it)
    except ImportError as e:
        raise SystemExit("ONNX export needs onnx and onnxscript: pip install -e '.[train]'") from e
    torch.onnx.export(Actor(pol.actor).eval(), torch.zeros(1, OBS_DIM), str(out), input_names=["obs"], output_names=["action"],
                      dynamic_axes={"obs": {0: "batch"}, "action": {0: "batch"}}, opset_version=17)
    return out


def export_json(run_dir: str | Path, out: str | Path) -> Path:
    """Plain JSON weights: ``{layers: [{W: [[...]], b: [...]}], activation: 'tanh'}``."""
    d = Path(run_dir)
    z = np.load(d / "policy.npz")
    n = len([k for k in z.files if k.startswith("W")])
    meta = json.loads((d / "model.json").read_text()) if (d / "model.json").exists() else {}
    doc = {"format": "talos-policy", "version": 1, "obs_dim": OBS_DIM, "activation": "tanh", "meta": meta,
           "layers": [{"W": np.round(z[f"W{i}"], 6).tolist(), "b": np.round(z[f"b{i}"], 6).tolist()} for i in range(n)]}
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc))
    return out
