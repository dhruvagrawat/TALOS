"""Proximal Policy Optimisation (Schulman et al., 2017), small enough to read in one sitting.

Typical use is fine-tuning an imitation policy (``--init runs/dagger``): imitation gets the
policy driving; PPO then optimises the environment's reward directly (progress, comfort,
lane keeping, hard penalties for collisions, red lights and leaving the road).

Gaussian policy around the tanh-squashed mean, generalised advantage estimation, clipped
surrogate objective, rewards scaled for the critic, and a KL early stop per update. Runs ``n_envs``
environments in lock-step in one process; on a 4-core laptop CPU expect ~1–3 k environment
steps per second.

Fine-tuning an imitation policy safely (``finetune=True``, the default when starting from a run):

* the critic is warmed up first with the actor frozen, so early advantages are not noise;
* exploration starts small (std 0.15 in normalised action units) because the policy already drives;
* the actor learns 3× slower than the critic;
* an anchor loss keeps the actor close to the imitation policy it started from
  (``anchor``, decaying linearly to 10 % over the run), as in DAPG (Rajeswaran et al., 2018):
  small batches see too few collisions for the critic to price them, and without the anchor
  the reward for progress alone pulls the policy towards driving faster than is safe;
* the starting policy is evaluated, and the best evaluated checkpoint is what you get back,
  so a run can never return something worse than it started with (by its own evaluation).
"""

from __future__ import annotations

import time

import numpy as np

from ..policy import TorchPolicy, require_torch
from ..rollout import evaluate


def score(m: dict) -> float:
    """One number to pick checkpoints by: finish routes, never hit anything, obey signals."""
    return m["success_rate"] - 0.5 * m["collision_rate"] - 0.05 * m["red_violations"] - 0.5 * m["offroad_rate"]


