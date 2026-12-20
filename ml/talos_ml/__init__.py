"""TALOS machine learning.

Everything here runs on a laptop CPU. A GPU only makes training faster.

Subpackages
-----------
world   the routing graph of a real city (compiled from OpenStreetMap) or a synthetic grid
sim     a fast, headless driving environment and the expert (a port of the TALOS planner)
train   data collection, behaviour cloning, DAgger and PPO
data    drive logs (TALOS Drive Log v1), image quality, auto-labelling, privacy blur, calibration
rag     a local retrieval assistant over the docs and drive logs, answered by an open model
"""

from pathlib import Path

__version__ = "0.1.0"

#: repository root (ml/ is one level below it)
REPO_ROOT = Path(__file__).resolve().parents[2]
