#!/usr/bin/env node
/**
 * Check every Markdown file in the repository: relative links must point at files that exist,
 * and #anchors must match a heading in the target (GitHub's slug rules). Also checks that each
 * tutorial follows the house format. No dependencies.
 *
 *   npm run check:docs
 *
 * Exit code 1 if anything is broken; each problem is printed as file: message.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', 'target', '.osm-cache', 'dist', 'dist-web', '_site', '.venv', '.git', 'data', 'runs', '.rag', '.expo']);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.md')) out.push(p);
  }
  return out;
}

const stripCode = (text) => text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
const slug = (h) =>
  h
    .replace(/<[^>]+>/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\- ]/gu, '')
    .replace(/ /g, '-');

const anchorCache = new Map();
function anchors(file) {
  if (!anchorCache.has(file)) {
    const set = new Set();
    const seen = new Map();
    for (const line of fs.readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '').split('\n')) {
      const m = line.match(/^#{1,6}\s+(.*)/);
      if (!m) continue;
      const s = slug(m[1]);
      const n = seen.get(s) ?? 0;
      seen.set(s, n + 1);
      set.add(n ? `${s}-${n}` : s);
    }
    anchorCache.set(file, set);
  }
  return anchorCache.get(file);
}

const problems = [];
const files = walk(root);
for (const file of files) {
  const rel = path.relative(root, file);
  const text = stripCode(fs.readFileSync(file, 'utf8'));
  for (const m of text.matchAll(/\]\(([^)\s]+)\)|(?:src|href)="([^"]+)"/g)) {
    const href = m[1] ?? m[2];
    if (/^(https?:|mailto:|data:)/.test(href)) continue;
    const [target, frag] = href.split('#');
    const dest = target ? path.normalize(path.join(path.dirname(file), decodeURIComponent(target))) : file;
    if (target && !fs.existsSync(dest)) {
      problems.push(`${rel}: link to missing ${href}`);
      continue;
    }
    if (frag && dest.endsWith('.md') && !anchors(dest).has(frag)) problems.push(`${rel}: no heading for #${frag} in ${path.relative(root, dest)}`);
  }
}

// tutorials: a numbered title, the summary line, a check section and troubleshooting
const tutDir = path.join(root, 'docs/tutorials');
const index = fs.readFileSync(path.join(tutDir, 'README.md'), 'utf8');
for (const name of fs.readdirSync(tutDir).filter((f) => /^\d\d-.*\.md$/.test(f)).sort()) {
  const t = fs.readFileSync(path.join(tutDir, name), 'utf8');
  const n = Number(name.slice(0, 2));
  const rel = `docs/tutorials/${name}`;
  if (!new RegExp(`^# Tutorial ${n}: `).test(t)) problems.push(`${rel}: title must start "# Tutorial ${n}: "`);
  if (!/^> \*\*Time:\*\*.*\*\*You need:\*\*.*\*\*You'll learn:\*\*/m.test(t)) problems.push(`${rel}: missing the "> **Time:** · **You need:** · **You'll learn:**" line`);
  if (!/^## Check it worked/m.test(t)) problems.push(`${rel}: missing "## Check it worked"`);
  if (!/^## Troubleshooting/m.test(t)) problems.push(`${rel}: missing "## Troubleshooting"`);
  if (!index.includes(`(${name})`)) problems.push(`${rel}: not listed in docs/tutorials/README.md`);
}

for (const p of problems) console.log(p);
console.log(`${files.length} Markdown files checked: ${problems.length ? problems.length + ' problem(s)' : 'all links and anchors resolve'}`);
process.exit(problems.length ? 1 : 0);
