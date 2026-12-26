"""Driving policies: a small MLP from observation features to [steer, accel] in [-1, 1].

Training uses PyTorch (``pip install talos-ml[train]``). Every trained policy is also
saved as plain NumPy weights (``.npz``), so evaluation, the simulator bridge and the
browser export work without PyTorch installed.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from .sim.env import ACT_DIM, OBS_DIM

DEFAULT_HIDDEN = (128, 128)


def require_torch():
    try:
        import torch
    except ImportError as e:  # pragma: no cover - depends on the environment
        raise SystemExit(
            "PyTorch is needed for training. CPU wheels are enough:\n"
            "  pip install torch --index-url https://download.pytorch.org/whl/cpu\n"
            "  pip install -e 'ml[train]'"
        ) from e
    import torch

    return torch


def build_mlp(hidden=DEFAULT_HIDDEN, out_dim: int = ACT_DIM, in_dim: int = OBS_DIM):
    torch = require_torch()
    nn = torch.nn
    layers, d = [], in_dim
    for h in hidden:
        layers += [nn.Linear(d, h), nn.Tanh()]
        d = h
    layers += [nn.Linear(d, out_dim)]
    return nn.Sequential(*layers)


class TorchPolicy:
    """Deterministic actor (mean of the action distribution) with an optional value head for PPO."""

    def __init__(self, hidden=DEFAULT_HIDDEN, with_value: bool = False):
        torch = require_torch()
        self.hidden = tuple(hidden)
        self.actor = build_mlp(hidden)
        self.log_std = torch.nn.Parameter(torch.full((ACT_DIM,), -1.0))
        self.critic = build_mlp(hidden, out_dim=1) if with_value else None
        self.pretrained = False  # loaded from a run (so PPO should fine-tune gently)
        self.critic_trained = False

    def state_dict_all(self) -> dict:
        """Flat snapshot of every tensor (actor, log_std, critic), for checkpoint selection."""
        out = {f"actor.{k}": v for k, v in self.actor.state_dict().items()}
        out["log_std"] = self.log_std.detach()
        if self.critic is not None:
            out.update({f"critic.{k}": v for k, v in self.critic.state_dict().items()})
        return out

    def load_state_dict_all(self, sd: dict) -> None:
        torch = require_torch()
        self.actor.load_state_dict({k[6:]: v for k, v in sd.items() if k.startswith("actor.")})
        with torch.no_grad():
            self.log_std.copy_(sd["log_std"])
        if self.critic is not None:
            self.critic.load_state_dict({k[7:]: v for k, v in sd.items() if k.startswith("critic.")})

    def parameters(self):
        ps = list(self.actor.parameters()) + [self.log_std]
        if self.critic is not None:
            ps += list(self.critic.parameters())
        return ps

    def mean(self, obs):
        torch = require_torch()
        return torch.tanh(self.actor(obs))

    def __call__(self, obs: np.ndarray) -> np.ndarray:
        torch = require_torch()
        with torch.no_grad():
            return self.mean(torch.as_tensor(obs, dtype=torch.float32)).numpy()

    # ------------------------------------------------------------------ persistence
    def save(self, path: str | Path, meta: dict | None = None) -> Path:
        """Writes ``policy.pt`` (PyTorch) and ``policy.npz`` (NumPy) plus ``model.json``."""
        torch = require_torch()
        d = Path(path)
        d.mkdir(parents=True, exist_ok=True)
        state = {"actor": self.actor.state_dict(), "log_std": self.log_std.detach(), "hidden": self.hidden}
        if self.critic is not None:
            state["critic"] = self.critic.state_dict()
        torch.save(state, d / "policy.pt")
        weights = {}
        lin = [m for m in self.actor if isinstance(m, torch.nn.Linear)]
        for i, m in enumerate(lin):
            weights[f"W{i}"] = m.weight.detach().numpy().T.astype(np.float32)
            weights[f"b{i}"] = m.bias.detach().numpy().astype(np.float32)
        np.savez(d / "policy.npz", **weights)
        info = {
            "obs_dim": OBS_DIM,
            "act_dim": ACT_DIM,
            "hidden": list(self.hidden),
            "activation": "tanh",
            "output": "tanh",
            **(meta or {}),
        }
        (d / "model.json").write_text(json.dumps(info, indent=2))
        return d

    @classmethod
    def load(cls, path: str | Path, with_value: bool = False) -> TorchPolicy:
        torch = require_torch()
        d = Path(path)
        state = torch.load(d / "policy.pt" if d.is_dir() else d, map_location="cpu", weights_only=False)
        p = cls(hidden=state["hidden"], with_value=with_value)
        p.actor.load_state_dict(state["actor"])
        with torch.no_grad():
            p.log_std.copy_(state["log_std"])
        if with_value and "critic" in state:
            p.critic.load_state_dict(state["critic"])
            p.critic_trained = True
        p.pretrained = True
        return p


class NumpyPolicy:
    """Inference from ``policy.npz`` with nothing but NumPy (~20 µs per call on a laptop)."""

    def __init__(self, path: str | Path):
        d = Path(path)
        z = np.load(d / "policy.npz" if d.is_dir() else d)
        n = len([k for k in z.files if k.startswith("W")])
        self.layers = [(z[f"W{i}"], z[f"b{i}"]) for i in range(n)]

    def __call__(self, obs: np.ndarray) -> np.ndarray:
        h = np.asarray(obs, dtype=np.float32)
        for i, (W, b) in enumerate(self.layers):
            h = h @ W + b
            h = np.tanh(h)  # hidden layers and the output squashing are both tanh
        return h


def load_policy(spec: str):
    """``"expert"`` → the planner port; a run directory or ``.npz`` → NumPy inference."""
    if spec == "expert":
        from .sim.expert import Expert

        return Expert()
    p = Path(spec)
    if (p / "policy.npz").exists() or p.suffix == ".npz":
        return NumpyPolicy(p)
    raise FileNotFoundError(f"no policy at {spec} (expected a run directory with policy.npz, or 'expert')")
