import http from 'node:http';
import { Store } from './store.js';
import { Contributions } from './contributions.js';

/**
 * TALOS Fleet — the "master server".
 *
 *   POST /v1/reports            ride summaries + hazard reports from vehicles (Bearer token)
 *   GET  /v1/hazards?bbox=w,s,e,n  shared hazard map, used by vehicles to plan future rides
 *   GET  /v1/rides?limit=50      recent rides (for dashboards / training data selection)
 *   GET  /v1/stats              fleet KPIs (km, engaged km, km per disengagement…)
 *
 *   POST /v1/contributions      a drive log (.talos.zip body) from a volunteer, the app or the simulator
 *   GET  /v1/contributions      recent contributions (summaries: no coordinates)
 *   GET  /v1/contributions/stats   hours, km and frames contributed, by source and grade
 *   GET  /v1/contributions/:id  quality / calibration report for one upload
 */
export async function createFleet({
  port = 8090,
  host = '0.0.0.0',
  token = 'dev-token',
  contribToken = null, // null: anyone may contribute (rate-limited per IP); set it to require a token
  maxUploadMB = 512,
  uploadsPerHour = 30,
  dataDir = null,
  log = console,
} = {}) {
  const store = new Store(dataDir);
  const contributions = new Contributions(dataDir, { maxBytes: maxUploadMB * 2 ** 20, perHour: uploadsPerHour });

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
      if (url.pathname === '/v1/contributions' && req.method === 'POST') {
        if (contribToken && req.headers.authorization !== `Bearer ${contribToken}`) return send(res, 401, { error: 'unauthorized' });
        const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
        if (!contributions.allow(ip)) return send(res, 429, { error: `rate limit: ${uploadsPerHour} uploads per hour` });
        const type = (req.headers['content-type'] ?? '').split(';')[0];
        if (!['application/zip', 'application/octet-stream', 'application/x-zip-compressed'].includes(type)) return send(res, 415, { error: 'send the .talos.zip as the request body with content-type application/zip' });
        const declared = Number(req.headers['content-length'] ?? 0);
        if (declared > maxUploadMB * 2 ** 20) return send(res, 413, { error: `upload larger than ${maxUploadMB} MB: split the drive into chunks` });
        const bytes = await readBody(req, maxUploadMB * 2 ** 20);
        const out = await contributions.ingest(bytes);
        return send(res, out.status, out.body);
      }
      if (url.pathname === '/v1/contributions' && req.method === 'GET') {
        const limit = Math.min(500, Number(url.searchParams.get('limit') ?? 50));
        return send(res, 200, { contributions: contributions.list.slice(-limit).reverse() });
      }
      if (url.pathname === '/v1/contributions/stats') return send(res, 200, contributions.stats());
      if (url.pathname.startsWith('/v1/contributions/') && req.method === 'GET') {
        const r = contributions.report(decodeURIComponent(url.pathname.slice('/v1/contributions/'.length)));
        return r ? send(res, 200, r) : send(res, 404, { error: 'no such contribution' });
      }
      if (url.pathname === '/v1/stats') return send(res, 200, { ...store.stats(), contributions: contributions.stats() });
      if (url.pathname === '/' || url.pathname === '/health') return send(res, 200, { service: 'talos-fleet', ok: true, ...store.stats() });
      return send(res, 404, { error: 'not found' });
    } catch (err) {
      if (err.status) return send(res, err.status, { error: err.message });
      return send(res, 400, { error: err.message });
    }
  });

  await new Promise((r) => server.listen(port, host, r));
  const actual = server.address().port;
  log.info?.(`TALOS Fleet listening on http://localhost:${actual}${dataDir ? ` (data: ${dataDir})` : ' (in-memory)'}`);
  return { port: actual, store, contributions, close: () => new Promise((r) => server.close(r)) };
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

async function readBody(req, max) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > max) throw Object.assign(new Error(`upload larger than ${Math.round(max / 2 ** 20)} MB`), { status: 413 });
    chunks.push(c);
  }
  return new Uint8Array(Buffer.concat(chunks));
}
