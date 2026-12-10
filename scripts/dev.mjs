#!/usr/bin/env node
/**
 * Start the whole local stack:
 *   TALOS Fleet (master server)  http://localhost:8090
 *   TALOS Core  (edge brain)     http://localhost:8080   (also serves the web apps)
 * Ctrl-C stops both.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';

// minimal .env loader (no dependency)
if (fs.existsSync('.env')) {
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const procs = [
  ['fleet', 'services/fleet/src/index.js', '\x1b[35m'],
  ['core', 'services/core/src/index.js', '\x1b[36m'],
].map(([name, file, color]) => {
  const p = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const prefix = `${color}${name.padEnd(5)}\x1b[0m │ `;
  const pipe = (stream, out) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) out.write(prefix + l + '\n');
    });
  };
  pipe(p.stdout, process.stdout);
  pipe(p.stderr, process.stderr);
  p.on('exit', (code) => {
    console.log(`${prefix}exited (${code})`);
    shutdown(code ?? 0);
  });
  return p;
});

setTimeout(() => {
  const port = process.env.TALOS_PORT ?? 8080;
  console.log(`
  \x1b[1mTALOS is running\x1b[0m
    Simulator     http://localhost:${port}/apps/web/sim/?brain=core
    Driver app    http://localhost:${port}/apps/web/app/
    Camera node   http://localhost:${port}/apps/web/camera/   (open on a phone: use your LAN IP + HTTPS, see docs/SENSORS.md)
    Landing page  http://localhost:${port}/apps/web/
    Fleet API     http://localhost:${process.env.FLEET_PORT ?? 8090}/v1/stats
`);
}, 600);

let stopping = false;
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) p.kill('SIGTERM');
  setTimeout(() => process.exit(code), 300);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
