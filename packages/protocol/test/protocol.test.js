import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeFrame, decodeFrame, encodeImu, encodeGnss, decodeSample, encodeMessage, parseMessage,
  FrameKind, HEADER_BYTES, ProtocolError,
} from '../src/index.js';

test('frame round-trips header and payload', () => {
  const payload = new Uint8Array([1, 2, 3, 4, 5]);
  const bin = encodeFrame({ kind: FrameKind.JPEG, seq: 42, timestamp: 1234.5, width: 640, height: 360 }, payload);
  assert.equal(bin.byteLength, HEADER_BYTES + 5);
  const f = decodeFrame(bin);
  assert.equal(f.kind, FrameKind.JPEG);
  assert.equal(f.seq, 42);
  assert.equal(f.timestamp, 1234.5);
  assert.equal(f.width, 640);
  assert.equal(f.height, 360);
  assert.deepEqual([...f.payload], [1, 2, 3, 4, 5]);
});

test('decodes frames that live at an offset inside a larger buffer (Node Buffer pooling)', () => {
  const bin = encodeFrame({ kind: FrameKind.JPEG, seq: 1 }, new Uint8Array([9, 8]));
  const big = new Uint8Array(bin.byteLength + 7);
  big.set(bin, 7);
  const f = decodeFrame(big.subarray(7));
  assert.deepEqual([...f.payload], [9, 8]);
});

test('rejects corrupted frames', () => {
  assert.throws(() => decodeFrame(new Uint8Array(4)), ProtocolError);
  const bin = encodeFrame({ kind: FrameKind.JPEG }, new Uint8Array(10));
  bin[0] = 0;
  assert.throws(() => decodeFrame(bin), /magic/);
  const ok = encodeFrame({ kind: FrameKind.JPEG }, new Uint8Array(10));
  assert.throws(() => decodeFrame(ok.subarray(0, 30)), /truncated/);
});

test('IMU and GNSS samples round-trip', () => {
  const imu = decodeSample(decodeFrame(encodeImu({ ax: 1, ay: -2, az: 9.81, gz: 0.25 })));
  assert.ok(Math.abs(imu.az - 9.81) < 1e-5);
  assert.equal(imu.gz, 0.25);
  const gnss = decodeSample(decodeFrame(encodeGnss({ lat: 37.7749, lon: -122.4194, speed: 12 })));
  assert.equal(gnss.lat, 37.7749);
  assert.equal(gnss.speed, 12);
});

test('JSON messages validate type and parse safely', () => {
  const m = parseMessage(encodeMessage('hello', { role: 'sensor' }));
  assert.equal(m.type, 'hello');
  assert.equal(m.role, 'sensor');
  assert.throws(() => encodeMessage('nope'), ProtocolError);
  assert.equal(parseMessage('{not json'), null);
  assert.equal(parseMessage('{"no":"type"}'), null);
});

test('samples decode from pooled Node Buffers at odd offsets', () => {
  const bin = encodeGnss({ lat: 1.5, lon: 2.5 });
  const pooled = Buffer.alloc(bin.byteLength + 3);
  pooled.set(bin, 3);
  const s = decodeSample(decodeFrame(pooled.subarray(3)));
  assert.equal(s.lat, 1.5);
});
