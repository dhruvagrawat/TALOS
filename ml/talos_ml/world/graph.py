"""Road graph of a real city, compiled from OpenStreetMap by ``tools/osm/compile.mjs``.

The same file the browser simulator streams (``apps/web/sim/worlds/<region>/graph.json.gz``)
is decoded here into NumPy arrays. Coordinates are local metres around the region's
origin: x east, y south, z up (the convention of the whole TALOS stack).

When no compiled world is available, :func:`synthetic_grid` builds a small city with
the same structure, so tests and quick experiments need no download.
"""

from __future__ import annotations

import gzip
import heapq
import json
import math
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from .. import REPO_ROOT

FLAG_SIGNAL = 1
FLAG_CROSSING = 2
FLAG_STOP = 4
FLAG_GIVE_WAY = 8

#: road classes the environment is allowed to route over (no service roads or tracks)
DRIVABLE = {
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "motorway_link",
    "trunk_link",
    "primary_link",
    "secondary_link",
    "tertiary_link",
    "road",
}

#: the main-road network: what the environment routes over in a city-sized world. Residential
#: lanes in Delhi's colonies turn at right angles tighter than a car's turning circle once the
#: route is offset into its lane, so a route through them is rejected and sampling would starve.
ARTERIAL = {
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "motorway_link",
    "trunk_link",
    "primary_link",
    "secondary_link",
    "tertiary_link",
}


@dataclass
class RoadGraph:
    """Junctions and directed edges with geometry.

    Edge ``k`` runs from node ``a[k]`` to ``b[k]``; ``dir[k]`` bit 1 allows a→b, bit 2 allows b→a.
    """

    nx: np.ndarray
    ny: np.ndarray
    nz: np.ndarray
    nflags: np.ndarray
    a: np.ndarray
    b: np.ndarray
    dir: np.ndarray
    length: np.ndarray  # m
    speed: np.ndarray  # m/s
    cls: np.ndarray
    lanes_fwd: np.ndarray
    lanes_back: np.ndarray
    width: np.ndarray  # m
    name: np.ndarray
    geom_start: np.ndarray
    geom_count: np.ndarray
    geom: np.ndarray  # (n, 3) inner points
    classes: list[str]
    names: list[str]
    driving_side: str = "left"
    lane_width: float = 3.2
    _out: list[list[tuple[int, int, bool]]] = field(default_factory=list, repr=False)

    # ------------------------------------------------------------------ construction
    @property
    def n_nodes(self) -> int:
        return len(self.nx)

    @property
    def n_edges(self) -> int:
        return len(self.a)

    def __post_init__(self) -> None:
        out: list[list[tuple[int, int, bool]]] = [[] for _ in range(self.n_nodes)]
        drivable = np.array([self.classes[c] in DRIVABLE for c in range(len(self.classes))])
        for k in range(self.n_edges):
            if not drivable[self.cls[k]]:
                continue
            if self.dir[k] & 1:
                out[self.a[k]].append((k, int(self.b[k]), False))
            if self.dir[k] & 2:
                out[self.b[k]].append((k, int(self.a[k]), True))
        self._out = out

    def out_edges(self, node: int) -> list[tuple[int, int, bool]]:
        """Directed edges leaving ``node``: (edge, next node, reversed)."""
        return self._out[node]

    def points(self, k: int, rev: bool = False) -> np.ndarray:
        """Polyline of edge ``k`` in travel direction, endpoints included, shape (n, 3)."""
        a, b = self.a[k], self.b[k]
        g0, gn = self.geom_start[k], self.geom_count[k]
        pts = np.vstack(
            [[self.nx[a], self.ny[a], self.nz[a]], self.geom[g0 : g0 + gn], [self.nx[b], self.ny[b], self.nz[b]]]
        )
        return pts[::-1] if rev else pts

    def is_one_way(self, k: int) -> bool:
        return self.dir[k] != 3

    # ------------------------------------------------------------------ routing
    def class_mask(self, classes: set[str] | frozenset[str]) -> np.ndarray:
        """Boolean mask over edges whose road class is in ``classes``."""
        ok = np.array([c in classes for c in self.classes])
        return ok[self.cls]

    def route(
        self, start: int, goal: int, max_expand: int = 200_000, allowed: np.ndarray | None = None
    ) -> list[tuple[int, bool]] | None:
        """Fastest route by free-flow travel time (A* with a straight-line heuristic).

        ``allowed`` is an optional boolean mask over edges; other edges are never used.
        Returns a list of (edge, reversed) or None when the goal is unreachable.
        """
        vmax = float(self.speed.max()) or 20.0
        gx, gy = self.nx[goal], self.ny[goal]
        h = lambda v: math.hypot(self.nx[v] - gx, self.ny[v] - gy) / vmax
        best = {start: 0.0}
        prev: dict[int, tuple[int, int, bool]] = {}
        heap = [(h(start), 0.0, start)]
        expanded = 0
        while heap:
            _, g, v = heapq.heappop(heap)
            if v == goal:
                break
            if g > best.get(v, math.inf):
                continue
            expanded += 1
            if expanded > max_expand:
                return None
            for k, w, rev in self._out[v]:
                if allowed is not None and not allowed[k]:
                    continue
                ng = g + self.length[k] / max(1.0, self.speed[k]) + (4.0 if self.nflags[w] & FLAG_SIGNAL else 0.0)
                if ng < best.get(w, math.inf):
                    best[w] = ng
                    prev[w] = (v, k, rev)
                    heapq.heappush(heap, (ng + h(w), ng, w))
        if goal not in prev and goal != start:
            return None
        edges: list[tuple[int, bool]] = []
        v = goal
        while v != start:
            u, k, rev = prev[v]
            edges.append((k, rev))
            v = u
        return edges[::-1]

    def nodes_near(self, x: float, y: float, r_min: float, r_max: float) -> np.ndarray:
        d = np.hypot(self.nx - x, self.ny - y)
        return np.nonzero((d >= r_min) & (d <= r_max))[0]


