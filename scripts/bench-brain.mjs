#!/usr/bin/env node
// Benchmark one control cycle (tracking + planning + safety) of each brain engine
// on the same recorded drive: JavaScript, Rust->WebAssembly (incl. the JSON
// boundary), and native Rust (when cargo is available).
//
//   npm run bench:brain
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as js from '../packages/autopilot/src/index.js';
import * as rs from '../packages/brain/src/index.js';
import { CAMERAS, record } from '../packages/brain/test/scenario.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PASSES = 7;

/** @returns {{median:number, p99:number, max:number}} µs per tick */
function bench(make, inputs) {
  const means = [];
  const all = [];
  for (let p = 0; p < PASSES + 1; p++) {
    const ap = make();
    let total = 0n;
    for (const { input, engage } of inputs) {
      const t0 = process.hrtime.bigint();
      ap.tick(input);
      const dt = process.hrtime.bigint() - t0;
      total += dt;
      if (p > 0) all.push(Number(dt) / 1000);
      if (engage) ap.engage(input.t);
    }
    if (p > 0) means.push(Number(total) / 1000 / inputs.length); // first pass = warm-up (JIT / caches)
    ap.dispose?.();
  }
  means.sort((a, b) => a - b);
  all.sort((a, b) => a - b);
  return { median: means[means.length >> 1], p99: all[Math.floor(all.length * 0.99)], max: all[all.length - 1] };
}

const rows = [];
for (const [name, extraCars] of [['typical (3 objects, 3 cameras)', 0], ['dense (~30 objects, 3 cameras)', 28]]) {
  const { path, inputs } = record({ extraCars });
  const objects = Math.max(...inputs.map((i) => Object.values(i.input.detections).reduce((a, d) => a + d.length, 0)));
  const jsr = bench(() => {
    const ap = new js.Autopilot({ cameras: CAMERAS.map((c) => new js.CameraModel(c)), criticalSensors: ['front'] });
    ap.setRoute(path);
    return ap;
  }, inputs);
  const wasm = rs.available
    ? bench(() => {
        const ap = new rs.Autopilot({ cameras: CAMERAS, criticalSensors: ['front'] });
        ap.setRoute(path);
        return ap;
      }, inputs)
    : { median: NaN, p99: NaN, max: NaN };
  let native = { tick_us: NaN, with_json_us: NaN, p99_us: NaN, max_us: NaN };
  try {
    const dir = mkdtempSync(join(tmpdir(), 'talos-bench-'));
    const file = join(dir, 'scenario.json');
    writeFileSync(
      file,
      JSON.stringify({
        cameras: CAMERAS,
        path: { points: path.points, events: path.events, speedLimits: path.speedLimits, route: path.route },
        ticks: inputs.map(({ input, engage }) => ({ engage, input: { ...input, detections: Object.entries(input.detections) } })),
      }),
    );
    const out = execFileSync('cargo', ['run', '-q', '--release', '--example', 'bench', '--', file, String(PASSES)], { cwd: root, encoding: 'utf8' });
    native = JSON.parse(out);
  } catch (err) {
    console.error(`(native Rust skipped: ${err.message.split('\n')[0]})`);
  }
  rows.push({ name, objects, js: jsr, wasm, native });
}
const f = (v) => (Number.isFinite(v) ? (v < 10 ? v.toFixed(1) : v.toFixed(0)) : '—');
console.log(`\nµs per control cycle — mean (median of ${PASSES} passes) · p99 · worst, ${1400} ticks per pass:\n`);
console.log('| scene | detections/tick | JavaScript (V8) | Rust → WASM (V8) | Rust native |');
console.log('|---|---:|---:|---:|---:|');
for (const r of rows) {
  const c = (x) => `${f(x.median)} · ${f(x.p99)} · ${f(x.max)}`;
  console.log(`| ${r.name} | ${r.objects} | ${c(r.js)} | ${c(r.wasm)} | ${c({ median: r.native.tick_us, p99: r.native.p99_us, max: r.native.max_us })} |`);
}
console.log('\nBudget at 20 Hz: 50 000 µs per cycle. Native incl. JSON parse/serialise: ' + rows.map((r) => f(r.native.with_json_us) + ' µs').join(' / '));

// `npm run bench:brain -- --json <file>`: also save the numbers with the machine they came from.
// The website's cycle-time chart is built from this file (apps/site/src/data/brain-bench.json).
const jsonAt = process.argv.indexOf('--json');
if (jsonAt > 0 && process.argv[jsonAt + 1]) {
  const os = await import('node:os');
  const num = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
  const out = {
    date: new Date().toISOString().slice(0, 10),
    machine: `${os.cpus()[0]?.model.trim() ?? 'unknown CPU'} · ${os.cpus().length} threads · ${os.platform()} ${os.arch()}`,
    node: process.version,
    passes: PASSES,
    unit: 'µs per control cycle',
    budgetUs: 50000,
    scenes: rows.map((r) => ({
      name: r.name,
      detections: r.objects,
      js: { mean: num(r.js.median), p99: num(r.js.p99) },
      wasm: { mean: num(r.wasm.median), p99: num(r.wasm.p99) },
      native: { mean: num(r.native.tick_us), p99: num(r.native.p99_us) },
    })),
  };
  writeFileSync(process.argv[jsonAt + 1], JSON.stringify(out, null, 2) + '\n');
  console.log(`wrote ${process.argv[jsonAt + 1]}`);
}
