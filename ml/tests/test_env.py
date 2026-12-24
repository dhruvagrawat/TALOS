import math

import numpy as np
import pytest

from talos_ml.sim.env import ACT_DIM, OBS_DIM, DrivingEnv, EnvConfig
from talos_ml.sim.expert import Expert, idm
from talos_ml.world.graph import default_world_path, load_graph, synthetic_grid
from talos_ml.world.path import build_path


@pytest.fixture(scope="module")
def grid():
    return synthetic_grid()


def test_route_and_path(grid):
    edges = grid.route(0, grid.n_nodes - 1)
    assert edges, "the grid is connected"
    p = build_path(grid, edges)
    assert p.length > 1500
    assert np.all(np.isfinite(p.x)) and np.all(np.diff(p.s) > 0)
    # lane offset: left-hand traffic keeps the path left of the centre line
    s, _lat, _ = p.project(grid.nx[0], grid.ny[0])
    assert s < 15


def test_reset_step_shapes(grid):
    env = DrivingEnv(grid)
    obs, info = env.reset(seed=1)
    assert obs.shape == (OBS_DIM,) and obs.dtype == np.float32
    assert info["route_m"] > 150
    obs, r, term, trunc, _ = env.step(np.zeros(ACT_DIM))
    assert np.all(np.isfinite(obs)) and math.isfinite(r)
    assert not term and not trunc


def test_determinism(grid):
    a, b = DrivingEnv(grid), DrivingEnv(grid)
    oa, _ = a.reset(seed=7)
    ob, _ = b.reset(seed=7)
    for _ in range(50):
        act = np.array([0.05, 0.3])
        oa, *_ = a.step(act)
        ob, *_ = b.step(act)
    assert np.array_equal(oa, ob)


def test_expert_drives_safely(grid):
    env, ex = DrivingEnv(grid), Expert()
    outcomes = []
    for seed in range(8):
        env.reset(seed=seed)
        while True:
            _, _, term, trunc, info = env.step(ex(env))
            if term or trunc:
                break
        ep = info["episode"]
        assert ep["collisions"] == 0, ep
        assert ep["red_violations"] == 0, ep
        outcomes.append(ep["outcome"])
    assert outcomes.count("success") >= 7


def test_red_light_is_penalised(grid):
    env = DrivingEnv(grid, EnvConfig(traffic=0, pedestrians=0))
    for seed in range(40):
        env.reset(seed=seed)
        if env.path.signals:
            break
    s_stop, _node = env.path.signals[0]
    # force the signal red forever and floor it
    env.signal_state = lambda n, t=None: ("red", 99.0)
    total = 0.0
    while env.s < s_stop + 5:
        _, r, term, trunc, _ = env.step(np.array([Expert()(env)[0], 1.0]))
        total += r
        if term or trunc:
            break
    assert env.stats.red_violations == 1


def test_collision_terminates(grid):
    env = DrivingEnv(grid, EnvConfig(traffic=3.0, pedestrians=0, sudden_brakes=0.05))
    env.reset(seed=3)
    for _ in range(4000):
        _, _, term, trunc, info = env.step(np.array([Expert()(env)[0], 1.0]))  # steer well, never brake
        if term or trunc:
            break
    assert info["episode"]["outcome"] in ("collision", "success", "offroad")


def test_idm_matches_planner():
    # free road below the desired speed accelerates; a stopped car close ahead brakes hard
    assert idm(5.0, 14.0, None, 0.0) > 0
    assert idm(10.0, 14.0, 5.0, 0.0) < -5


@pytest.mark.skipif(not default_world_path().exists(), reason="compiled Delhi world not present")
def test_delhi_graph_loads():
    g = load_graph()
    assert g.n_nodes > 1000 and g.driving_side == "left"
    assert g.length.sum() > 100_000


def test_route_respects_class_mask(grid):
    allowed = grid.class_mask({"primary", "secondary"})
    assert allowed.any() and not allowed.all(), "the grid mixes main roads and residential streets"
    start = next(v for v in range(grid.n_nodes) if any(allowed[k] for k, _, _ in grid.out_edges(v)))
    goals = [v for v in range(grid.n_nodes) if v != start]
    found = 0
    for goal in goals[::7]:
        edges = grid.route(start, goal, allowed=allowed)
        if edges:
            found += 1
            assert all(allowed[k] for k, _ in edges)
    assert found > 0


def test_city_sized_world_samples_routes():
    """Regression: on the full Delhi graph, residential right-angle corners made almost every
    random route fail the turning-circle check. City-sized worlds now route on main roads."""
    g = load_graph()
    env = DrivingEnv(g, EnvConfig())
    if g.n_nodes > 20_000:
        assert env._allowed is not None
    for seed in range(5):
        obs, _ = env.reset(seed=10_000 + seed)
        assert np.all(np.isfinite(obs))
        if env._allowed is not None:
            assert env.path.length >= 150