# ---------------------------------------------------------------------- loading
def _cumsum(a) -> np.ndarray:
    return np.cumsum(np.asarray(a, dtype=np.float64))


def default_world_path(region: str = "delhi") -> Path:
    return REPO_ROOT / "apps" / "web" / "sim" / "worlds" / region / "graph.json.gz"


def load_graph(path: str | Path | None = None, region: str = "delhi") -> RoadGraph:
    """Load a compiled world's ``graph.json.gz`` (the default: the Delhi world in the repo)."""
    p = Path(path) if path else default_world_path(region)
    if p.is_dir():
        p = p / "graph.json.gz"
    with gzip.open(p, "rt", encoding="utf-8") as f:
        j = json.load(f)
    world_json = p.parent / "world.json"
    side = "left"
    if world_json.exists():
        side = json.loads(world_json.read_text()).get("drivingSide", "left")
    N, E = j["nodes"], j["edges"]
    g = np.asarray(j["geom"], dtype=np.float64).reshape(-1, 3)
    g = np.cumsum(g, axis=0)  # delta-encoded with stride 3
    g[:, :2] /= 10.0
    g[:, 2] /= 100.0
    return RoadGraph(
        nx=_cumsum(N["x"]) / 10,
        ny=_cumsum(N["y"]) / 10,
        nz=_cumsum(N["z"]) / 100,
        nflags=np.asarray(N["f"], dtype=np.uint8),
        a=np.asarray(E["a"], dtype=np.int64),
        b=np.asarray(E["b"], dtype=np.int64),
        dir=np.asarray(E["dir"], dtype=np.uint8),
        length=np.asarray(E["len"], dtype=np.float64) / 10,
        speed=np.asarray(E["spd"], dtype=np.float64) / 3.6,
        cls=np.asarray(E["cls"], dtype=np.int64),
        lanes_fwd=np.asarray(E["lf"], dtype=np.int64),
        lanes_back=np.asarray(E["lb"], dtype=np.int64),
        width=np.asarray(E["w"], dtype=np.float64) / 10,
        name=np.asarray(E["nm"], dtype=np.int64),
        geom_start=np.asarray(E["g0"], dtype=np.int64),
        geom_count=np.asarray(E["gn"], dtype=np.int64),
        geom=g,
        classes=list(j["classes"]),
        names=list(j["names"]),
        driving_side=side,
    )


