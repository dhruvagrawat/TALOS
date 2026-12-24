"""A fast, headless driving environment on real roads.

``DrivingEnv`` drives one ego car along a route through a city graph (by default the
compiled New Delhi world) with traffic ahead of it, signalised junctions and pedestrians
who step into the road. It runs at the same 20 Hz as the TALOS brain, entirely in NumPy,
at thousands of steps per second on a laptop.

The observation is what TALOS's perception and map stack hand the planner: ego speed,
lane geometry ahead, the next signal, the lead vehicle and crossing pedestrians. Learning
from these features (rather than pixels) is the step the planner itself takes, so a policy
trained here can sit where the planner sits, behind the safety supervisor.

The API follows Gymnasium (``reset(seed) -> obs, info``; ``step(a) -> obs, r, terminated,
truncated, info``). ``talos_ml.sim.gym_env`` registers a real ``gymnasium.Env`` wrapper.

Frames: map x east, y south. Yaw is ``atan2(dy, dx)`` in that frame, so a positive steering
angle turns the car clockwise on the map (to the right). Lateral offsets are positive to the left.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import ClassVar

import numpy as np

from ..world.graph import ARTERIAL, RoadGraph, open_world
from ..world.path import Path, build_path

DT = 0.05  # s, 20 Hz like the brain

#: signal timing (s), the same plan as apps/web/sim/osm/signals.js
GREEN, AMBER, ALL_RED = 24.0, 3.0, 2.0
PHASE = GREEN + AMBER + ALL_RED
CYCLE = 2 * PHASE

OBS_DIM = 30
ACT_DIM = 2
MAX_STEER = 0.6  # rad, road wheel
MAX_ACCEL = 2.5  # m/s²
MAX_BRAKE = 8.0  # m/s²
CURV_PREVIEW = (5.0, 10.0, 20.0, 30.0, 45.0, 60.0)

#: terminal rewards. Progress pays 0.1 per metre, so a 1 km route is worth ~100: a collision
#: must cost more than any route can earn, and the rest must outweigh the time they save.
R_COLLISION = 100.0
R_COLLISION_PER_MS = 5.0  # extra per m/s of impact speed
R_OFFROAD = 50.0
R_RED = 20.0
R_SUCCESS = 20.0


@dataclass
class EnvConfig:
    route_min: float = 500.0  # m, straight-line distance start → goal
    route_max: float = 1500.0
    traffic: float = 1.0  # vehicles per 100 m of route (0 disables)
    pedestrians: float = 0.25  # crossing pedestrians per 100 m
    signals: bool = True
    sudden_brakes: float = 0.002  # per vehicle per step: Delhi autos and buses stop anywhere
    wheelbase: float = 2.55
    steer_rate: float = 0.9  # rad/s
    accel_tau: float = 0.25  # s, actuator lag
    time_limit_factor: float = 3.0  # episode time limit = factor × free-flow time + 60 s
    max_lateral: float = 3.2  # m from the lane centre before it counts as off-road
    min_turn_radius: float = 5.5  # m: routes with tighter corners are rejected
    #: road classes routes may use. None = automatic: the main-road network (ARTERIAL) in a
    #: city-sized world (over 20,000 junctions), every drivable class in a small one
    road_classes: frozenset[str] | None = None


@dataclass
class Vehicle:
    s: float
    v: float
    v0: float
    length: float
    a: float = 0.0
    brake_until: float = -1.0
    lateral: float = 0.0


@dataclass
class Pedestrian:
    s: float
    lateral: float  # m, positive left of the lane centre
    speed: float  # m/s across the road (sign: direction)
    trigger: float  # starts walking when the ego is this far away
    walking: bool = False
    done: bool = False


@dataclass
class EgoState:
    x: float
    y: float
    yaw: float
    v: float
    steer: float = 0.0
    accel: float = 0.0


@dataclass
class EpisodeStats:
    distance: float = 0.0
    time: float = 0.0
    collisions: int = 0
    red_violations: int = 0
    offroad: int = 0
    overspeed_time: float = 0.0
    jerk_sq: float = 0.0
    lat_sq: float = 0.0
    steps: int = 0
    min_ttc: float = math.inf
    outcome: str = "running"
    events: list[str] = field(default_factory=list)

    def summary(self) -> dict:
        n = max(1, self.steps)
        return {
            "outcome": self.outcome,
            "distance_m": round(self.distance, 1),
            "time_s": round(self.time, 1),
            "mean_speed_kmh": round(3.6 * self.distance / max(self.time, 1e-6), 1),
            "collisions": self.collisions,
            "red_violations": self.red_violations,
            "offroad": self.offroad,
            "overspeed_s": round(self.overspeed_time, 1),
            "rms_jerk": round(math.sqrt(self.jerk_sq / n), 3),
            "rms_lateral_m": round(math.sqrt(self.lat_sq / n), 3),
            "min_ttc_s": None if math.isinf(self.min_ttc) else round(float(self.min_ttc), 2),
        }


class DrivingEnv:
    """One ego car on a random route. See the module docstring."""

    metadata: ClassVar[dict] = {"render_modes": []}

    def __init__(self, world: RoadGraph | str | None = None, config: EnvConfig | None = None):
        self.g = world if isinstance(world, RoadGraph) else open_world(world)
        self.cfg = config or EnvConfig()
        self.rng = np.random.default_rng()
        self.path: Path | None = None
        self.ego: EgoState | None = None
        self.vehicles: list[Vehicle] = []
        self.peds: list[Pedestrian] = []
        self.signal_offset: dict[int, float] = {}
        self.signal_phase: dict[int, int] = {}
        self.t = 0.0
        self.s = 0.0
        self.lat = 0.0
        self.hint = 0
        self.prev_action = np.zeros(ACT_DIM)
        self.stats = EpisodeStats()
        self.passed_signals: set[int] = set()
        self._route_cache: dict[int, list] = {}
        classes = self.cfg.road_classes
        if classes is None and self.g.n_nodes > 20_000:
            classes = ARTERIAL
        self._allowed = self.g.class_mask(classes) if classes is not None else None
        if self._allowed is None:
            self._starts = np.array([v for v in range(self.g.n_nodes) if self.g.out_edges(v)])
        else:
            ok, gd = self._allowed, self.g.dir
            self._starts = np.unique(np.concatenate([self.g.a[ok & ((gd & 1) > 0)], self.g.b[ok & ((gd & 2) > 0)]]))
        if len(self._starts) == 0:
            raise ValueError("the world has no drivable roads of the requested classes")
        self._start_mask = np.zeros(self.g.n_nodes, bool)
        self._start_mask[self._starts] = True

    # ------------------------------------------------------------------ episode
    def reset(self, seed: int | None = None, options: dict | None = None):
        if seed is not None:
            self.rng = np.random.default_rng(seed)
        for _ in range(50):
            path = self._random_route()
            if path is not None:
                break
        else:
            raise RuntimeError("could not find a drivable route; is the world graph connected?")
        self.path = path
        h = float(path.heading[2])
        self.ego = EgoState(x=float(path.x[0]), y=float(path.y[0]), yaw=h, v=float(self.rng.uniform(0, 6)))
        self.t = 0.0
        self.s, self.lat, self.hint = 0.0, 0.0, 0
        self.prev_action = np.zeros(ACT_DIM)
        self.stats = EpisodeStats()
        self.passed_signals = set()
        self.signal_offset = {n: float(self.rng.uniform(0, CYCLE)) for _, n in path.signals}
        self.signal_phase = {n: int(self.rng.integers(0, 2)) for _, n in path.signals}
        if not self.cfg.signals:
            path.signals.clear()
        self._spawn_traffic()
        self._spawn_pedestrians()
        free_time = float(np.sum(np.diff(path.s) / np.maximum(path.speed_limit[1:], 3.0)))
        self.time_limit = self.cfg.time_limit_factor * free_time + 60.0
        return self.observe(), {"route_m": path.length, "signals": len(path.signals)}

    def _random_route(self) -> Path | None:
        g, rng = self.g, self.rng
        start = int(self._starts[rng.integers(0, len(self._starts))])
        cand = g.nodes_near(g.nx[start], g.ny[start], self.cfg.route_min, self.cfg.route_max)
        cand = cand[self._start_mask[cand]]
        if len(cand) == 0:
            return None
        goal = int(rng.choice(cand))
        edges = g.route(start, goal, max_expand=60_000, allowed=self._allowed)
        if not edges:
            return None
        path = build_path(g, edges)
        if path.length < 150 or not np.all(np.isfinite(path.x)):
            return None
        # U-turns and hairpins tighter than a car's turning circle (radius ≈ 5 m) happen where a
        # route turns back on a divided road; the lane offset folds such corners into loops.
        if float(np.abs(path.curvature).max()) > 1.0 / self.cfg.min_turn_radius:
            return None
        return path

    def _spawn_traffic(self) -> None:
        self.vehicles = []
        L = self.path.length
        n = int(self.rng.poisson(self.cfg.traffic * L / 100.0))
        if n == 0:
            return
        ss = np.sort(self.rng.uniform(25.0, L - 20.0, size=n))
        last = -1e9
        for s0 in ss:
            if s0 - last < 12:
                continue
            last = s0
            lim = self.path.limit_at(s0)
            kind = self.rng.choice(["car", "auto", "bike", "bus"], p=[0.55, 0.2, 0.17, 0.08])
            length = {"car": 4.2, "auto": 2.8, "bike": 2.0, "bus": 11.0}[kind]
            v0 = lim * float(self.rng.uniform(0.55, 1.0)) * (0.8 if kind in ("auto", "bus") else 1.0)
            self.vehicles.append(
                Vehicle(
                    s=float(s0),
                    v=v0 * float(self.rng.uniform(0.3, 1.0)),
                    v0=v0,
                    length=length,
                    lateral=float(self.rng.uniform(-0.4, 0.4)) if kind == "bike" else 0.0,
                )
            )

    def _spawn_pedestrians(self) -> None:
        self.peds = []
        L = self.path.length
        n = int(self.rng.poisson(self.cfg.pedestrians * L / 100.0))
        sites = list(self.path.crossings) + list(self.rng.uniform(60.0, L - 30.0, size=n))
        for s0 in sites[: max(n, len(self.path.crossings))]:
            direction = 1.0 if self.rng.random() < 0.5 else -1.0
            hw = float(self.path.half_width[self.path.index_at(s0)])
            self.peds.append(
                Pedestrian(
                    s=float(s0),
                    lateral=-direction * (hw + 1.0),
                    speed=direction * float(self.rng.uniform(1.0, 1.7)),
                    trigger=float(self.rng.uniform(25.0, 60.0)),
                )
            )

    # ------------------------------------------------------------------ signals
    def signal_state(self, node: int, t: float | None = None) -> tuple[str, float]:
        """State of the head facing our approach at ``node`` and seconds until it changes."""
        t = self.t if t is None else t
        c = (t + self.signal_offset.get(node, 0.0)) % CYCLE
        start = self.signal_phase.get(node, 0) * PHASE
        r = (c - start) % CYCLE
        if r < GREEN:
            return "green", GREEN - r
        if r < GREEN + AMBER:
            return "yellow", GREEN + AMBER - r
        return "red", CYCLE - r

    def next_signal(self) -> tuple[float, int] | None:
        for s_stop, node in self.path.signals:
            if node in self.passed_signals:
                continue
            if s_stop - self.s > -2.0:
                return s_stop, node
        return None

    # ------------------------------------------------------------------ dynamics
    def step(self, action):
        a = np.clip(np.asarray(action, dtype=np.float64).reshape(ACT_DIM), -1.0, 1.0)
        cfg, e = self.cfg, self.ego
        steer_cmd = a[0] * MAX_STEER
        accel_cmd = a[1] * (MAX_ACCEL if a[1] >= 0 else MAX_BRAKE)
        prev_accel = e.accel
        e.steer += float(np.clip(steer_cmd - e.steer, -cfg.steer_rate * DT, cfg.steer_rate * DT))
        e.accel += (accel_cmd - e.accel) * min(1.0, DT / cfg.accel_tau)
        if e.v <= 0.0 and e.accel < 0:
            e.accel = 0.0 if accel_cmd <= 0 else e.accel
        v_new = max(0.0, e.v + e.accel * DT)
        v_mid = 0.5 * (e.v + v_new)
        e.x += v_mid * math.cos(e.yaw) * DT
        e.y += v_mid * math.sin(e.yaw) * DT
        e.yaw += v_mid / cfg.wheelbase * math.tan(e.steer) * DT
        e.v = v_new
        s_prev = self.s
        self.s, self.lat, self.hint = self.path.project(e.x, e.y, self.hint)
        self.t += DT

        self._update_traffic()
        self._update_pedestrians()

        st = self.stats
        ds = max(0.0, self.s - s_prev)
        st.distance += ds
        st.time += DT
        st.steps += 1
        jerk = (e.accel - prev_accel) / DT
        st.jerk_sq += jerk * jerk
        st.lat_sq += self.lat * self.lat
        limit = self.path.limit_at(self.s)
        over = max(0.0, e.v - limit * 1.05)
        if over > 0:
            st.overspeed_time += DT

        # Scale matters: a whole route is worth ~0.1/m of progress (≈100 for 1 km), so every
        # terminal failure must cost more than finishing earns, or RL learns to trade crashes
        # for speed. (An earlier version charged 10 + v per collision and PPO did exactly that.)
        reward = (
            0.1 * ds
            - 0.02 * self.lat**2
            - 0.002 * min(jerk * jerk, 400.0)
            - 0.05 * over
            - 0.01 * abs(a[0] - self.prev_action[0])
        )
        terminated = truncated = False

        # red light: crossing a stop line on red (yellow is allowed once committed)
        nxt = self.next_signal()
        for s_stop, node in self.path.signals:
            if node in self.passed_signals:
                continue
            if s_prev < s_stop <= self.s:
                self.passed_signals.add(node)
                state, _ = self.signal_state(node)
                if state == "red" and e.v > 1.0:
                    st.red_violations += 1
                    st.events.append(f"red light at t={self.t:.1f}s")
                    reward -= R_RED
        del nxt

        hit, ttc = self._collision_check()
        st.min_ttc = min(st.min_ttc, ttc)
        if hit:
            st.collisions += 1
            st.events.append(f"collision with {hit} at {e.v * 3.6:.0f} km/h")
            reward -= R_COLLISION + R_COLLISION_PER_MS * e.v
            terminated = True
            st.outcome = "collision"
        elif abs(self.lat) > max(cfg.max_lateral, float(self.path.half_width[self.hint]) + 0.6):
            st.offroad += 1
            st.events.append(f"left the road at s={self.s:.0f} m")
            reward -= R_OFFROAD
            terminated = True
            st.outcome = "offroad"
        elif self.path.length - self.s < 3.0:
            reward += R_SUCCESS
            terminated = True
            st.outcome = "success"
        elif self.t > self.time_limit:
            truncated = True
            st.outcome = "timeout"
        self.prev_action = a
        info = {"s": self.s, "lateral": self.lat, "speed": e.v}
        if terminated or truncated:
            info["episode"] = st.summary()
        return self.observe(), float(reward), terminated, truncated, info

    def _idm(self, v: float, v0: float, gap: float | None, v_lead: float) -> float:
        a, b, T, s0 = 1.6, 2.2, 1.3, 2.5
        free = 1 - (v / max(v0, 0.1)) ** 4
        if gap is None:
            return a * free
        s_star = s0 + max(0.0, v * T + v * (v - v_lead) / (2 * math.sqrt(a * b)))
        return a * (free - (s_star / max(gap, 0.1)) ** 2)

    def _update_traffic(self) -> None:
        veh = sorted(self.vehicles, key=lambda q: q.s)
        for i, q in enumerate(veh):
            lead = veh[i + 1] if i + 1 < len(veh) else None
            gap = lead.s - q.s - (lead.length + q.length) / 2 if lead else None
            acc = self._idm(q.v, q.v0, gap, lead.v if lead else 0.0)
            # signals
            for s_stop, node in self.path.signals:
                d = s_stop - q.s - q.length / 2
                if d < -1 or d > 80:
                    continue
                state, _ = self.signal_state(node)
                if state == "red" or (state == "yellow" and q.v * q.v / (2 * max(d, 0.5)) < 3.0):
                    acc = min(acc, self._idm(q.v, q.v0, max(0.1, d), 0.0))
                break
            if q.brake_until > self.t:
                acc = min(acc, -3.5)
            elif self.rng.random() < self.cfg.sudden_brakes:
                q.brake_until = self.t + float(self.rng.uniform(1.0, 4.0))
            q.a = max(-7.0, min(2.0, acc))
            q.v = max(0.0, q.v + q.a * DT)
            q.s += q.v * DT
        # vehicles that reach the end of the route leave it
        self.vehicles = [q for q in veh if q.s < self.path.length - 2]

    def _update_pedestrians(self) -> None:
        for p in self.peds:
            if p.done:
                continue
            if not p.walking and 0 < p.s - self.s < p.trigger:
                p.walking = True
            if p.walking:
                p.lateral += p.speed * DT
                hw = float(self.path.half_width[self.path.index_at(p.s)])
                if abs(p.lateral) > hw + 1.2 and np.sign(p.lateral) == np.sign(p.speed):
                    p.done = True

    def _collision_check(self) -> tuple[str | None, float]:
        e = self.ego
        half_len, half_w = 2.1, 0.9
        ttc = math.inf
        for q in self.vehicles:
            gap = q.s - self.s - (q.length / 2 + half_len)
            if abs(q.lateral - self.lat) < 1.8 and -q.length - 2 * half_len < gap < 0:
                return "vehicle", 0.0
            closing = e.v - q.v
            if 0 < gap < 60 and closing > 0.1:
                ttc = min(ttc, gap / closing)
        for p in self.peds:
            if p.done or not p.walking:
                continue
            ds = p.s - self.s
            if -half_len - 0.3 < ds < half_len + 0.3 and abs(p.lateral - self.lat) < half_w + 0.35:
                return "pedestrian", 0.0
        return None, ttc

    # ------------------------------------------------------------------ observation
    def lead_vehicle(self) -> Vehicle | None:
        best = None
        for q in self.vehicles:
            if q.s > self.s and (best is None or q.s < best.s):
                best = q
        return best

    def crossing_pedestrian(self) -> Pedestrian | None:
        best = None
        for p in self.peds:
            if p.done or not p.walking:
                continue
            ds = p.s - self.s
            if 0 < ds < 60 and (best is None or ds < best.s - self.s):
                best = p
        return best

    def observe(self) -> np.ndarray:
        e, P = self.ego, self.path
        o = np.zeros(OBS_DIM, dtype=np.float32)
        limit = P.limit_at(self.s)
        h = float(P.heading[self.hint])
        herr = math.atan2(math.sin(e.yaw - h), math.cos(e.yaw - h))
        o[0] = e.v / 20.0
        o[1] = limit / 20.0
        o[2] = self.lat / 2.0
        o[3] = herr / 0.5
        o[4] = e.steer / MAX_STEER
        o[5] = e.accel / 3.0
        for i, d in enumerate(CURV_PREVIEW):
            o[6 + i] = np.clip(P.curvature_ahead(self.s, d) * 20.0, -3, 3)
        remaining = P.length - self.s
        o[12] = min(1.0, remaining / 200.0)
        sig = self.next_signal()
        if sig is not None and sig[0] - self.s < 120:
            state, tchange = self.signal_state(sig[1])
            o[13] = 1.0
            o[14] = (sig[0] - self.s) / 100.0
            o[15:18] = [state == "red", state == "yellow", state == "green"]
            o[18] = min(1.0, tchange / 30.0)
        else:
            o[14] = 1.2
        lead = self.lead_vehicle()
        if lead is not None and lead.s - self.s < 100:
            o[19] = 1.0
            o[20] = (lead.s - self.s - lead.length / 2 - 2.1) / 60.0
            o[21] = (lead.v - e.v) / 10.0
            o[22] = lead.a / 3.0
        else:
            o[20] = 1.7
        ped = self.crossing_pedestrian()
        if ped is not None:
            o[23] = 1.0
            o[24] = (ped.s - self.s) / 40.0
            o[25] = (ped.lateral - self.lat) / 6.0
            o[26] = ped.speed / 2.0
        o[27] = P.limit_at(self.s + 40.0) / 20.0
        o[28:30] = self.prev_action
        return o


def make(world: str | None = None, **cfg) -> DrivingEnv:
    """Convenience constructor: ``make("synthetic", traffic=0.5)``."""
    return DrivingEnv(world, EnvConfig(**cfg))
