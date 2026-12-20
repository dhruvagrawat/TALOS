# The New Delhi simulator

`apps/web/sim/delhi.html` lets you drive New Delhi at true scale, in the browser, with the TALOS autopilot or by hand. The world comes from OpenStreetMap:

- every mapped road, with its lanes, one-ways, speed limits and elevation
- flyovers and underpasses, at their real heights
- signals cycling at the junctions
- Metro viaducts and stations
- street lamps
- buildings at their mapped heights

The car has a realistic vehicle model. The two side rails show everything the car and the autopilot know.

![TALOS driving through central New Delhi in the simulator](media/delhi-drive.gif)

## Run it

```bash
npm install
npm run dev                      # http://localhost:8080/apps/web/sim/delhi.html
# or, static only:
node scripts/serve.mjs 8080
```

The compiled world for Delhi NCT is in `apps/web/sim/worlds/delhi/`. The page streams it in 512 m tiles around the car, so only a few MB load at once.

| In the committed build | |
| --- | --- |
| Roads | 36,502 km; a routing graph of 344,597 junctions and 466,099 segments |
| Flyovers, bridges and ramps | 3,179 OSM ways |
| Signalised junctions | 1,944 |
| Street lights | 241,407 (1,537 mapped in OSM, the rest placed along lit roads) |
| Buildings | 415,482 |
| Metro | 12 lines and 259 stations; 45 railway stations |
| Size | 10,959 tiles, 26 MB gzipped |

Loading the page reads `world.json`, the routing graph (`graph.json.gz`) and the low-detail base layer, about 6 s and a 250 MB heap on a laptop. After that, tiles stream in as you drive.

## Controls

| Key | Action |
| --- | --- |
| W A S D / arrows | Drive by hand. The pedals are progressive. Hold S at a standstill to select reverse. |
| Space | Brake |
| E | Engage or disengage the autopilot. Any pedal or steering input while engaged is a takeover. |
| R | Random destination |
| Click on the map | Route to that point |
| Places menu | Route to a landmark: India Gate, AIIMS, Airport T3, Red Fort… |
| J | A pedestrian steps out ahead (tests YIELD and AEB) |
| C | Camera: chase, hood, orbit, top, heli, cinematic |
| M | Big map |
| L | Record a drive log (see [Recording](RECORDING.md)) |
| T | Simulation speed ×1, ×2, ×4 |
| F | Hide or show the camera feeds |
| P | Pause |
| H | Help |

Gamepads work too: the triggers are throttle and brake, and the left stick steers.

## URL parameters

| Parameter | Example | Effect |
| --- | --- | --- |
| `lat`, `lon` | `?lat=28.6129&lon=77.2295` | Start on the nearest drivable road to this point (India Gate). |
| `dest` | `?dest=28.5562,77.0889` | Route to this point on load (Airport T3). |
| `autoplay` | `?autoplay=1` | Keep picking destinations and driving. Good for soak tests and kiosks. |
| `cam` | `?cam=heli` | Initial camera. |
| `hour` | `?hour=19.5` | Time of day: dusk, night with street lamps, lit windows and headlights. |
| `traffic` | `?traffic=80` | Number of vehicles around you (default 45). |
| `cruise` | `?cruise=14` | Autopilot cruise speed cap in m/s. |
| `radius` | `?radius=900` | Tile streaming radius in metres. |
| `engine` | `?engine=js` | Use the JavaScript brain instead of the Rust/WebAssembly one. |
| `seed` | `?seed=7` | Deterministic traffic and pedestrians. |
| `lowres`, `noshadows` | `?lowres&noshadows` | For slower laptops. |
| `world`, `worldUrl` | `?world=new-delhi-core` | Load another compiled region. |
| `fleet` | `?fleet=https://fleet.example.org` | Where Contribute uploads recorded drives. |

## What's in the world

Everything is placed in local metres around Connaught Place (28.6315 N, 77.2167 E): x points east, y points south, z points up. This is the convention of the whole stack.

| Feature | Source | How it's built |
| --- | --- | --- |
| Roads | `highway=*` ways | Ribbons at the real width. Width comes from `lanes`, `lanes:forward` and `lanes:backward` × 3.2 m; where those tags are missing, a class default is used. Lane markings, a double yellow centre line on wide two-way roads, kerbs, and zebra crossings at `highway=crossing`. |
| Driving side | region setting | India drives on the left. The lane offset, signal placement and traffic all follow it. |
| Speed limits | `maxspeed` | Class defaults where untagged: motorway 100, trunk 70, primary 60, secondary 50, tertiary 40, residential 30 and service 20 km/h. |
| Flyovers | `bridge=yes`, `layer` | Deck at 6.8 m per layer on box piers every 28 m, with parapets. Ramps are graded at 5 % into the connecting roads. |
| Underpasses | `tunnel=yes` | 6 m below ground, with walls and a roof. The ground mesh is cut open above them. |
| Signals | `highway=traffic_signals` | Nodes within 45 m are grouped into one controller per junction. Each controller runs a two-phase plan: 24 s green, 3 s amber, 2 s all-red. Mid-block pedestrian signals cycle on their own. A near and a far signal head face each approach, on cantilever masts across wide roads. |
| Metro | `railway=subway / light_rail` and route relations | Elevated box-girder viaduct on piers, at grade, or in tunnel. Broad-gauge track with sleepers. Stations have name boards. Line colours come from the route relations. |
| Street lamps | `highway=street_lamp` | Mapped lamps plus procedural lamps every 30–35 m along lit and major roads. Their light pools are visible at night. |
| Buildings | `building=*` | Height from `height`, `building:levels` × 3.2 m, or a district-plausible default. Delhi-style facades with grilles and AC units, domes on places of worship, and rooftop water tanks. |
| Ground cover | parks, water, forests, drains | Triangulated areas, plus trees from OSM and procedural trees along avenues and in parks. |
| Bus stops | `highway=bus_stop` | Shelters |