def synthetic_grid(n: int = 8, spacing: float = 160.0, seed: int = 0) -> RoadGraph:
    """A small left-hand-traffic city: an n×n grid of two-way roads.

    Every second junction has signals, every fourth row/column is a faster arterial,
    and the streets have a little curvature so steering is never trivial.
    """
    rng = np.random.default_rng(seed)
    nx, ny, flags = [], [], []
    for j in range(n):
        for i in range(n):
            nx.append(i * spacing + rng.uniform(-8, 8))
            ny.append(j * spacing + rng.uniform(-8, 8))
            flags.append(FLAG_SIGNAL if (i + j) % 2 == 0 and 0 < i < n - 1 and 0 < j < n - 1 else 0)
    classes = ["primary", "secondary", "residential"]
    a, b, length, speed, cls, geom_start, geom_count, geom, width, lanes = [], [], [], [], [], [], [], [], [], []
    idx = lambda i, j: j * n + i
    for j in range(n):
        for i in range(n):
            for di, dj in ((1, 0), (0, 1)):
                ii, jj = i + di, j + dj
                if ii >= n or jj >= n:
                    continue
                u, v = idx(i, j), idx(ii, jj)
                arterial = (j % 4 == 0 and dj == 0) or (i % 4 == 0 and di == 0)
                c = 0 if arterial else (1 if (i + j) % 3 else 2)
                # a gentle bend in the middle of the block
                mx, my = (nx[u] + nx[v]) / 2, (ny[u] + ny[v]) / 2
                bend = rng.uniform(-6, 6)
                px, py = (my - ny[u]), -(mx - nx[u])
                norm = math.hypot(px, py) or 1
                inner = np.array([[mx + bend * px / norm, my + bend * py / norm, 0.0]])
                geom_start.append(len(geom))
                geom_count.append(1)
                geom.extend(inner.tolist())
                a.append(u)
                b.append(v)
                pts = np.array([[nx[u], ny[u]], inner[0, :2], [nx[v], ny[v]]])
                length.append(float(np.sum(np.hypot(*np.diff(pts, axis=0).T))))
                speed.append([60, 50, 30][c] / 3.6)
                cls.append(c)
                lanes.append(2 if c == 0 else 1)
                width.append(13.0 if c == 0 else 7.0 if c == 1 else 6.0)
    m = len(a)
    return RoadGraph(
        nx=np.array(nx),
        ny=np.array(ny),
        nz=np.zeros(len(nx)),
        nflags=np.array(flags, dtype=np.uint8),
        a=np.array(a),
        b=np.array(b),
        dir=np.full(m, 3, dtype=np.uint8),
        length=np.array(length),
        speed=np.array(speed),
        cls=np.array(cls),
        lanes_fwd=np.array(lanes),
        lanes_back=np.array(lanes),
        width=np.array(width),
        name=np.zeros(m, dtype=np.int64),
        geom_start=np.array(geom_start),
        geom_count=np.array(geom_count),
        geom=np.array(geom, dtype=np.float64).reshape(-1, 3),
        classes=classes,
        names=["Synthetic Road"],
        driving_side="left",
    )


def open_world(spec: str | None) -> RoadGraph:
    """``None``/``"delhi"``: the compiled Delhi world (falls back to synthetic if missing);
    ``"synthetic"``: the grid; anything else: a path or a region name."""
    if spec == "synthetic":
        return synthetic_grid()
    if spec in (None, "", "delhi"):
        p = default_world_path("delhi")
        return load_graph(p) if p.exists() else synthetic_grid()
    p = Path(spec)
    return load_graph(p) if p.exists() else load_graph(region=spec)
