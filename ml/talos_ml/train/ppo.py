"""Proximal Policy Optimisation (Schulman et al., 2017), small enough to read in one sitting.

Typical use is fine-tuning an imitation policy (``--init runs/dagger``): imitation gets the
policy driving; PPO then optimises the environment's reward directly (progress, comfort,
lane keeping, hard penalties for collisions, red lights and leaving the road).

Gaussian policy around the tanh-squashed mean, generalised advantage estimation, clipped
surrogate objective, value clipping, and a KL early stop per update. Runs ``n_envs``
environments in lock-step in one process; on a laptop expect ~3–6 k environment steps per second.
"""

from __future__ import annotations

import time

import numpy as np

from ..policy import TorchPolicy, require_torch
from ..rollout import evaluate


def ppo(policy: TorchPolicy, env_factory, total_steps: int = 200_000, n_envs: int = 8, horizon: int = 256,
        epochs: int = 6, minibatch: int = 1024, lr: float = 3e-4, gamma: float = 0.99, lam: float = 0.95,
        clip: float = 0.2, ent: float = 0.0, target_kl: float = 0.03, eval_every: int = 5, seed: int = 0, log=print) -> list[dict]:
    torch = require_torch()
    torch.manual_seed(seed)
    if policy.critic is None:
        from ..policy import build_mlp

        policy.critic = build_mlp(policy.hidden, out_dim=1)
    opt = torch.optim.Adam(policy.parameters(), lr=lr, eps=1e-5)
    envs = [env_factory() for _ in range(n_envs)]
    obs = np.stack([e.reset(seed=seed * 1000 + i)[0] for i, e in enumerate(envs)])
    ep_seed = seed * 1000 + n_envs
    history: list[dict] = []
    updates = max(1, total_steps // (n_envs * horizon))
    t0 = time.time()
    returns_window: list[float] = []
    ep_ret = np.zeros(n_envs)

    def dist(o):
        mu = policy.mean(o)
        std = policy.log_std.exp().expand_as(mu)
        return torch.distributions.Normal(mu, std)

    for u in range(updates):
        O = np.zeros((horizon, n_envs, obs.shape[1]), np.float32)
        A = np.zeros((horizon, n_envs, 2), np.float32)
        LP = np.zeros((horizon, n_envs), np.float32)
        R = np.zeros((horizon, n_envs), np.float32)
        D = np.zeros((horizon, n_envs), np.float32)
        V = np.zeros((horizon + 1, n_envs), np.float32)
        for t in range(horizon):
            with torch.no_grad():
                ot = torch.as_tensor(obs)
                d = dist(ot)
                a = d.sample()
                LP[t] = d.log_prob(a).sum(-1).numpy()
                V[t] = policy.critic(ot).squeeze(-1).numpy()
            O[t], A[t] = obs, a.numpy()
            for i, e in enumerate(envs):
                o2, r, term, trunc, _ = e.step(A[t, i])
                R[t, i] = r
                ep_ret[i] += r
                if term or trunc:
                    # truncation (time limit) bootstraps from the value; termination does not
                    if trunc and not term:
                        with torch.no_grad():
                            R[t, i] += gamma * float(policy.critic(torch.as_tensor(o2)).squeeze())
                    D[t, i] = 1.0
                    returns_window.append(ep_ret[i])
                    ep_ret[i] = 0.0
                    o2, _ = e.reset(seed=ep_seed)
                    ep_seed += 1
                obs[i] = o2
        with torch.no_grad():
            V[horizon] = policy.critic(torch.as_tensor(obs)).squeeze(-1).numpy()
        adv = np.zeros_like(R)
        last = np.zeros(n_envs, np.float32)
        for t in reversed(range(horizon)):
            nonterm = 1.0 - D[t]
            delta = R[t] + gamma * V[t + 1] * nonterm - V[t]
            last = delta + gamma * lam * nonterm * last
            adv[t] = last
        ret = adv + V[:-1]
        b_o = torch.as_tensor(O.reshape(-1, O.shape[-1]))
        b_a = torch.as_tensor(A.reshape(-1, 2))
        b_lp = torch.as_tensor(LP.reshape(-1))
        b_adv = torch.as_tensor(adv.reshape(-1))
        b_adv = (b_adv - b_adv.mean()) / (b_adv.std() + 1e-8)
        b_ret = torch.as_tensor(ret.reshape(-1))
        b_v = torch.as_tensor(V[:-1].reshape(-1))
        n = len(b_o)
        kl_stop = False
        for _ in range(epochs):
            perm = torch.randperm(n)
            for i in range(0, n, minibatch):
                idx = perm[i:i + minibatch]
                d = dist(b_o[idx])
                lp = d.log_prob(b_a[idx]).sum(-1)
                ratio = (lp - b_lp[idx]).exp()
                pg = -torch.min(ratio * b_adv[idx], ratio.clamp(1 - clip, 1 + clip) * b_adv[idx]).mean()
                v = policy.critic(b_o[idx]).squeeze(-1)
                v_clip = b_v[idx] + (v - b_v[idx]).clamp(-clip, clip)
                vl = 0.5 * torch.max((v - b_ret[idx]) ** 2, (v_clip - b_ret[idx]) ** 2).mean()
                loss = pg + 0.5 * vl - ent * d.entropy().sum(-1).mean()
                opt.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(policy.parameters(), 0.5)
                opt.step()
                with torch.no_grad():
                    approx_kl = float(((ratio - 1) - (lp - b_lp[idx])).mean())
                if approx_kl > target_kl:
                    kl_stop = True
                    break
            if kl_stop:
                break
        steps = (u + 1) * n_envs * horizon
        mean_ret = float(np.mean(returns_window[-50:])) if returns_window else float("nan")
        log(f"  update {u + 1}/{updates}  steps {steps:,}  return {mean_ret:7.2f}  std {policy.log_std.exp().detach().numpy().round(3)}  "
            f"{steps / (time.time() - t0):,.0f} steps/s")
        if eval_every and ((u + 1) % eval_every == 0 or u == updates - 1):
            m = evaluate(env_factory, policy, episodes=20)
            m.update(update=u + 1, steps=steps, mean_return=mean_ret)
            history.append(m)
            log(f"  eval: success {m['success_rate']:.0%}  collisions {m['collision_rate']:.2f}/ep  red {m['red_violations']}  offroad {m['offroad_rate']:.0%}")
    return history
