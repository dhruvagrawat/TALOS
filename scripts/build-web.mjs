#!/usr/bin/env node
/**
 * Build everything Vercel (or any static host) serves into _site/:
 *
 *   /                    the website (apps/site: prerendered React, docs, SEO files)
 *   /apps/web/…          the browser apps: Delhi simulator, grid simulator, driver app, camera node
 *   /packages/…          shared ES modules the browser apps import with relative paths
 *
 * The browser apps need no bundler: the layout mirrors the repository so their
 * relative imports resolve. The website is built with Vite first (needs `npm ci`).
 * Set SKIP_SITE=1 to package only the browser apps (old behaviour, no install needed).
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const out = '_site';
fs.rmSync(out, { recursive: true, force: true });

if (!process.env.SKIP_SITE) {
  execSync('npm run build -w @talos/site', { stdio: 'inherit' });
  fs.cpSync('apps/site/dist', out, { recursive: true });
} else {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(
    path.join(out, 'index.html'),
    '<!doctype html><meta charset="utf-8"><title>TALOS</title><meta http-equiv="refresh" content="0; url=apps/web/"><link rel="canonical" href="apps/web/"><a href="apps/web/">TALOS</a>\n',
  );
}

const skip = (src) => !/[\\/](test|node_modules)([\\/]|$)/.test(src);
for (const dir of ['apps/web', 'packages/autopilot/src', 'packages/brain/src', 'packages/brain/wasm', 'packages/protocol/src', 'packages/datalog/src']) {
  fs.cpSync(dir, path.join(out, dir), { recursive: true, filter: skip, dereference: true });
}
fs.writeFileSync(path.join(out, '.nojekyll'), '');
if (!fs.existsSync(path.join(out, 'favicon.svg'))) fs.copyFileSync('apps/web/assets/favicon.svg', path.join(out, 'favicon.svg'));

let files = 0;
let bytes = 0;
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else {
      files++;
      bytes += fs.statSync(p).size;
    }
  }
})(out);
console.log(`built ${out}/: ${files} files, ${(bytes / 2 ** 20).toFixed(1)} MB (website at /, Delhi simulator at /apps/web/sim/delhi.html)`);
