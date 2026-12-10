# Fleet server ("master server")

`services/fleet` collects what every TALOS vehicle learns and gives it back to every other vehicle.

```mermaid
sequenceDiagram
  participant Car as TALOS Core (vehicle)
  participant Fleet as TALOS Fleet
  participant ML as ml/ (training, ride memory)
  Car->>Fleet: POST /v1/reports  {kind:"ride", distance, disengagements, hard-brake events…}
  Car->>Fleet: POST /v1/reports  {kind:"hazard", type:"pothole", at:{lat,lon}}
  Fleet-->>Fleet: cluster hazards (~50 m), score confidence
  Car->>Fleet: GET /v1/hazards?bbox=…   (route planning, driver app map)
  ML->>Fleet: GET /v1/rides  (scenario mining, retrieval, dataset selection)
```

## API

All responses are JSON. Write endpoints need `Authorization: Bearer $FLEET_TOKEN`.

| Method & path | Description |
| --- | --- |
| `POST /v1/reports` | Ingest a `ride` or `hazard` report |
| `GET /v1/hazards?bbox=w,s,e,n` | Clustered hazards with `count`, `vehicles`, `confidence`, `lastSeen` |
| `GET /v1/rides?limit=50` | Most recent rides |
| `GET /v1/stats` | Fleet KPIs: rides, vehicles, km, autonomous km, disengagements, **km per disengagement** |
| `GET /health` | Liveness + stats |

### Ride report (sent by Core when a ride ends)
```json
{
  "kind": "ride", "id": "ride-mxh6nkyv", "vehicleId": "talos-4242",
  "startedAt": 1765350000000, "endedAt": 1765350420000, "durationS": 420,
  "distanceM": 3150, "engagedM": 3010, "maxSpeed": 13.9,
  "modeTime": { "CRUISE": 210.5, "FOLLOW": 92.1, "STOP_SIGNAL": 61.0, "YIELD": 8.2 },
  "disengagements": [{ "t": 1765350300000, "reason": "override: steering wheel", "at": { "lat": 37.77, "lon": -122.41 } }],
  "events": [{ "type": "hard-brake", "at": { "lat": 37.78, "lon": -122.41 }, "detail": { "cls": "person", "ttc": 1.2 } }],
  "from": { "lat": 37.7749, "lon": -122.4194 }, "to": { "lat": 37.781, "lon": -122.409 },
  "sensors": [{ "id": "front-1", "source": "phone", "position": "front", "fps": 30 }],
  "localization": "gnss"
}
```

### Hazard clustering
Reports of the same type within a ~50 m grid cell merge into one hazard. Confidence = `min(1, 0.35 + 0.25·independent_vehicles + 0.05·reports) · e^(−age_days/10)` — corroboration raises it, time decays it. Hard-brake events and disengagements are automatically turned into hazards, so places where TALOS struggles become visible to every car.

## Storage & scaling

The reference implementation is an append-only JSONL log (`data/fleet/reports.jsonl`) with in-memory indexes rebuilt on start — enough for development and small fleets. For production, keep the HTTP API and move storage to PostgreSQL + PostGIS:

```sql
create table rides (
  id text primary key, vehicle_id text not null, started_at timestamptz, ended_at timestamptz,
  distance_m int, engaged_m int, max_speed real, mode_time jsonb, sensors jsonb, report jsonb not null
);
create table hazards (
  id bigserial primary key, type text not null, geom geography(point) not null,
  reported_at timestamptz not null, vehicle_id text, note text, ride_id text references rides(id)
);
create index on hazards using gist (geom);
```

## Ride memory (retrieval)

`ml/rag/ride_memory.py` turns reports into short scenario cards and retrieves the relevant ones by text and/or location (BM25 + geofilter, no GPU):

```bash
python ml/rag/ride_memory.py "hard-brake pedestrian" --near 37.7749,-122.4194 --radius 300
```

These cards are the context for future LLM co-pilots ("what usually happens at this intersection at school time?") and for mining training scenarios. See [`ml/README.md`](../ml/README.md).

## Privacy

Reports contain positions and timestamps — treat them as personal data. Images are **not** uploaded by default. Recommended for deployments: per-vehicle tokens, TLS, retention limits, and coarsening of ride start/end points.
