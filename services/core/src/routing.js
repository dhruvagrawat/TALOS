import { Path, RoadGraph } from '@talos/autopilot';

/**
 * Routing:
 *  - if the vehicle supplied a road graph (the simulator does), route with A* and
 *    build lane-level paths with stop lines
 *  - otherwise ask an OSRM server (OpenStreetMap data) for a route and convert
 *    its geometry into the local metric frame
 */
export class Router {
  constructor({ osrmUrl, log }) {
    this.osrmUrl = osrmUrl.replace(/\/$/, '');
    this.log = log;
    this.graph = null;
  }

  setGraph(json) {
    this.graph = json ? RoadGraph.fromJSON(json) : null;
  }

  /** Route on the local graph from a pose to a target point, both in local metres. */
  routeLocal(pose, target, { laneOffset = 1.75 } = {}) {
    if (!this.graph) return null;
    const route = this.graph.routeFromPose(pose, target);
    return route && route.length >= 2 ? this.graph.buildLanePath(route, { laneOffset }) : null;
  }

  /** Route with OSRM between lat/lon points. Returns {path, geometry, distance, duration}. */
  async routeOsrm(fromLatLon, toLatLon, projection) {
    const url = `${this.osrmUrl}/route/v1/driving/${fromLatLon.lon},${fromLatLon.lat};${toLatLon.lon},${toLatLon.lat}?overview=full&geometries=geojson&steps=false`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'talos-core/0.1' } });
    if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
    const body = await res.json();
    const r = body.routes?.[0];
    if (!r) throw new Error('no route found');
    const coords = r.geometry.coordinates; // [lon, lat]
    const pts = coords.map(([lon, lat]) => projection.toLocal(lat, lon));
    const path = new Path(pts);
    path.speedLimitAt = () => 13.9;
    return { path, geometry: coords.map(([lon, lat]) => [lat, lon]), distance: r.distance, duration: r.duration };
  }
}
