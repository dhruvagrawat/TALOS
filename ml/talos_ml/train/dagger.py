"""DAgger (Ross et al., 2011): let the student drive, have the expert label what it sees.

Behaviour cloning only ever sees states the expert visits; once the student drifts, it is
somewhere it never trained on. DAgger fixes that by aggregating expert labels for the
student's own states, iteration after iteration, with the expert's share of the driving
(β) decaying to zero.
"""

from __future__ import annotations

from ..policy import TorchPolicy
from ..rollout import Dataset, evaluate, run_episode
from ..sim.expert import Expert
from .bc import fit


def dagger(
    policy: TorchPolicy,
    data: Dataset,
    env_factory,
    iters: int = 5,
    episodes: int = 40,
    epochs: int = 15,
    beta0: float = 0.5,
    eval_episodes: int = 20,
    seed0: int = 50_000,
    log=print,
) -> tuple[Dataset, list[dict]]:
    expert = Expert()
    env = env_factory()
    history = []
    for it in range(iters):
        beta = beta0 * (0.5**it)
        new = []
        for e in range(episodes):
            _, ds = run_episode(env, policy, seed0 + it * 1000 + e, label=expert, beta=beta, record=True)
            new.append(ds)
        for ds in new:
            data = data + ds
        log(f"iteration {it + 1}/{iters}: β={beta:.2f}, dataset {len(data):,} samples")
        fit(policy, data, epochs=epochs, log=lambda *_: None)
        m = evaluate(env_factory, policy, episodes=eval_episodes)
        m["iteration"] = it + 1
        history.append(m)
        log(
            f"  success {m['success_rate']:.0%}  collisions {m['collision_rate']:.2f}/ep  red {m['red_violations']}  offroad {m['offroad_rate']:.0%}  jerk {m['rms_jerk']}"
        )
    return data, history
