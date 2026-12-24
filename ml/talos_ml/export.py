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
    torch.onnx.export(
        Actor(pol.actor).eval(),
        torch.zeros(1, OBS_DIM),
        str(out),
        input_names=["obs"],
        output_names=["action"],
        dynamic_axes={"obs": {0: "batch"}, "action": {0: "batch"}},
        opset_version=17,
    )
    _verify(out, lambda x: np.tanh(pol.actor(torch.as_tensor(x)).detach().numpy()), "onnx")
    return out


def _probe(n: int = 256) -> np.ndarray:
    """Observation-shaped inputs that cover the range a policy sees (normalised features)."""
    rng = np.random.default_rng(0)
    return rng.uniform(-2.0, 2.0, size=(n, OBS_DIM)).astype(np.float32)


def _verify(path: Path, reference, kind: str, tol: float = 1e-4) -> float:
    """Run the exported file and compare it with the policy it came from; refuse a bad export."""
    x = _probe()
    want = reference(x)
    if kind == "onnx":
        try:
            import onnxruntime as ort
        except ImportError:
            print("  (onnxruntime not installed: the ONNX file was not checked)")
            return float("nan")
        got = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"]).run(None, {"obs": x})[0]
    else:
        doc = json.loads(Path(path).read_text())
        h = x.astype(np.float64)
        for layer in doc["layers"]:
            h = np.tanh(h @ np.asarray(layer["W"]) + np.asarray(layer["b"]))  # W is (in, out), as in policy.npz
        got = h
    diff = float(np.max(np.abs(np.asarray(got) - want)))
    if not diff <= tol:
        raise SystemExit(f"{kind} export does not match the trained policy (max difference {diff:.2e}); not using it")
    print(f"  checked: {kind} output matches the trained policy (max difference {diff:.1e} over {len(x)} inputs)")
    return diff


def export_json(run_dir: str | Path, out: str | Path) -> Path:
    """Plain JSON weights: ``{layers: [{W: [[...]], b: [...]}], activation: 'tanh'}``."""
    d = Path(run_dir)
    z = np.load(d / "policy.npz")
    n = len([k for k in z.files if k.startswith("W")])
    meta = json.loads((d / "model.json").read_text()) if (d / "model.json").exists() else {}
    doc = {
        "format": "talos-policy",
        "version": 1,
        "obs_dim": OBS_DIM,
        "activation": "tanh",
        "meta": meta,
        "layers": [{"W": np.round(z[f"W{i}"], 6).tolist(), "b": np.round(z[f"b{i}"], 6).tolist()} for i in range(n)],
    }
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc))
    from .policy import NumpyPolicy

    ref = NumpyPolicy(d)
    _verify(out, lambda x: np.stack([ref(o) for o in x]), "json")
    return out
