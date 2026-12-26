import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { readZip, crc32 } from '../src/zip.js';

/** a one-entry deflate archive whose central directory claims `declared` bytes */
function deflatedZip(name, content, declared = content.length) {
  const data = zlib.deflateRawSync(content);
  const n = Buffer.from(name);
  const crc = crc32(content);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(declared, 22);
  local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(declared, 24);
  central.writeUInt16LE(n.length, 28);
  central.writeUInt32LE(0, 42);
  const body = Buffer.concat([local, n, data]);
  const cd = Buffer.concat([central, n]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(body.length, 16);
  return new Uint8Array(Buffer.concat([body, cd, end]));
}

test('a normal deflated entry still reads', async () => {
  const text = Buffer.from('hello drive log '.repeat(100));
  const files = await readZip(deflatedZip('manifest.json', text));
  assert.equal(Buffer.from(files.get('manifest.json')).toString(), text.toString());
});

test('zip bomb: an entry that inflates past its declared size is stopped, not fully expanded', async () => {
  const bomb = deflatedZip('telemetry.ndjson', Buffer.alloc(64 * 2 ** 20), 1024); // 64 MB of zeros declared as 1 kB
  assert.ok(bomb.length < 200 * 1024, 'the upload itself is small');
  const before = process.memoryUsage().arrayBuffers;
  await assert.rejects(readZip(bomb), /expands beyond/);
  assert.ok(process.memoryUsage().arrayBuffers - before < 32 * 2 ** 20, 'never allocated the expanded size');
});

test('zip bomb: declaring size 0 does not lift the limit', async () => {
  await assert.rejects(readZip(deflatedZip('a.bin', Buffer.alloc(8 * 2 ** 20), 0)), /expands beyond|size mismatch/);
});

test('the total of declared sizes is capped by maxBytes', async () => {
  await assert.rejects(readZip(deflatedZip('a.bin', Buffer.alloc(4096)), { maxBytes: 1000 }), /allowed size/);
});
