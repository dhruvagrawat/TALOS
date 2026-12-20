#!/usr/bin/env node
/**
 * One-command setup and health check for the TALOS monorepo. No dependencies.
 *
 *   npm run setup                    check tools, install the Node workspaces, create .env
 *   npm run setup -- --mobile        + install the Expo app (apps/mobile)
 *   npm run setup -- --ml            + create ml/.venv and install talos-ml (NumPy only)
 *   npm run setup -- --ml-train      + the same with PyTorch and ONNX (for training)
 *   npm run setup -- --all           everything above
 *   npm run doctor                   check only; installs nothing, changes nothing
 *
 * Exit code: 0 when everything required is present, 1 otherwise. Optional tools that are
 * missing are reported with what they are for, and never fail the run.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const doctor = args.has('--doctor') || args.has('--check');
const all = args.has('--all');
const want = {
  mobile: all || args.has('--mobile'),
  ml: all || args.has('--ml') || args.has('--ml-train'),
  mlTrain: all || args.has('--ml-train'),
};
if (args.has('--help') || args.has('-h')) {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*\n?/, '').replace(/^ \* ?/gm, ''));
  process.exit(0);
}

const win = process.platform === 'win32';
const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const green = paint('32'), yellow = paint('33'), red = paint('31'), dim = paint('2'), bold = paint('1');
let failed = 0;
const ok = (what, detail = '') => console.log(`  ${green('✓')} ${what}${detail ? dim('  ' + detail) : ''}`);
const warn = (what, detail = '') => console.log(`  ${yellow('!')} ${what}${detail ? dim('  ' + detail) : ''}`);
const bad = (what, detail = '') => { failed++; console.log(`  ${red('✗')} ${what}${detail ? '  ' + detail : ''}`); };
const section = (t) => console.log('\n' + bold(t));

function run(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { cwd: root, encoding: 'utf8', shell: win, ...opts });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), status: r.status, error: r.error };
}
function version(cmd, argv = ['--version']) {
  const r = run(cmd, argv);
  if (!r.ok) return null;
  const m = r.out.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  return m ? { text: m[0], major: +m[1], minor: +m[2] } : { text: r.out.split('\n')[0], major: 0, minor: 0 };
}
function step(title, cmd, argv, opts = {}) {
  console.log(`  ${dim('→')} ${title}${dim('  ' + [cmd, ...argv].join(' '))}`);
  const r = spawnSync(cmd, argv, { cwd: root, stdio: 'inherit', shell: win, ...opts });
  if (r.status !== 0) bad(title, `failed (exit ${r.status ?? r.error?.code}). Run the command above yourself to see why.`);
  return r.status === 0;
}
const portFree = (port) =>
  new Promise((resolve) => {
    const s = net.createServer().once('error', () => resolve(false)).once('listening', () => s.close(() => resolve(true)));
    s.listen(port, '0.0.0.0');
  });
const exists = (p) => fs.existsSync(path.join(root, p));
const size = (p) => (exists(p) ? fs.statSync(path.join(root, p)).size : 0);

console.log(bold(doctor ? 'TALOS doctor: checking your setup' : 'TALOS setup'));

// ------------------------------------------------------------------ required tools
section('Required');
const nodeMajor = Number(process.versions.node.split('.')[0]);
const nodeMinor = Number(process.versions.node.split('.')[1]);
if (nodeMajor >= 20) ok(`Node.js ${process.versions.node}`);
else bad(`Node.js ${process.versions.node}`, 'Node 20 or newer is required (https://nodejs.org, or `nvm install` in this folder).');
const npmV = version('npm');
npmV ? ok(`npm ${npmV.text}`) : bad('npm', 'not found; it ships with Node.js.');
const gitV = version('git');
gitV ? ok(`git ${gitV.text}`) : warn('git', 'not found; only needed to contribute changes.');

// ------------------------------------------------------------------ optional tools
section('Optional');
const pyCmd = ['python3', 'python'].find((c) => { const v = version(c); return v && v.major === 3; });
const pyV = pyCmd && version(pyCmd);
if (pyV && pyV.minor >= 10) ok(`Python ${pyV.text}`, 'for ml/ (talos-ml)');
else if (pyV) warn(`Python ${pyV.text}`, 'ml/ needs Python 3.10 or newer');
else warn('Python 3', 'not found; needed only for ml/ (training, RAG, perception service)');
const cargoV = version('cargo');
cargoV ? ok(`Rust/cargo ${cargoV.text}`, 'to change the brain (a prebuilt .wasm is committed)') : warn('Rust', 'not found; needed only to change crates/talos-brain (https://rustup.rs)');
const ffV = version('ffmpeg', ['-version']);
ffV ? ok(`ffmpeg ${ffV.text}`, 'for the camera bridge and dashcam import') : warn('ffmpeg', 'not found; needed for `npm run camera:bridge` and importing dashcam video');
if (want.mobile || exists('apps/mobile/node_modules')) {
  if (nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 18)) ok('Node supports TypeScript stripping', 'for the mobile app tests');
  else warn('Mobile app tests', 'need Node 22.18 or newer (they run .ts files directly); the app itself runs on Node 20');
}

// ------------------------------------------------------------------ repository contents
section('Repository');
size('packages/brain/wasm/talos_brain.wasm') > 10_000
  ? ok('Rust brain (WebAssembly)', `${(size('packages/brain/wasm/talos_brain.wasm') / 1024).toFixed(0)} KB, prebuilt`)
  : bad('packages/brain/wasm/talos_brain.wasm missing', 'rebuild with `npm run build:brain` (needs Rust).');
const world = 'apps/web/sim/worlds/delhi';
if (exists(`${world}/world.json`) && exists(`${world}/graph.json.gz`)) {
  const tiles = exists(`${world}/tiles`) ? fs.readdirSync(path.join(root, world, 'tiles')).length : 0;
  let stats = {};
  try { stats = JSON.parse(fs.readFileSync(path.join(root, world, 'world.json'), 'utf8')).stats ?? {}; } catch { /* reported below */ }
  tiles > 100
    ? ok('Delhi world', `${tiles.toLocaleString('en')} tiles, ${(stats.roadsKm ?? 0).toLocaleString('en')} km of road`)
    : bad('Delhi world tiles missing', `expected thousands in ${world}/tiles. A partial clone? Try \`git checkout -- ${world}\`.`);
} else bad('Delhi world missing', `${world}/world.json or graph.json.gz not found. Rebuild: npm run osm:fetch && npm run osm:compile`);
exists('node_modules') ? ok('Node workspaces installed') : (doctor ? warn('Node workspaces not installed', 'run `npm run setup`') : null);
exists('.env') ? ok('.env present') : (doctor ? warn('.env not present', 'optional; `npm run setup` copies .env.example') : null);
if (exists('apps/mobile/node_modules')) ok('Mobile app installed'); else if (doctor) warn('Mobile app not installed', 'npm run setup -- --mobile');
const venvPy = path.join('ml', '.venv', win ? 'Scripts/python.exe' : 'bin/python');
if (exists(venvPy)) ok('ml/.venv present'); else if (doctor) warn('ml/.venv not present', 'npm run setup -- --ml');

