"""Gymnasium wrapper: ``gymnasium.make("TalosDrive-v0", world="synthetic")``.

Use it to plug the environment into other RL libraries (Stable-Baselines3, CleanRL, RLlib).
Needs ``pip install talos-ml[gym]``.
"""

from __future__ import annotations

from typing import ClassVar

import gymnasium as gym
import numpy as np
from gymnasium import spaces

from .env import ACT_DIM, OBS_DIM, DrivingEnv, EnvConfig


class TalosDriveEnv(gym.Env):
    metadata: ClassVar[dict] = {"render_modes": []}

    def __init__(self, world: str | None = None, **config):
        self.inner = DrivingEnv(world, EnvConfig(**config))
        self.observation_space = spaces.Box(-np.inf, np.inf, shape=(OBS_DIM,), dtype=np.float32)
        self.action_space = spaces.Box(-1.0, 1.0, shape=(ACT_DIM,), dtype=np.float32)

    def reset(self, *, seed: int | None = None, options: dict | None = None):
        super().reset(seed=seed)
        if seed is None:
            seed = int(self.np_random.integers(0, 2**31 - 1))
        return self.inner.reset(seed=seed, options=options)

    def step(self, action):
        return self.inner.step(action)


gym.register(id="TalosDrive-v0", entry_point=TalosDriveEnv)
