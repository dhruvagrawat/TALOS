#!/usr/bin/env node
/**
 * Build the static site (landing page, simulator, driver app, camera node) into _site/.
 * Used by Vercel (see vercel.json) and works on any static host.
 * The layout mirrors the repository so the browser apps can import the shared
 * packages with plain relative ES-module imports — no bundler required.
 */
import fs from 'node:fs';
import path from 'node:path';

const out = '_site';
fs.rmSync(out, { recursive: true, force: true });
for (const dir of ['apps/web', 'packages/autopilot/src', 'packages/brain/src', 'packages/brain/wasm', 'packages/protocol/src', 'packages/datalog/src']) {
  fs.cpSync(dir, path.join(out, dir), { recursive: true });
}
fs.writeFileSync(
  path.join(out, 'index.html'),
  '<!doctype html><meta charset="utf-8"><title>TALOS</title><meta http-equiv="refresh" content="0; url=apps/web/"><link rel="canonical" href="apps/web/"><a href="apps/web/">TALOS</a>\n',
);
fs.writeFileSync(path.join(out, '.nojekyll'), '');
fs.copyFileSync('apps/web/assets/favicon.svg', path.join(out, 'favicon.svg'));
console.log(`built ${out}/ — landing at ${out}/apps/web/index.html, simulator at ${out}/apps/web/sim/`);
