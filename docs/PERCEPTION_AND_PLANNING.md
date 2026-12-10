# Perception & planning

All of this lives in `packages/autopilot` and is identical in the simulator and on the vehicle.

## 1. From pixels to metres: monocular ranging (`camera.js`)

A camera is a pinhole model described by its image size, horizontal field of view and mount `{x, y, z, yaw, pitch}`:

```
fx = (W / 2) / tan(fov / 2)        fy = fx        (cx, cy) = image centre
```

For a pixel `(u, v)` the ray in camera coordinates is `(1, (u-cx)/fx, (v-cy)/fy)` (forward, right, down). We rotate it by the mount pitch (about the right axis) and yaw (about the down axis) to get the ray in the vehicle frame.

**Flat-ground ranging.** The bottom edge of a car or pedestrian box touches the road. Intersecting the ray through the bottom-centre pixel with the ground plane (`z = 0`):

```
t = mount.z / ray.down          point = mount + t · ray
```

This is accurate to a few percent at urban ranges and is what makes a single phone a usable range sensor. Errors grow with distance (one pixel near the horizon is many metres), which the tracker accounts for by widening its association gate with range.

**Object-height fallback.** When the box is clipped by the image border (object very close) or the ray points above the horizon, we use known real-world heights (`OBJECT_HEIGHTS`: car 1.5 m, person 1.7 m, bus 3.2 m…):

```
depth = fy · H / box_height_px
```

## 2. Many cameras, one world: tracking (`tracker.js`)

1. Each detection is located in the ego frame, then transformed to world using the current pose.
2. **Cross-camera de-duplication**: observations of the same class closer than `1.5 m + 4 % of range` are merged, weighted towards the closer (more accurate) camera.
3. **Association**: greedy nearest-neighbour against predicted track positions with class-family gating (car/truck/bus are one family) and a range-dependent gate.
4. **State update**: position by an α-filter; **velocity by least squares** over a ~0.9 s window of raw observations — far more robust to monocular noise than differencing successive frames.
5. **Lifecycle**: tracks are confirmed after 2 hits and dropped after 600 ms unseen. Only tracks with ≥ 5 hits may trigger predicted-crossing behaviour.

Traffic lights are passed through separately with their colour state.

## 3. Where to go: routing (`roadgraph.js`, `path.js`)

* `RoadGraph` holds intersections and roads (with speed limits) and finds routes with **A\*** on travel time.
* `routeFromPose()` starts on the directed road the vehicle is on and forbids an immediate U-turn.
* `buildLanePath()` offsets the centre line to the right-hand lane, rounds corners with quadratic Bézier fillets, and annotates **stop lines** at intersections and per-segment speed limits.
* `Path` provides arc-length queries, fast windowed projection (`O(1)` per tick with a hint), headings and curvature.

## 4. How to drive: the planner (`planner.js`)

### Lateral — pure pursuit
Look-ahead distance `Ld = clamp(2.5 + 0.6·v, 4, 22) m`. With the look-ahead point at `(x, y)` in the ego frame:

```
κ = 2·y / (x² + y²)        steer = atan(wheelbase · κ)
```

### Longitudinal — Intelligent Driver Model over virtual leads
Everything that should slow the car is expressed as a *virtual lead* `{gap, speed}` and fed to IDM:

```
a = a_max · [ 1 − (v/v0)^4 − (s*/gap)^2 ]
s* = s0 + v·T + v·Δv / (2·√(a_max·b))
```

| Virtual lead | Source |
| --- | --- |
| Vehicle ahead in our lane | tracked object projected onto the path within the lane corridor |
| Pedestrian in the corridor | same, with a wider margin |
| **Predicted crossing** | object whose constant-velocity prediction enters the corridor within 3.5 s, near where we will be |
| **Red / yellow light** | stop line of the next signalised intersection; yellow is run only if stopping would need > 1.3× comfortable braking |
| Destination | end of the route |

The desired speed `v0` is the minimum of the cruise speed, the road's speed limit, and a **curve limit** `√(a_lat,max / κ)` propagated backwards with comfortable deceleration. An intersection whose light cannot be seen caps speed at 6 m/s (`CAUTION`). A **2-second memory** of the last perceived light state prevents a single missed detection from releasing a car stopped at a red light.

### Automatic emergency braking
If a lead's time-to-collision `gap / closing_speed` drops below 1.6 s, the planner commands maximum deceleration (8 m/s²) and reports `AEB` — this is logged as a hard-brake event and uploaded to the fleet's hazard map.

### Planner modes
`IDLE · CRUISE · FOLLOW · YIELD · STOP_SIGNAL · CAUTION · AEB · ARRIVING · ARRIVED`

## 5. What's next
* Learned detectors on-device (YOLO-class models via WebGPU / NNAPI / CoreML) and lane-line detection for lateral correction without HD maps.
* Visual-inertial odometry for localisation between GNSS fixes.
* Kalman/IMM tracking with per-camera noise models.
* Learned planners **behind** the same safety supervisor.
