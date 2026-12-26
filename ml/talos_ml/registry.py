"""Model registry and promotion gates.

A candidate replaces the current model only if, on the same fixed evaluation seeds, it is
at least as safe on every safety metric and not meaningfully worse on the rest:

  collisions per episode   ≤ current            (hard)
  red-light violations     ≤ current            (hard)
  off-road rate            ≤ current            (hard)
  success rate             ≥ current − 0.02
  RMS jerk                 ≤ current × 1.10     (comfort)

The registry is a small JSON file (``ml/models/registry.json``) so it diffs nicely in git.
Weights are not committed; publish them as release assets.
"""

from __future__ import annotations

import json
import time
from pathlib import Path

from . import REPO_ROOT

REGISTRY = REPO_ROOT / "ml" / "models" / "registry.json"


def load(path: Path = REGISTRY) -> dict:
    return json.loads(path.read_text()) if path.exists() else {"current": None, "models": []}


def gate(candidate: dict, current: dict | None) -> tuple[bool, list[str]]:
    if current is None:
        return True, ["no current model: the first candidate is accepted"]
    reasons, ok = [], True

    def check(cond: bool, msg: str):
        nonlocal ok
        ok &= cond
        reasons.append(("pass  " if cond else "FAIL  ") + msg)

    c, m = candidate, current
    check(
        c["collision_rate"] <= m["collision_rate"], f"collisions/episode {c['collision_rate']} ≤ {m['collision_rate']}"
    )
    check(
        c["red_violations"] <= m["red_violations"],
        f"red-light violations {c['red_violations']} ≤ {m['red_violations']}",
    )
    check(c["offroad_rate"] <= m["offroad_rate"], f"off-road rate {c['offroad_rate']} ≤ {m['offroad_rate']}")
    check(
        c["success_rate"] >= m["success_rate"] - 0.02, f"success rate {c['success_rate']} ≥ {m['success_rate']} − 0.02"
    )
    check(c["rms_jerk"] <= m["rms_jerk"] * 1.10, f"RMS jerk {c['rms_jerk']} ≤ {m['rms_jerk']} × 1.10")
    return ok, reasons


def register(run_dir: str | Path, metrics: dict, promote: bool, path: Path = REGISTRY) -> dict:
    reg = load(path)
    entry = {
        "run": str(run_dir),
        "metrics": metrics,
        "registered_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "promoted": promote,
    }
    reg["models"].append(entry)
    if promote:
        reg["current"] = entry
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(reg, indent=2))
    return reg
