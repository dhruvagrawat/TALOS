import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createCore } from '../src/server.js';
import { createAccess } from '../src/access.js';

/** resolves 'open' or the HTTP status the upgrade was refused with */
const connect = (url, headers = {}) =>
  new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    ws.once('open', () => {
      ws.close();
      resolve('open');
    });
    ws.once('unexpected-response', (_req, res) => resolve(res.statusCode));
    ws.once('error', () => resolve('error'));
  });

test('origin rules: same host, loopback, the official site and configured origins only', () => {
  const a = createAccess({ allowedOrigins: ['https://fork.example.org/'] });
  assert.equal(a.originAllowed(undefined, 'x:8080'), true, 'native clients send no Origin');
  assert.equal(a.originAllowed('http://192.168.1.20:8080', '192.168.1.20:8080'), true, 'pages Core serves itself');
  assert.equal(a.originAllowed('http://localhost:5173', 'localhost:8080'), true);
  assert.equal(a.originAllowed('http://127.0.0.1:4173', 'localhost:8080'), true);
  assert.equal(a.originAllowed('https://talos.dhruvagrawat.com', 'localhost:8080'), true);
  assert.equal(a.originAllowed('https://fork.example.org', 'localhost:8080'), true);
  assert.equal(a.originAllowed('https://evil.example', 'localhost:8080'), false);
  assert.equal(a.originAllowed('null', 'localhost:8080'), false, 'sandboxed frames and file:// pages');
  assert.equal(a.originAllowed('https://localhost.evil.example', 'localhost:8080'), false);
});

test('a web page on another site cannot drive the car', async () => {
  const core = await createCore({ port: 0, host: '127.0.0.1', log: 'silent', vehicle: 'dryrun', fleetUrl: '', token: '', allowedOrigins: [] });
  const base = `127.0.0.1:${core.port}`;
  try {
    for (const path of ['/ws/viewer', '/ws/sim', '/ws/sensor']) {
      assert.equal(await connect(`ws://${base}${path}`, { origin: 'https://evil.example' }), 403, `${path} from another site`);
      assert.equal(await connect(`ws://${base}${path}`, { origin: `http://${base}` }), 'open', `${path} from Core's own pages`);
      assert.equal(await connect(`ws://${base}${path}`), 'open', `${path} from a native client`);
    }
    const pre = await fetch(`http://${base}/api/engage`, { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
    assert.equal(pre.status, 403);
    assert.equal(pre.headers.get('access-control-allow-origin'), null);
    const post = await fetch(`http://${base}/api/engage`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'text/plain' }, body: '{}' });
    assert.equal(post.status, 403, 'even a "simple" request that skips the preflight is refused');
    const ok = await fetch(`http://${base}/api/status`, { headers: { origin: 'http://localhost:5173' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  } finally {
    await core.close();
  }
});

test('with TALOS_TOKEN set, every control path needs the token', async () => {
  const core = await createCore({ port: 0, host: '127.0.0.1', log: 'silent', vehicle: 'dryrun', fleetUrl: '', token: 's3cret-token', allowedOrigins: [] });
  const base = `127.0.0.1:${core.port}`;
  try {
    assert.equal(await connect(`ws://${base}/ws/viewer`), 401);
    assert.equal(await connect(`ws://${base}/ws/viewer?token=wrong-token!`), 401);
    assert.equal(await connect(`ws://${base}/ws/viewer?token=s3cret-token`), 'open');
    assert.equal(await connect(`ws://${base}/ws/sensor`, { authorization: 'Bearer s3cret-token' }), 'open');
    assert.equal((await fetch(`http://${base}/api/status`)).status, 401);
    assert.equal((await fetch(`http://${base}/api/engage`, { method: 'POST', body: '{}' })).status, 401);
    assert.equal((await fetch(`http://${base}/api/status`, { headers: { authorization: 'Bearer s3cret-token' } })).status, 200);
    const health = await (await fetch(`http://${base}/api/health`)).json();
    assert.equal(health.tokenRequired, true, 'health stays open so clients can tell they need a token');
    assert.equal((await fetch(`http://${base}/apps/web/`)).status, 200, 'the web apps themselves are public');
  } finally {
    await core.close();
  }
});

test('a sensor cannot smuggle markup or junk numbers into what dashboards render', async () => {
  const { SensorHub } = await import('../src/sensors.js');
  const quiet = { info() {}, warn() {}, debug() {}, error() {} };
  const hub = new SensorHub({ bandwidthKbps: 3000, log: quiet, onFrame() {}, onSample() {}, onChange() {} });
  const ws = { readyState: 1, send() {} };
  try {
    const s = hub.register(ws, { id: '<img src=x onerror=alert(1)>', kinds: ['<img src=x onerror=alert(1)>', 'gnss', 'gnss'], mount: { z: '<b>', yaw: 12, evil: 1 }, priority: 'high' });
    assert.match(s.id, /^[\w.-]+$/);
    assert.deepEqual(s.kinds, ['gnss']);
    assert.equal(s.mount.yaw, 12);
    assert.equal(typeof s.mount.z, 'number');
    assert.equal('evil' in s.mount, false);
    assert.ok(Number.isFinite(s.priority));
    assert.deepEqual(hub.register(ws, { kinds: 'camera' }).kinds, ['camera']);
  } finally {
    hub.close();
  }
});

test('request bodies cannot change the command, and bad input is refused before the planner', async () => {
  const core = await createCore({ port: 0, host: '127.0.0.1', log: 'silent', vehicle: 'dryrun', fleetUrl: '', token: '', allowedOrigins: [] });
  const base = `http://127.0.0.1:${core.port}`;
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  try {
    const engaged = [];
    core.brain.engage = () => (engaged.push(true), { ok: true });
    const r = await (await post('/api/report', JSON.stringify({ type: 'engage', hazard: 'pothole', at: { lat: 28.6, lon: 77.2 } }))).json();
    assert.equal(engaged.length, 0, 'a hazard report must never engage');
    assert.equal(r.ok, true);
    for (const body of ['{"lat":"abc","lon":77}', '{"lat":95,"lon":77}', '{}', 'not json', '[1,2]']) {
      const res = await post('/api/destination', body);
      assert.equal(res.status, 400, body);
      assert.match((await res.json()).error, /destination needs|body must be/);
    }
    assert.equal((await fetch(`${base}/api/hazards?bbox=a,b`)).status, 200);
  } finally {
    await core.close();
  }
});
