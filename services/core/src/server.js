import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { parseMessage, encodeMessage } from '@talos/protocol';
import { loadConfig } from './config.js';
import { createLogger } from './log.js';
import { SensorHub } from './sensors.js';
import { createPerception } from './perception.js';
import { Localization } from './localization.js';
import { Router } from './routing.js';
import { FleetClient } from './fleet-client.js';
import { Brain } from './brain.js';
import { createVehicle } from './vehicles/index.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const STATIC_DIRS = ['apps/web', 'packages/autopilot/src', 'packages/brain/src', 'packages/brain/wasm', 'packages/protocol/src', 'packages/datalog/src'];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.md': 'text/markdown; charset=utf-8',
};

/**
 * Create a TALOS Core instance.
 *   HTTP  : web apps (landing, simulator, camera node, driver app) + REST API
 *   WS    : /ws/sensor  any camera / IMU / GNSS source
 *           /ws/sim     the 3D simulator (vehicle + virtual sensors)
 *           /ws/viewer  driver app & dashboards (status, thumbnails, commands)
 */
export async function createCore(overrides = {}) {
  const config = { ...loadConfig(), ...overrides };
  const log = createLogger(config.log, 'core');
  const viewers = new Set();
  const broadcast = (msg) => {
    const text = JSON.stringify(msg);
    for (const v of viewers) if (v.readyState === 1 && v.bufferedAmount < 512 * 1024) v.send(text);
  };

  const perception = createPerception(config, log.child('perception'));
  const localization = new Localization();
  const router = new Router({ osrmUrl: config.osrmUrl, log: log.child('routing') });
  const vehicle = createVehicle(config.vehicle, log.child('vehicle'));
  const fleet = new FleetClient({ url: config.fleetUrl, token: config.fleetToken, log: log.child('fleet'), vehicleId: overrides.vehicleId ?? `talos-${process.pid}` });
  let brain;
  const hub = new SensorHub({
    bandwidthKbps: config.bandwidthKbps,
    log: log.child('sensors'),
    onFrame: (sensor, frame) => {
      perception.submit(sensor, frame);
      forwardFrame(sensor);
    },
    onSample: (sensor, kind, sample) => {
      if (kind === 3) localization.fromGnss(sample);
    },
    onChange: () => brain?.syncCameras(),
  });
  brain = new Brain({ hub, localization, router, vehicle, fleet, log: log.child('brain'), controlHz: config.controlHz, sensorTimeoutMs: config.sensorTimeoutMs, engine: config.brainEngine, broadcast });

  // ------------------------------------------------------------------ viewers
  const lastForward = new Map();
  function forwardFrame(sensor) {
    if (!viewers.size) return;
    const now = Date.now();
    if (now - (lastForward.get(sensor.id) ?? 0) < 150) return; // ≤ ~7 fps per camera to dashboards
    lastForward.set(sensor.id, now);
    const header = Buffer.from(JSON.stringify({ sensor: sensor.id }) + '\n');
    const packet = Buffer.concat([Buffer.from([header.length >> 8, header.length & 255]), header, Buffer.from(sensor.latest)]);
    for (const v of viewers) {
      if (v.readyState !== 1) continue;
      if (v.bufferedAmount > 1024 * 1024) {
        sensor.stats.dropped++;
        continue; // slow viewer: drop, never queue
      }
      v.send(packet, { binary: true });
    }
  }

  const status = () => ({
    type: 'status',
    t: Date.now(),
    vehicle: { adapter: vehicle.name, connected: vehicle.connected },
    localization: localization.snapshot(),
    sensors: hub.snapshot(),
    perception: perception.stats(),
    fleet: fleet.stats(),
    bandwidthKbps: config.bandwidthKbps,
    ...geoTracks(brain.snapshot()),
  });
  // tracks in lat/lon so map apps can draw what TALOS perceives
  function geoTracks(snap) {
    const proj = localization.projection;
    if (proj) snap.tracks = snap.tracks.map((t) => ({ ...t, ...proj.toLatLon(t.x, t.y) }));
    return snap;
  }
  const statusTimer = setInterval(() => viewers.size && broadcast(status()), 250);
  statusTimer.unref?.();

  // ------------------------------------------------------------------ commands (shared by REST + WS)
  async function command(msg) {
    switch (msg.type) {
      case 'destination': {
        const dest = msg.lat !== undefined ? { lat: Number(msg.lat), lon: Number(msg.lon) } : { x: Number(msg.x), y: Number(msg.y) };
        const r = await brain.setDestination(dest);
        broadcast({ type: 'route', geometry: r.geometry, lengthM: r.lengthM });
        return { ok: true, lengthM: Math.round(r.lengthM) };
      }
      case 'engage':
        return msg.on === false ? (brain.disengage(msg.reason ?? 'driver request'), { ok: true }) : brain.engage();
      case 'override':
        brain.override(msg.kind ?? 'driver input');
        return { ok: true };
      case 'event':
        return { ok: true, report: brain.reportHazard(msg) };
      case 'ping':
        return { type: 'pong', t: Date.now() };
      default:
        return { ok: false, reason: `unknown command ${msg.type}` };
    }
  }

  // ------------------------------------------------------------------ HTTP
  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'content-type, authorization');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    try {
      if (url.pathname === '/api/status') return json(res, 200, status());
      if (url.pathname === '/api/health') return json(res, 200, { ok: true, uptime: process.uptime() });
      if (url.pathname === '/api/destination' && req.method === 'POST') return json(res, 200, await command({ type: 'destination', ...(await body(req)) }));
      if (url.pathname === '/api/engage' && req.method === 'POST') return json(res, 200, await command({ type: 'engage', ...(await body(req)) }));
      if (url.pathname === '/api/report' && req.method === 'POST') return json(res, 200, await command({ type: 'event', ...(await body(req)) }));
      if (url.pathname === '/api/hazards') {
        const bbox = url.searchParams.get('bbox')?.split(',').map(Number);
        return json(res, 200, { hazards: await fleet.hazards(bbox).catch(() => []) });
      }
      if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'not found' });
      return serveStatic(url.pathname, res, config.staticRoot ?? REPO_ROOT);
    } catch (err) {
      return json(res, 400, { ok: false, error: err.message });
    }
  }

  const server = config.tlsCert && config.tlsKey
    ? https.createServer({ cert: fs.readFileSync(config.tlsCert), key: fs.readFileSync(config.tlsKey) }, handle)
    : http.createServer(handle);

  // ------------------------------------------------------------------ WebSockets
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    const { pathname } = new URL(req.url, 'http://x');
    if (!['/ws/sensor', '/ws/sim', '/ws/viewer'].includes(pathname)) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req, pathname));
  });

  wss.on('connection', (ws, req, pathname) => {
    ws.isAlive = true;
    ws.on('pong', () => (ws.isAlive = true));
    if (pathname === '/ws/sensor') return onSensor(ws);
    if (pathname === '/ws/sim') return onSim(ws);
    return onViewer(ws);
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 5000);
  heartbeat.unref?.();

  function onSensor(ws) {
    let sensor = null;
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        if (sensor) hub.ingest(sensor, data);
        return;
      }
      const msg = parseMessage(data.toString());
      if (!msg) return;
      if (msg.type === 'hello' && !sensor) {
        sensor = hub.register(ws, msg);
        ws.send(encodeMessage('hello', { id: sensor.id, config: sensor.config }));
      } else if (msg.type === 'ping') ws.send(encodeMessage('pong', { echo: msg.t }));
    });
    ws.on('close', () => sensor && hub.unregister(sensor.id));
  }

  function onSim(ws) {
    let cameras = [];
    let videoFor = null; // camera named by the last `video` message
    vehicle.attach?.(ws);
    log.info('simulator connected');
    ws.on('message', async (data, isBinary) => {
      if (isBinary) {
        // video from a virtual camera (for dashboards / recording); older simulators send front only
        const cam = cameras.find((c) => c.id === videoFor) ?? cameras.find((c) => c.position === 'front');
        videoFor = null;
        if (cam) hub.ingest(cam, data);
        return;
      }
      const msg = parseMessage(data.toString());
      if (!msg) return;
      if (msg.type === 'hello') {
        if (msg.geo) localization.setAnchor(msg.geo.lat0, msg.geo.lon0);
        if (msg.graph) router.setGraph(msg.graph);
        // virtual cameras register like real ones (source "sim"), detections arrive with sim_state
        for (const c of cameras) hub.unregister(c.id);
        cameras = (msg.cameras ?? []).map((c) => hub.register(ws, { ...c, source: 'sim', kinds: ['camera'], onDeviceDetection: true }));
        ws.send(encodeMessage('hello', { ok: true, vehicle: vehicle.name, cameras: cameras.map((c) => c.id) }));
      } else if (msg.type === 'video') {
        videoFor = cameras.find((c) => c.id === msg.camera || c.position === msg.camera)?.id ?? null;
      } else if (msg.type === 'sim_state') {
        localization.fromSim(msg.pose, msg.speed);
        const now = Date.now();
        for (const c of cameras) {
          const dets = msg.detections?.[c.id];
          if (!dets) continue;
          c.stats.lastFrameAt = now;
          c.stats.frames++;
          c.window.frames++;
          c.detections = { t: now, list: dets };
        }
        if (msg.override) brain.override(msg.override);
      } else if (msg.type === 'ping') {
        ws.send(encodeMessage('pong', { echo: msg.t }));
      } else {
        try {
          const r = await command(msg);
          ws.send(encodeMessage('event', { reply: msg.type, ...r }));
        } catch (err) {
          ws.send(encodeMessage('event', { reply: msg.type, ok: false, reason: err.message }));
        }
      }
    });
    ws.on('close', () => {
      log.info('simulator disconnected');
      vehicle.detach?.(ws);
      for (const c of cameras) hub.unregister(c.id);
      if (localization.source === 'sim') localization.source = null;
    });
  }

  function onViewer(ws) {
    viewers.add(ws);
    ws.send(JSON.stringify(status()));
    ws.on('message', async (data, isBinary) => {
      if (isBinary) return;
      const msg = parseMessage(data.toString());
      if (!msg) return;
      try {
        const r = await command(msg);
        ws.send(JSON.stringify({ type: 'reply', for: msg.type, ...r }));
      } catch (err) {
        ws.send(JSON.stringify({ type: 'reply', for: msg.type, ok: false, reason: err.message }));
      }
    });
    ws.on('close', () => viewers.delete(ws));
  }

  await new Promise((resolve) => server.listen(config.port, config.host, resolve));
  const port = server.address().port;
  const scheme = config.tlsCert ? 'https' : 'http';
  log.info(`TALOS Core listening on ${scheme}://localhost:${port}  (vehicle=${vehicle.name}, brain=${brain.engine}, perception=${perception.name}, budget=${config.bandwidthKbps} kbps)`);

  return {
    port,
    config,
    hub,
    brain,
    localization,
    async close() {
      clearInterval(statusTimer);
      clearInterval(heartbeat);
      brain.close();
      hub.close();
      fleet.close();
      for (const ws of wss.clients) ws.terminate();
      await new Promise((r) => server.close(r));
    },
  };
}

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 64 * 1024) throw new Error('body too large');
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString() || '{}';
  return JSON.parse(text);
}

function serveStatic(pathname, res, root) {
  if (pathname === '/' || pathname === '') {
    res.writeHead(302, { location: '/apps/web/' });
    return res.end();
  }
  let rel = decodeURIComponent(pathname).replace(/^\/+/, '');
  if (!STATIC_DIRS.some((d) => rel === d || rel.startsWith(`${d}/`))) return json(res, 404, { error: 'not found' });
  let file = path.resolve(root, rel);
  if (!file.startsWith(path.resolve(root) + path.sep)) return json(res, 403, { error: 'forbidden' });
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
    if (!pathname.endsWith('/')) {
      res.writeHead(301, { location: `${pathname}/` });
      return res.end();
    }
    file = path.join(file, 'index.html');
  }
  fs.readFile(file, (err, data) => {
    if (err) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  });
}
