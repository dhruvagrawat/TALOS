import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toBase64 } from '../src/lib/base64.ts';
import { normalizeCoreUrl, toLatLonList } from '../src/lib/core.ts';

test('core address: what people actually type', () => {
  assert.deepEqual(normalizeCoreUrl('192.168.1.20'), { ws: 'ws://192.168.1.20:8080/ws/viewer', http: 'http://192.168.1.20:8080', token: '' });
  assert.deepEqual(normalizeCoreUrl(' 192.168.1.20:9000 '), { ws: 'ws://192.168.1.20:9000/ws/viewer', http: 'http://192.168.1.20:9000', token: '' });
  assert.deepEqual(normalizeCoreUrl('http://talos.local:8080/'), { ws: 'ws://talos.local:8080/ws/viewer', http: 'http://talos.local:8080', token: '' });
  assert.deepEqual(normalizeCoreUrl('ws://10.0.0.2:8080/ws/viewer'), { ws: 'ws://10.0.0.2:8080/ws/viewer', http: 'http://10.0.0.2:8080', token: '' });
  assert.deepEqual(normalizeCoreUrl('https://car.example.org'), { ws: 'wss://car.example.org/ws/viewer', http: 'https://car.example.org', token: '' });
  assert.deepEqual(normalizeCoreUrl('192.168.1.20:8080?token=a b'), { ws: 'ws://192.168.1.20:8080/ws/viewer?token=a%20b', http: 'http://192.168.1.20:8080', token: 'a b' });
  assert.equal(normalizeCoreUrl(''), null);
  assert.equal(normalizeCoreUrl('   '), null);
  assert.equal(normalizeCoreUrl('http://'), null);
});

test('route geometry: [lat, lon] pairs, objects, junk', () => {
  assert.deepEqual(toLatLonList([[28.6, 77.2], { lat: 28.7, lon: 77.3 }, { lat: 1, lng: 2 }]), [
    { lat: 28.6, lon: 77.2 },
    { lat: 28.7, lon: 77.3 },
    { lat: 1, lon: 2 },
  ]);
  assert.deepEqual(toLatLonList([[NaN, 1], null, 'x', [200, 0], { x: 1, y: 2 }]), []);
  assert.deepEqual(toLatLonList(undefined), []);
});

test('base64 matches Node for every tail length', () => {
  for (let n = 0; n < 40; n++) {
    const b = new Uint8Array(n).map((_, i) => (i * 37 + n) & 255);
    assert.equal(toBase64(b), Buffer.from(b).toString('base64'));
  }
});
