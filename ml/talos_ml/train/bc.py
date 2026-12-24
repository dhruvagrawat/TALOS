"""Behaviour cloning: supervised regression from observations to the expert's actions."""

from __future__ import annotations

import time

import numpy as np

from ..policy import TorchPolicy, require_torch
from ..rollout import Dataset


def fit(
    policy: TorchPolicy,
    data: Dataset,
    epochs: int = 30,
    batch: int = 512,
    lr: float = 1e-3,
    val_frac: float = 0.1,
    seed: int = 0,
    log=print,
) -> dict:
    """Mean-squared error on the tanh-squashed action, with a held-out validation split.

    Steering is weighted ×2: small steering errors compound into lane departures,
    small acceleration errors mostly do not.
    """
    torch = require_torch()
    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)
    idx = rng.permutation(len(data))
    n_val = max(1, int(len(idx) * val_frac))
    val, tr = idx[:n_val], idx[n_val:]
    X = torch.as_tensor(data.obs, dtype=torch.float32)
    Y = torch.as_tensor(data.act, dtype=torch.float32)
    w = torch.tensor([2.0, 1.0])
    opt = torch.optim.Adam(policy.parameters(), lr=lr)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs)
    best = (float("inf"), None)
    t0 = time.time()
    for ep in range(epochs):
        perm = torch.as_tensor(rng.permutation(tr))
        tot = 0.0
        for i in range(0, len(perm), batch):
            b = perm[i : i + batch]
            loss = (((policy.mean(X[b]) - Y[b]) ** 2) * w).mean()
            opt.zero_grad()
            loss.backward()
            opt.step()
            tot += loss.item() * len(b)
        sched.step()
        with torch.no_grad():
            vl = float((((policy.mean(X[val]) - Y[val]) ** 2) * w).mean())
        if vl < best[0]:
            best = (vl, {k: v.clone() for k, v in policy.actor.state_dict().items()})
        if ep % max(1, epochs // 10) == 0 or ep == epochs - 1:
            log(f"  epoch {ep + 1:3d}/{epochs}  train {tot / len(tr):.5f}  val {vl:.5f}  ({time.time() - t0:.0f} s)")
    policy.actor.load_state_dict(best[1])
    return {"val_loss": round(best[0], 6), "samples": len(data), "epochs": epochs}