def ppo(
    policy: TorchPolicy,
    env_factory,
    total_steps: int = 200_000,
    n_envs: int = 8,
    horizon: int = 256,
    epochs: int = 6,
    minibatch: int = 1024,
    lr: float | None = 3e-4,
    gamma: float = 0.995,
    lam: float = 0.95,
    clip: float = 0.2,
    ent: float = 0.0,
    target_kl: float = 0.03,
    eval_every: int = 5,
    eval_episodes: int = 20,
    finetune: bool | None = None,
    critic_warmup: int | None = None,
    init_std: float | None = None,
    anchor: float | None = None,
    reward_scale: float = 0.1,
    seed: int = 0,
    log=print,
) -> list[dict]:
    torch = require_torch()
    torch.manual_seed(seed)
    lr = lr or 3e-4
    if policy.critic is None:
        from ..policy import build_mlp

        policy.critic = build_mlp(policy.hidden, out_dim=1)
        policy.critic_trained = False
    if finetune is None:
        finetune = getattr(policy, "pretrained", False)
    updates = max(1, total_steps // (n_envs * horizon))
    if critic_warmup is None:
        critic_warmup = min(5, max(1, updates // 5)) if finetune and not getattr(policy, "critic_trained", False) else 0
    if init_std is None and finetune:
        init_std = 0.15
    if init_std:
        with torch.no_grad():
            policy.log_std.fill_(float(np.log(init_std)))
    if anchor is None:
        anchor = 2.0 if finetune else 0.0
    ref_actor = None
    if anchor > 0:
        import copy

        ref_actor = copy.deepcopy(policy.actor).eval()
        for p_ in ref_actor.parameters():
            p_.requires_grad_(False)
    actor_params = list(policy.actor.parameters()) + [policy.log_std]
    opt = torch.optim.Adam(
        [
            {"params": actor_params, "lr": lr / 3 if finetune else lr},
            {"params": list(policy.critic.parameters()), "lr": lr},
        ],
        eps=1e-5,
    )
    best = None
    if eval_every:
        m = evaluate(env_factory, policy, episodes=eval_episodes)
        m.update(update=0, steps=0, mean_return=None)
        best = (score(m), {k: v.detach().clone() for k, v in policy.state_dict_all().items()}, m)
        log(
            f"  start: success {m['success_rate']:.0%}  collisions {m['collision_rate']:.2f}/ep  red {m['red_violations']}  offroad {m['offroad_rate']:.0%}"
            + (f"  (critic warm-up: {critic_warmup} updates)" if critic_warmup else "")
        )
    envs = [env_factory() for _ in range(n_envs)]
    obs = np.stack([e.reset(seed=seed * 1000 + i)[0] for i, e in enumerate(envs)])
    ep_seed = seed * 1000 + n_envs
    history: list[dict] = []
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
                R[t, i] = r * reward_scale  # terminal rewards are ~100: scaled so the critic's targets stay O(10)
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
        n = len(b_o)
        kl_stop = False
        for _ in range(epochs):
            perm = torch.randperm(n)
            for i in range(0, n, minibatch):
                idx = perm[i : i + minibatch]
                d = dist(b_o[idx])
                lp = d.log_prob(b_a[idx]).sum(-1)
                ratio = (lp - b_lp[idx]).exp()
                pg = -torch.min(ratio * b_adv[idx], ratio.clamp(1 - clip, 1 + clip) * b_adv[idx]).mean()
                v = policy.critic(b_o[idx]).squeeze(-1)
                if u < critic_warmup:
                    # warm-up: fit the value function only; the actor (and its KL) stay put
                    vl = 0.5 * ((v - b_ret[idx]) ** 2).mean()
                    opt.zero_grad()
                    vl.backward()
                    torch.nn.utils.clip_grad_norm_(policy.critic.parameters(), 0.5)
                    opt.step()
                    continue
                # no value clipping: a fixed clip range means nothing at this return scale and froze the critic
                vl = 0.5 * ((v - b_ret[idx]) ** 2).mean()
                loss = pg + 0.5 * vl - ent * d.entropy().sum(-1).mean()
                if ref_actor is not None:
                    w = anchor * (1.0 - 0.9 * u / max(1, updates - 1))
                    with torch.no_grad():
                        ref = torch.tanh(ref_actor(b_o[idx]))
                    loss = loss + w * ((d.mean - ref) ** 2).sum(-1).mean()
                opt.zero_grad()
                loss.backward()
                # clip actor and critic separately, so a large value gradient cannot shrink the policy step
                torch.nn.utils.clip_grad_norm_(actor_params, 0.5)
                torch.nn.utils.clip_grad_norm_(policy.critic.parameters(), 0.5)
                opt.step()
                with torch.no_grad():
                    approx_kl = float(((ratio - 1) - (lp - b_lp[idx])).mean())
                if approx_kl > target_kl:
                    kl_stop = True
                    break
            if kl_stop:
                break
        steps = (u + 1) * n_envs * horizon
        mean_ret = float(np.mean(returns_window[-50:])) if returns_window else None
        ret_txt = f"{mean_ret:7.2f}" if mean_ret is not None else "      —"
        phase = "  (critic warm-up)" if u < critic_warmup else ""
        log(
            f"  update {u + 1}/{updates}  steps {steps:,}  return {ret_txt}  std {policy.log_std.exp().detach().numpy().round(3)}  "
            f"{steps / (time.time() - t0):,.0f} steps/s{phase}"
        )
        if eval_every and ((u + 1) % eval_every == 0 or u == updates - 1) and u >= critic_warmup:
            m = evaluate(env_factory, policy, episodes=eval_episodes)
            m.update(update=u + 1, steps=steps, mean_return=mean_ret)
            history.append(m)
            log(
                f"  eval: success {m['success_rate']:.0%}  collisions {m['collision_rate']:.2f}/ep  red {m['red_violations']}  offroad {m['offroad_rate']:.0%}"
            )
            if best is None or score(m) > best[0]:
                best = (score(m), {k: v.detach().clone() for k, v in policy.state_dict_all().items()}, m)
    if best is not None:
        policy.load_state_dict_all(best[1])
        b = best[2]
        log(
            f"  keeping the best checkpoint: update {b['update']} (success {b['success_rate']:.0%}, collisions {b['collision_rate']:.2f}/ep)"
        )
        history.append({**b, "selected": True})
    return history
