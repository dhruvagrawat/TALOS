# Tutorial 10: Build your own city from OpenStreetMap

> **Time:** 20 minutes for a neighbourhood. A whole city takes 1–2 hours to download (unattended) and about a minute to compile · **You need:** Node 20+ and internet · **You'll learn:** how the OSM pipeline turns map data into a drivable, to-scale 3D world.

The Delhi simulator isn't hand-modelled: every road, flyover, signal, metro line and building comes from OpenStreetMap, compiled by `tools/osm`. The same pipeline builds any place on Earth. Here we build Bandra in Mumbai. The output below is from a real run.

<img src="../media/bigmap.gif" alt="The big map of the compiled world" width="800" />

## 1. Define the region

Add an entry to [`tools/osm/regions.json`](../../tools/osm/regions.json):

```json
"bandra": {
  "name": "Bandra, Mumbai",
  "description": "Bandra West: a dense test area",
  "bbox": [19.055, 72.825, 19.070, 72.840],
  "fetchStep": 0.05,
  "origin": [19.0625, 72.8325],
  "spawn": { "name": "Bandra", "lat": 19.0625, "lon": 72.8325 },
  "drivingSide": "left",
  "country": "IN",
  "defaultSpeedKmh": { "motorway": 100, "trunk": 70, "primary": 60, "secondary": 50, "tertiary": 40, "residential": 30, "service": 20 }
}
```

| Field | Meaning |
| --- | --- |
| `bbox` | south, west, north, east in degrees. Find it on [openstreetmap.org](https://www.openstreetmap.org) → Export → "Manually select a different area" |
| `origin` | The point that becomes (0, 0) in the world's metres. Pick the centre |
| `spawn` | Where the car starts. Snapped to the nearest drivable road |
| `drivingSide` | `left` (India, UK, Japan…) or `right` |
| `defaultSpeedKmh` | Speed limits for roads with no `maxspeed` tag, by road class |

## 2. Download

```bash
node tools/osm/fetch.mjs --region bandra
```

```
tile 19.055,72.825,19.07,72.84: overpass-api.de failed (HTTP 504 …); trying the next mirror
tile 19.055,72.825,19.07,72.84: 2.1 MB, 3042 elements in 27 s via maps.mail.ru
done
```

The fetcher splits the box into 0.05° tiles and asks several public Overpass mirrors, moving to the next when one is busy (504s are normal). Tiles are cached in `.osm-cache/bandra/`, so you can stop and restart at any time. Use your own mirror with `OVERPASS_URLS=https://…/api/interpreter`.

## 3. Compile

```bash
node tools/osm/compile.mjs --region bandra
```

```
roads: 799 ways (382 routable, 0 bridges, 1 tunnels)
graph: 810 nodes / 1011 edges in the main component (dropped 48 nodes in 8 islands)
street lamps: 0 mapped in OSM + 1291 placed along lit/major roads every 30–35 m
buildings: 1985
wrote 29 tiles (0.1 MB), graph 0.0 MB, base 0.0 MB → apps/web/sim/worlds/bandra
```

The compiler:

1. splits roads at junctions into a routing graph, and drops disconnected islands;
2. solves elevations from `bridge`, `tunnel` and `layer` tags, with graded ramps for flyovers;
3. groups signal nodes into one controller per junction;
4. places street lamps (OSM maps few) and trees along lit and major roads;
5. writes gzipped 512 m tiles, which the simulator streams around the car.

## 4. Drive it

```bash
npm run serve:web
```

Open <http://localhost:5173/apps/web/sim/delhi.html?world=bandra>.

Everything works as in tutorial 1: the autopilot, the telemetry panels, recording. The ML gym can train on it too:

```bash
talos-ml eval expert --world ../apps/web/sim/worlds/bandra/graph.json.gz --episodes 20
```

## Check it worked

- The simulator's top bar shows a Bandra road name, for example "24th Road".
- The minimap shows your region's streets.
- `ls apps/web/sim/worlds/bandra/tiles | wc -l` matches the tile count the compiler printed.

## Sharing a city

A compiled world is a derived database under OpenStreetMap's licence (ODbL 1.0). The simulator shows the attribution on screen; keep it if you publish the world. To add a city to the project, open a pull request with the `regions.json` entry. Small regions can include the compiled files; for large ones, the maintainers compile them.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Every mirror fails | Overpass has busy hours: wait and re-run (finished tiles are kept), or set `OVERPASS_URLS` |
| "unknown region" | The name must match a key in `regions.json` |
| The car spawns somewhere odd | Move `spawn` closer to a main road |
| Very few roads routable | Your bbox cuts the network into islands: make it a bit larger |
| Wrong side of the road | Set `drivingSide` and re-compile |

**Next:** [Tutorial 11](11-vehicle-adapter.md): how TALOS would talk to a real car.
