"""Collect expert demonstrations (with DART noise injection) into an ``.npz`` dataset."""

from __future__ import annotations

from pathlib import Path

import numpy as np

from ..rollout import Dataset, run_episode
from ..sim.env import DrivingEnv
from ..sim.expert import Expert


def collect(env: DrivingEnv, episodes: int, out: str | Path, noise: float = 0.15, seed0: int = 0, log=print) -> Dataset:
    expert = Expert()
    parts, outcomes = [], {}
    for i in range(episodes):
        ep, ds = run_episode(env, expert, seed0 + i, label=expert, noise=noise, record=True)
        parts.append(ds)
        outcomes[ep["outcome"]] = outcomes.get(ep["outcome"], 0) + 1
        if (i + 1) % max(1, episodes // 10) == 0:
            log(f"  {i + 1}/{episodes} episodes, {sum(len(p) for p in parts):,} samples, outcomes {outcomes}")
    data = Dataset(np.concatenate([p.obs for p in parts]), np.concatenate([p.act for p in parts]))
    out = Path(out)
    target = out if out.suffix == ".npz" else out / "data.npz"
    target.parent.mkdir(parents=True, exist_ok=True)
    data.save(target)
    return data
