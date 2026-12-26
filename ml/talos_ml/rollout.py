"""Running policies in the environment: episodes, datasets, metrics."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

import numpy as np

from .sim.env import DrivingEnv
from .sim.expert import Expert


def act(policy, env: DrivingEnv, obs: np.ndarray) -> np.ndarray:
    """The expert reads the environment directly (privileged); learned policies see only ``obs``."""
    return policy(env) if isinstance(policy, Expert) else np.asarray(policy(obs), dtype=np.float32)


@dataclass
class Dataset:
    obs: np.ndarray
    act: np.ndarray

    def __len__(self) -> int:
        return len(self.obs)

    def save(self, path) -> None:
        np.savez_compressed(path, obs=self.obs, act=self.act)

    @classmethod
    def load(cls, path) -> Dataset:
        z = np.load(path)
        return cls(z["obs"], z["act"])

    def __add__(self, other: Dataset) -> Dataset:
        return Dataset(np.concatenate([self.obs, other.obs]), np.concatenate([self.act, other.act]))


def run_episode(
    env: DrivingEnv,
    policy,
    seed: int,
    label: Expert | None = None,
    beta: float = 0.0,
    noise: float = 0.0,
    rng: np.random.Generator | None = None,
    record: bool = False,
):
    """One episode. With ``label`` every visited state is labelled by the expert (DAgger);
    ``beta`` is the probability the expert, not the policy, drives each step; ``noise`` adds
    Gaussian noise to the executed action only (DART), so the data covers recoveries."""
    rng = rng or np.random.default_rng(seed)
    obs, _ = env.reset(seed=seed)
    O, A = [], []
    while True:
        target = label(env) if label is not None else None
        if label is not None and rng.random() < beta:
            a = target
        else:
            a = act(policy, env, obs)
            if target is None and isinstance(policy, Expert):
                target = a
        if record:
            O.append(obs)
            A.append(target if target is not None else a)
        if noise > 0:
            a = np.clip(a + rng.normal(0, noise, size=a.shape), -1, 1)
        obs, _, term, trunc, info = env.step(a)
        if term or trunc:
            return info["episode"], (Dataset(np.asarray(O, np.float32), np.asarray(A, np.float32)) if record else None)


def evaluate(env_factory: Callable[[], DrivingEnv], policy, episodes: int = 50, seed0: int = 10_000) -> dict:
    """Closed-loop metrics over fixed seeds (the same routes for every candidate)."""
    env = env_factory()
    eps = [run_episode(env, policy, seed0 + i)[0] for i in range(episodes)]
    n = len(eps)
    km = sum(e["distance_m"] for e in eps) / 1000.0
    out = {
        "episodes": n,
        "success_rate": round(sum(e["outcome"] == "success" for e in eps) / n, 3),
        "collision_rate": round(sum(e["collisions"] for e in eps) / n, 3),
        "collisions_per_100km": round(100 * sum(e["collisions"] for e in eps) / max(km, 1e-6), 2),
        "red_violations": sum(e["red_violations"] for e in eps),
        "offroad_rate": round(sum(e["offroad"] for e in eps) / n, 3),
        "timeout_rate": round(sum(e["outcome"] == "timeout" for e in eps) / n, 3),
        "mean_speed_kmh": round(float(np.mean([e["mean_speed_kmh"] for e in eps])), 1),
        "rms_jerk": round(float(np.mean([e["rms_jerk"] for e in eps])), 3),
        "rms_lateral_m": round(float(np.mean([e["rms_lateral_m"] for e in eps])), 3),
        "km": round(km, 2),
    }
    return out