## The car

[`dynamics.js`](../apps/web/sim/dynamics.js) models a 1.25 t front-wheel-drive compact with a 1.2 l petrol engine:

- **Chassis:** a dynamic single-track model with linear-then-saturating tyres and a friction circle, longitudinal load transfer and yaw inertia. At walking pace it blends into the kinematic model, so there is no singularity at standstill.
- **Powertrain:** a torque curve, a 5-speed automatic with shift logic and a torque converter, drag (CdA 0.66) and rolling resistance.
- **Brakes:** ABS keeps braking force within grip, and traction control limits wheelspin.
- **Road:** grade from the elevation of the road you are on, so flyover ramps slow you down and speed you up.
- **Fuel:** use is estimated from engine power through a BSFC map.

The autopilot does not drive the car directly. It outputs a steering angle and an acceleration request, and [`LongitudinalController`](../apps/web/sim/dynamics.js) turns the request into throttle and brake. That is how a real drive-by-wire integration works.

**Collisions**

- The parapet stops the car from leaving a flyover deck.
- Buildings stop the car when it is off the road.
- A collision with a vehicle or pedestrian stops the car, is counted in the trip stats and is written to the drive log as a `collision` event. Being hit while stationary is logged as a warning, not as your collision.

## Traffic

[`osm/traffic.js`](../apps/web/sim/osm/traffic.js) keeps about 45 vehicles within 70–480 m of you. The mix is roughly what you see in Delhi:

| Vehicle | Share |
| --- | --- |
| Cars | 40 % |
| CNG autos | 16 % |
| Motorbikes | 18 % (they drift within their lane) |
| SUVs | 12 % |
| Vans | 5 % |
| Buses | 6 % |
| Trucks | 3 % |

How they drive:

- They follow the road graph and keep left.
- They slow for curves (lateral acceleration is limited), follow with the Intelligent Driver Model, and stop at red and amber lights.
- Conflicts at junctions are resolved by a deterministic tie-break on vehicle id. Short gridlocks can happen, as in real Delhi traffic, and they clear by themselves.

Pedestrians walk on the footpaths of nearby roads. One can be sent into the road ahead of you with J.

## The rails

**Left rail: the vehicle**

- speed against the posted limit, with an over-limit warning
- rpm and gear
- throttle, brake and steering wheel angle
- the g-g (friction circle) diagram with a trail
- grade and deck level (ground, flyover or underpass)
- fuel rate and trip fuel
- heading, position as lat/lon and local x/y, and road name and class
- lanes and one-way

**Right rail: the autopilot**

- engaged state and reason, and the planner mode: CRUISE, FOLLOW, YIELD, STOP_SIGNAL, CAUTION, AEB, ARRIVING or ARRIVED
- target speed
- the lead vehicle: gap, time-to-collision and class
- the next signal: state, distance and countdown
- the next manoeuvre and the remaining distance
- four camera feeds with detection boxes
- the tracked object list
- the brain engine (Rust/WASM or JS) and its timing per tick
- the event log

The big map (M) shows:

- the loaded roads, with the base layer for the whole region
- Metro lines in their colours, and stations
- signals with their live state
- your route and destination
- the traffic and pedestrians around you
- the camera tracks and your car

## Build another city

```bash
# 1. add a region to tools/osm/regions.json (bbox, origin, spawn, drivingSide, default speeds)
# 2. download OSM data tile by tile (cached and resumable; uses public Overpass mirrors)
node tools/osm/fetch.mjs --region mumbai
# 3. compile it into a streamable world
node tools/osm/compile.mjs --region mumbai
# 4. drive it
open http://localhost:8080/apps/web/sim/delhi.html?world=mumbai
```

The fetcher splits the bounding box into 0.05° tiles, tries several Overpass mirrors and backs off when they are busy. You can stop and restart it; it resumes from where it stopped. The full Delhi NCT download is about 400 MB of raw JSON and takes 1–2 hours on the public mirrors. Compiling it takes about a minute.

**What the compiler does**

1. Splits roads at junctions into a routing graph.
2. Solves road elevation from the bridge, tunnel and layer tags, with graded ramps.
3. Clusters signals into junction controllers.
4. Places procedural lamps and trees.
5. Writes gzipped 512 m tiles. Coordinates inside them are delta-encoded decimetres.

[`tools/osm/compile.mjs`](../tools/osm/compile.mjs) documents the tile format at the top of the file.

**Edge cases it handles**

| Case | What happens |
| --- | --- |
| A road crosses a tile edge | It is split at the edge with shared seam points, so there are no cracks. |
| A bridge ends on a pinned ground node | The bridge slopes within itself. |
| A tunnel under a park | A hole is cut in the ground mesh above it. |
| A colour tag like `black;orange` | The first token is used. |
| A building with no height | A height is picked from the footprint area and the district. |
| Several signal nodes around one junction | They become one controller. |
| Duplicate stations from platform, entrance and stop nodes | Names are normalised ("Rajiv Chowk Metro Station" = "Rajiv Chowk"); same-named stations within 450 m, and unnamed ones within 120 m, merge at their centroid. |
| Missing `maxspeed` | The class default is used. |

## Map data licence

Map data © OpenStreetMap contributors, available under the [Open Database License (ODbL) 1.0](https://www.openstreetmap.org/copyright). The compiled world in `apps/web/sim/worlds/` is a derived database under the same licence, and the simulator shows the attribution on screen. The TALOS code itself is MIT.
