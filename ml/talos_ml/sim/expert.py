"""The expert: a Python port of the TALOS planner (``packages/autopilot/src/planner.js``).

Lateral control is pure pursuit on the lane-centre path with a speed-scheduled look-ahead.
Longitudinal control is the Intelligent Driver Model against the most constraining
"virtual lead": the lead vehicle, a pedestrian about to cross, a red or yellow stop line,
a curve speed limit or the end of the route. A time-to-collision AEB overrides everything.

The constants are the planner's defaults, so the policies trained by imitation learn the
same driving style as the brain that runs in the simulator and the car.
"""

from __future__ import annotations

import math

import numpy as np

from .env import MAX_ACCEL, MAX_BRAKE, MAX_STEER, DrivingEnv

PLANNER = {
    "maxAccel": 2.0,
    "comfortDecel": 2.5,
    "maxDecel": 8.0,
    "maxLatAccel": 2.2,
    "timeHeadway": 1.4,
    "minGap": 3.0,
    "laneHalfWidth": 1.75,
    "egoHalfLength": 2.3,
    "aebTtc": 1.6,
    "horizon": 90.0,
}


def idm(v: float, v0: float, gap: float | None, v_lead: float, o=PLANNER) -> float:
    a, b = o["maxAccel"], o["comfortDecel"]
    free = 1 - (v / v0) ** 4 if v0 > 0.1 else -1.0
    if gap is None:
        return a * free
    s_star = o["minGap"] + max(0.0, v * o["timeHeadway"] + v * (v - v_lead) / (2 * math.sqrt(a * b)))
    return a * (free - (s_star / max(0.1, gap)) ** 2)


class Expert:
    """Call with the environment; returns a normalised action in [-1, 1]²."""

    def __init__(self, cruise: float = 16.0, wheelbase: float = 2.55):
        self.cruise = cruise
        self.wheelbase = wheelbase
        self.last_mode = "CRUISE"

    def __call__(self, env: DrivingEnv) -> np.ndarray:
        steer, accel, mode = self.plan(env)
        self.last_mode = mode
        a1 = accel / MAX_ACCEL if accel >= 0 else accel / MAX_BRAKE
        return np.array([np.clip(steer / MAX_STEER, -1, 1), np.clip(a1, -1, 1)], dtype=np.float32)

    def plan(self, env: DrivingEnv) -> tuple[float, float, str]:
        o, P, e = PLANNER, env.path, env.ego
        s, v = env.s, e.v

        # ---- lateral: pure pursuit (positive steer turns clockwise in the y-south map frame)
        look = float(np.clip(2.5 + 0.6 * v, 4.0, 22.0))
        tx, ty = P.point_at(min(P.length, s + look))
        dx, dy = tx - e.x, ty - e.y
        fwd = dx * math.cos(e.yaw) + dy * math.sin(e.yaw)
        right = -dx * math.sin(e.yaw) + dy * math.cos(e.yaw)
        ld2 = max(1.0, fwd * fwd + right * right)
        steer = float(np.clip(math.atan(self.wheelbase * 2 * right / ld2), -MAX_STEER, MAX_STEER))

        # ---- longitudinal
        v0 = min(self.cruise, P.limit_at(s))
        d = 0.0
        while d <= max(25.0, v * 4):
            k = abs(P.curvature_ahead(s, d))
            if k > 1e-3:
                v_curve = math.sqrt(o["maxLatAccel"] / k)
                v0 = min(v0, math.sqrt(v_curve * v_curve + 2 * o["comfortDecel"] * 0.6 * d))
            d += 3.0

        leads: list[tuple[float, float, str]] = []
        remaining = P.length - s
        leads.append((remaining - 1.5 + o["minGap"], 0.0, "ARRIVING"))
        aeb = False
        lead = env.lead_vehicle()
        if lead is not None and lead.s - s < o["horizon"]:
            gap = lead.s - s - lead.length / 2 - o["egoHalfLength"]
            leads.append((gap, lead.v, "FOLLOW"))
            closing = v - lead.v
            if gap > 0 and closing > 0.5 and gap / closing < o["aebTtc"]:
                aeb = True
            elif gap <= 0.3 and v > 0.5:
                aeb = True
        for p in env.peds:
            if p.done or not p.walking:
                continue
            ds = p.s - s
            if ds < -1 or ds > o["horizon"]:
                continue
            margin = o["laneHalfWidth"] + 0.9
            rel = p.lateral - env.lat
            in_lane = abs(rel) < margin
            # predicted to be in the lane within 3.5 s
            will = any(abs(rel + p.speed * t) < margin for t in np.arange(0.5, 3.51, 0.5))
            if in_lane or will:
                gap = ds - o["egoHalfLength"] - 0.5 - (0.0 if in_lane else 1.5)
                leads.append((gap, 0.0, "YIELD"))
                if in_lane and gap > 0 and v > 0.5 and gap / v < o["aebTtc"]:
                    aeb = True
        sig = env.next_signal()
        if sig is not None:
            d_stop = sig[0] - s
            if -0.5 < d_stop < o["horizon"]:
                state, _ = env.signal_state(sig[1])
                needed = v * v / (2 * max(0.5, d_stop))
                if state == "red" or (state == "yellow" and needed < o["comfortDecel"] * 1.3):
                    leads.append((d_stop - o["egoHalfLength"] + 1.2, 0.0, "STOP_SIGNAL"))

        accel = idm(v, v0, None, 0.0)
        mode = "CRUISE"
        first = True
        for gap, vl, kind in leads:
            a = idm(v, v0, gap, vl)
            if a < accel - (0.2 if first else 0.0):
                accel, mode, first = a, kind, False
        if aeb:
            accel, mode = -o["maxDecel"], "AEB"
        if remaining < 2.5 and v < 0.3:
            accel, mode = -o["comfortDecel"], "ARRIVED"
        accel = float(np.clip(accel, -o["maxDecel"], o["maxAccel"]))
        return steer, accel, mode
