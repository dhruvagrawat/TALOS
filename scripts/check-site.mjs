#!/usr/bin/env node
/**
 * Checks the built website in _site/ (run `npm run build:web` first).
 *
 * Always, with no dependencies, for every website page:
 *   one <h1>, a <title> and meta description, a canonical link, every image has alt text,
 *   no inline executable <script> (the Content-Security-Policy forbids them),
 *   and every internal link and asset points at a file that exists.
 * With Playwright installed (or `--browser`), it also loads each page at 1440 px and 390 px:
 *   no console errors, no horizontal scrolling, and the page hydrates.
 *
 *   npm run check:site            # static checks, browser checks if Playwright is found
 *   npm run check:site -- --static
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve('_site');
const args = new Set(process.argv.slice(2));
const problems = [];
const fail = (page, msg) => problems.push(`${page}: ${msg}`);

if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
  console.error('no _site/index.html: run `npm run build:web` first');
  process.exit(1);
}

// website pages: every index.html outside the browser apps, plus the 404 page
const pages = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    const rel = path.relative(ROOT, full);
    if (e.isDirectory()) {
      if (!['apps', 'packages', '_assets', 'media'].includes(rel.split(path.sep)[0])) walk(full);
    } else if (e.name === 'index.html' || rel === '404.html') pages.push(rel);
  }
})(ROOT);

const exists = (urlPath) => {
  const clean = decodeURIComponent(urlPath.split(/[?#]/)[0]);
  const f = path.join(ROOT, clean);
  return fs.existsSync(f) && (fs.statSync(f).isFile() || fs.existsSync(path.join(f, 'index.html')));
};
const REDIRECTS = new Set(JSON.parse(fs.readFileSync('vercel.json', 'utf8')).redirects?.map((r) => r.source) ?? []);

for (const rel of pages.sort()) {
  const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const page = '/' + rel.replace(/index\.html$/, '');
  const count = (re) => (html.match(re) ?? []).length;
  if (count(/<h1[\s>]/g) !== 1) fail(page, `${count(/<h1[\s>]/g)} <h1> elements (want 1)`);
  if (!/<title>[^<]{5,}<\/title>/.test(html)) fail(page, 'missing <title>');
  if (!/<meta name="description" content="[^"]{50,}"/.test(html)) fail(page, 'missing or short meta description');
  if (rel !== '404.html' && !/<link rel="canonical"/.test(html)) fail(page, 'missing canonical link');
  for (const img of html.match(/<img\b[^>]*>/g) ?? []) if (!/\balt="/.test(img)) fail(page, `image without alt: ${img.slice(0, 80)}`);
  for (const tag of html.match(/<script\b[^>]*>/g) ?? []) {
    if (/\bsrc=/.test(tag) || /type="application\/(ld\+)?json"/.test(tag)) continue;
    fail(page, `inline script blocked by the CSP: ${tag}`);
  }
  for (const [, url] of html.matchAll(/(?:href|src)="(\/[^"]*)"/g)) {
    if (url.startsWith('//') || REDIRECTS.has(url.split(/[?#]/)[0])) continue;
    if (!exists(url)) fail(page, `broken internal link ${url}`);
  }
}
console.log(`static: ${pages.length} pages checked`);

// ------------------------------------------------------------------ browser checks
let chromium = null;
if (!args.has('--static')) {
  for (const base of [process.cwd(), process.env.NODE_PATH].filter(Boolean)) {
    try {
      chromium = createRequire(path.join(base, 'x.js'))('playwright').chromium;
      break;
    } catch {
      /* not installed here */
    }
  }
  if (!chromium && args.has('--browser')) {
    console.error('--browser given but Playwright is not installed');
    process.exit(1);
  }
  if (!chromium) console.log('browser: skipped (Playwright not installed)');
}

if (chromium) {
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.mp4': 'video/mp4', '.xml': 'application/xml', '.txt': 'text/plain' };
  const server = http.createServer((req, res) => {
    let f = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!fs.existsSync(f)) {
      res.statusCode = 404;
      f = path.join(ROOT, '404.html');
    }
    res.setHeader('content-type', MIME[path.extname(f)] ?? 'application/octet-stream');
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width, height } });
    for (const rel of pages) {
      const page = '/' + rel.replace(/index\.html$/, '');
      const p = await ctx.newPage();
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('console', (m) => m.type() === 'error' && !/status of 404/.test(m.text()) && errors.push(m.text()));
      await p.goto(base + page, { waitUntil: 'networkidle' });
      const r = await p.evaluate(() => ({ overflow: document.documentElement.scrollWidth - innerWidth, rendered: !document.getElementById('root') || document.getElementById('root').children.length > 0 }));
      if (r.overflow > 1) fail(`${page} @${width}`, `scrolls sideways by ${r.overflow} px`);
      if (!r.rendered) fail(`${page} @${width}`, 'did not render'); // plain HTML pages (no #root) only get the other checks
      for (const e of errors) fail(`${page} @${width}`, `console: ${e.slice(0, 160)}`);
      await p.close();
    }
    await ctx.close();
  }
  await browser.close();
  server.close();
  console.log(`browser: ${pages.length} pages at 1440 and 390 px`);
}

if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n  ` + problems.join('\n  '));
  process.exit(1);
}
console.log('website OK');
