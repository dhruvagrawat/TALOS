"""Lane-centre path along a route, resampled every metre.

Mirrors what ``apps/web/sim/osm/graph.js`` builds for the planner:
the route polyline is offset into the correct lane for the driving side,
corners are smoothed, and signal stop lines and speed limits are attached.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .graph import FLAG_CROSSING, FLAG_SIGNAL, RoadGraph


@dataclass
class Path:
    x: np.ndarray
    y: np.ndarray
    s: np.ndarray
    heading: np.ndarray  # rad, atan2(dy, dx) in the map frame (x east, y south)
    curvature: np.ndarray  # 1/m, signed, positive = turning towards +heading
    speed_limit: np.ndarray  # m/s
    signals: list[tuple[float, int]]  # (stop-line s, node id)
    crossings: list[float]
    half_width: np.ndarray  # drivable half width around the lane centre (m)

    @property
    def length(self) -> float:
        return float(self.s[-1])

    def index_at(self, s: float) -> int:
        return int(min(len(self.s) - 1, np.searchsorted(self.s, s)))

    def point_at(self, s: float) -> tuple[float, float]:
        i = self.index_at(s)
        return float(self.x[i]), float(self.y[i])

    def project(self, x: float, y: float, hint: int | None = None, window: int = 40) -> tuple[float, float, int]:
        """Arc length, signed lateral offset (positive = left of the path) and index of the closest point."""
        if hint is None:
            lo, hi = 0, len(self.s)
        else:
            lo, hi = max(0, hint - window), min(len(self.s), hint + window * 2)
        dx = self.x[lo:hi] - x
        dy = self.y[lo:hi] - y
        i = lo + int(np.argmin(dx * dx + dy * dy))
        h = self.heading[i]
        ux, uy = np.cos(h), np.sin(h)
        ex, ey = x - self.x[i], y - self.y[i]
        along = ex * ux + ey * uy
        # left normal of (ux, uy) in a y-south frame is (uy, -ux)
        lateral = ex * uy - ey * ux
        return float(self.s[i] + along), float(lateral), i

    def curvature_ahead(self, s: float, d: float) -> float:
        return float(self.curvature[self.index_at(s + d)])

    def limit_at(self, s: float) -> float:
        return float(self.speed_limit[self.index_at(s)])


def _offset(pts: np.ndarray, off: np.ndarray) -> np.ndarray:
    d = np.gradient(pts, axis=0)
    n = np.hypot(d[:, 0], d[:, 1])[:, None]
    u = d / np.maximum(n, 1e-9)
    left = np.stack([u[:, 1], -u[:, 0]], axis=1)
    return pts + left * off[:, None]


def build_path(g: RoadGraph, edges: list[tuple[int, bool]], step: float = 1.0, smooth_m: float = 7.0) -> Path:
    """Turn a route (list of (edge, reversed)) into a resampled, lane-offset, smoothed path."""
    pts, lim, hw, off = [], [], [], []
    nodes_at: list[tuple[int, int]] = []  # (point index, node id) at each junction along the route
    side = 1.0 if g.driving_side == "left" else -1.0
    for k, rev in edges:
        p = g.points(k, rev)[:, :2]
        if pts:
            p = p[1:]
        start = len(pts)
        pts.extend(p.tolist())
        two_way = not g.is_one_way(k)
        lanes = g.lanes_back[k] if rev else g.lanes_fwd[k]
        lanes = max(1, int(lanes))
        w = float(g.width[k])
        # keep to the outermost-but-one lane on two-way roads (slow traffic keeps left in India);
        # one-way roads: the lane next to the kerb on the driving side
        if two_way:
            o = side * g.lane_width * (0.5 + max(0, lanes - 2))
        else:
            o = side * max(0.0, w / 2 - g.lane_width * 0.5) if lanes > 1 else 0.0
        o = float(np.clip(o, -max(0.0, w / 2 - 1.2), max(0.0, w / 2 - 1.2)))
        n = len(pts) - start
        lim.extend([float(g.speed[k])] * n)
        off.extend([o] * n)
        hw.extend([max(1.8, w / 2 - abs(o) + (g.lane_width * 0.5 if two_way else 0.0))] * n)
        nodes_at.append((len(pts) - 1, int(g.b[k] if not rev else g.a[k])))
    P = np.asarray(pts, dtype=np.float64)
    seg = np.hypot(*np.diff(P, axis=0).T)
    keep = np.concatenate([[True], seg > 1e-3])
    P, lim_a, off_a, hw_a = P[keep], np.asarray(lim)[keep], np.asarray(off)[keep], np.asarray(hw)[keep]
    idx_map = np.cumsum(keep) - 1
    s_raw = np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(P, axis=0).T))])
    L = s_raw[-1]
    s = np.arange(0.0, L + 1e-9, step)
    x = np.interp(s, s_raw, P[:, 0])
    y = np.interp(s, s_raw, P[:, 1])
    limit = lim_a[np.clip(np.searchsorted(s_raw, s, side="right") - 1, 0, len(lim_a) - 1)]
    offs = np.interp(s, s_raw, off_a)
    hws = np.interp(s, s_raw, hw_a)
    # corner smoothing: moving average of the centre line, then the lane offset
    k = max(1, int(smooth_m / step))
    if len(s) > 2 * k + 1:
        ker = np.ones(2 * k + 1) / (2 * k + 1)
        xs = np.convolve(np.pad(x, k, mode="edge"), ker, mode="valid")
        ys = np.convolve(np.pad(y, k, mode="edge"), ker, mode="valid")
        offs = np.convolve(np.pad(offs, k, mode="edge"), ker, mode="valid")
    else:
        xs, ys = x, y
    XY = _offset(np.stack([xs, ys], axis=1), offs)
    x, y = XY[:, 0], XY[:, 1]
    s = np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(XY, axis=0).T))])
    heading = np.unwrap(np.arctan2(np.gradient(y), np.gradient(x)))
    dh = np.gradient(heading) / np.maximum(np.gradient(s), 1e-6)
    curv = np.convolve(np.pad(dh, 3, mode="edge"), np.ones(7) / 7, mode="valid")
    signals: list[tuple[float, int]] = []
    crossings: list[float] = []
    for pi, node in nodes_at[:-1]:
        s_node = float(s_raw[idx_map[pi]]) if pi < len(idx_map) else L
        if g.nflags[node] & FLAG_SIGNAL:
            signals.append((max(0.0, s_node - 4.0), node))  # stop line ~4 m before the junction centre
        elif g.nflags[node] & FLAG_CROSSING:
            crossings.append(s_node)
    return Path(
        x=x,
        y=y,
        s=s,
        heading=heading,
        curvature=curv,
        speed_limit=limit,
        signals=signals,
        crossings=crossings,
        half_width=hws,
    )