// ------------------------------------------------------------------ ports
section('Ports');
for (const [port, who] of [[8080, 'TALOS Core'], [8090, 'TALOS Fleet'], [5173, 'static server (serve:web)']]) {
  (await portFree(port)) ? ok(`${port} free`, who) : warn(`${port} in use`, `${who} will not start until it is free (is it already running?)`);
}

// ------------------------------------------------------------------ install
if (!doctor) {
  section('Install');
  if (failed) {
    console.log(red(`\n${failed} required item(s) missing; fix them and run setup again.`));
    process.exit(1);
  }
  step('Node workspaces', 'npm', [exists('package-lock.json') ? 'ci' : 'install', '--no-audit', '--no-fund']);
  if (!exists('.env')) {
    fs.copyFileSync(path.join(root, '.env.example'), path.join(root, '.env'));
    ok('.env created from .env.example');
  }
  if (want.mobile) step('Mobile app (apps/mobile)', 'npm', ['ci', '--no-audit', '--no-fund'], { cwd: path.join(root, 'apps/mobile') });
  if (want.ml) {
    if (!pyV || pyV.minor < 10) bad('ml/', 'Python 3.10+ is required for --ml');
    else {
      if (!exists(venvPy)) step('Python virtual environment', pyCmd, ['-m', 'venv', 'ml/.venv']);
      const extras = want.mlTrain ? '[train,dev]' : '[dev]';
      step('pip', path.join(root, venvPy), ['-m', 'pip', 'install', '--upgrade', '--quiet', 'pip']);
      if (want.mlTrain) console.log(dim('    PyTorch is large (~200 MB for the CPU build). For a CPU-only machine, first run:\n    ml/.venv/bin/pip install torch --index-url https://download.pytorch.org/whl/cpu'));
      step(`talos-ml${extras}`, path.join(root, venvPy), ['-m', 'pip', 'install', '--quiet', '-e', `ml${extras}`]);
    }
  }
}

// ------------------------------------------------------------------ summary
section(failed ? red(`${failed} problem(s) found`) : green(doctor ? 'All required pieces are present.' : 'Setup complete.'));
console.log(`
  ${bold('Drive New Delhi')}        npm run serve:web   → http://localhost:5173/apps/web/sim/delhi.html
  ${bold('Run the whole stack')}    npm run dev         → http://localhost:8080
  ${bold('Run the tests')}          npm test
  ${bold('Mobile app')}             cd apps/mobile && npx expo start   ${want.mobile || exists('apps/mobile/node_modules') ? '' : dim('(npm run setup -- --mobile first)')}
  ${bold('Train a policy')}         ${win ? 'ml\\.venv\\Scripts\\activate' : 'source ml/.venv/bin/activate'} && talos-ml --help   ${exists(venvPy) || want.ml ? '' : dim('(npm run setup -- --ml first)')}

  Tutorials: docs/tutorials/README.md
`);
process.exit(failed ? 1 : 0);
