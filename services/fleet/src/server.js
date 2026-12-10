import http from 'node:http';
import { Store } from './store.js';

/**
 * TALOS Fleet — the "master server".
 *
 *   POST /v1/reports            ride summaries + hazard reports from vehicles (Bearer token)
 *   GET  /v1/hazards?bbox=w,s,e,n  shared hazard map, used by vehicles to plan future rides
 *   GET  /v1/rides?limit=50      recent rides (for dashboards / training data selection)
 *   GET  /v1/stats              fleet KPIs (km, engaged km, km per disengagement…)
 */
export async function createFleet({ port = 8090, host = '0.0.0.0', token = 'dev-token', dataDir = null, log = console } = {}) {
  const store = new Store(dataDir);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'content-type, authorization');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    try {
      if (url.pathname === '/v1/reports' && req.method === 'POST') {
        if (token && req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { error: 'unauthorized' });
        const report = await readJson(req);
        const problem = validate(report);
        if (problem) return send(res, 422, { error: problem });
        const rec = store.add(report);
        return send(res, 201, { ok: true, receivedAt: rec.receivedAt });
      }
      if (url.pathname === '/v1/hazards' && req.method === 'GET') {
        const bbox = url.searchParams.get('bbox')?.split(',').map(Number);
        return send(res, 200, { hazards: store.queryHazards({ bbox: bbox?.length === 4 && bbox.every(Number.isFinite) ? bbox : null }) });
      }
      if (url.pathname === '/v1/rides' && req.method === 'GET') {
        const limit = Math.min(500, Number(url.searchParams.get('limit') ?? 50));
        return send(res, 200, { rides: store.rides.slice(-limit).reverse() });
      }
      if (url.pathname === '/v1/stats') return send(res, 200, store.stats());
      if (url.pathname === '/' || url.pathname === '/health') return send(res, 200, { service: 'talos-fleet', ok: true, ...store.stats() });
      return send(res, 404, { error: 'not found' });
    } catch (err) {
      return send(res, 400, { error: err.message });
    }
  });

  await new Promise((r) => server.listen(port, host, r));
  const actual = server.address().port;
  log.info?.(`TALOS Fleet listening on http://localhost:${actual}${dataDir ? ` (data: ${dataDir})` : ' (in-memory)'}`);
  return { port: actual, store, close: () => new Promise((r) => server.close(r)) };
}

function validate(r) {
  if (!r || typeof r !== 'object') return 'body must be an object';
  if (!['ride', 'hazard'].includes(r.kind)) return 'kind must be "ride" or "hazard"';
  const okLL = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
  if (r.kind === 'hazard' && !okLL(r.at)) return 'hazard needs at: {lat, lon}';
  if (r.kind === 'ride' && !Number.isFinite(r.distanceM)) return 'ride needs distanceM';
  return null;
}

function send(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 256 * 1024) throw new Error('body too large');
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || '{}');
}
