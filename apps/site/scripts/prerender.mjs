#!/usr/bin/env node
// Prerender every route of the site to static HTML with per-page SEO tags.
//
//   vite build                      → dist/            (client bundle + index.html template)
//   vite build --ssr entry-server   → dist-ssr/        (render function)
//   node scripts/prerender.mjs      → dist/**/index.html, sitemap.xml, robots.txt, docs/media
//
// Docs are rendered from the repository's markdown (docs/*.md, CONTRIBUTING.md) so the
// website and GitHub always show the same text.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Marked } from 'marked';

const here = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(here, '..');
const repoRoot = path.resolve(siteRoot, '../..');
const dist = path.join(siteRoot, 'dist');
const SITE_URL = (process.env.SITE_URL || 'https://talos.dhruvagrawat.com').replace(/\/$/, '');
const REPO = 'https://github.com/dhruvagrawat/TALOS';
const BRANCH = 'main';

/* ------------------------------------------------------------------ docs manifest */
// slug → file, group. Order inside a group is the order here.
export const DOCS = [
  { slug: 'getting-started', file: 'docs/GETTING_STARTED.md', group: 'Start here' },
  { slug: 'architecture', file: 'docs/ARCHITECTURE.md', group: 'Start here' },
  { slug: 'tutorials', file: 'docs/tutorials/README.md', group: 'Tutorials' },
  { slug: 'tutorial-01-drive-delhi', file: 'docs/tutorials/01-drive-delhi.md', group: 'Tutorials' },
  { slug: 'tutorial-02-run-the-stack', file: 'docs/tutorials/02-run-the-stack.md', group: 'Tutorials' },
  { slug: 'tutorial-03-phone-as-camera', file: 'docs/tutorials/03-phone-as-camera.md', group: 'Tutorials' },
  { slug: 'tutorial-04-mobile-app', file: 'docs/tutorials/04-mobile-app.md', group: 'Tutorials' },
  { slug: 'tutorial-05-record-a-drive', file: 'docs/tutorials/05-record-a-drive.md', group: 'Tutorials' },
  { slug: 'tutorial-06-import-dashcam', file: 'docs/tutorials/06-import-dashcam.md', group: 'Tutorials' },
  { slug: 'tutorial-07-train-a-policy', file: 'docs/tutorials/07-train-a-policy.md', group: 'Tutorials' },
  { slug: 'tutorial-08-ask-the-docs', file: 'docs/tutorials/08-ask-the-docs.md', group: 'Tutorials' },
  { slug: 'tutorial-09-real-detector', file: 'docs/tutorials/09-real-detector.md', group: 'Tutorials' },
  { slug: 'tutorial-10-your-city', file: 'docs/tutorials/10-your-city.md', group: 'Tutorials' },
  { slug: 'tutorial-11-vehicle-adapter', file: 'docs/tutorials/11-vehicle-adapter.md', group: 'Tutorials' },
  { slug: 'tutorial-12-change-the-brain', file: 'docs/tutorials/12-change-the-brain.md', group: 'Tutorials' },
  { slug: 'tutorial-13-deploy', file: 'docs/tutorials/13-deploy.md', group: 'Tutorials' },
  { slug: 'perception-and-planning', file: 'docs/PERCEPTION_AND_PLANNING.md', group: 'The system' },
  { slug: 'safety', file: 'docs/SAFETY.md', group: 'The system' },
  { slug: 'sensors', file: 'docs/SENSORS.md', group: 'The system' },
  { slug: 'protocol', file: 'docs/PROTOCOL.md', group: 'The system' },
  { slug: 'performance', file: 'docs/PERFORMANCE.md', group: 'The system' },
  { slug: 'delhi-simulator', file: 'docs/DELHI_SIMULATOR.md', group: 'Simulator' },
  { slug: 'simulator', file: 'docs/SIMULATOR.md', group: 'Simulator' },
  { slug: 'data-format', file: 'docs/DATA_FORMAT.md', group: 'Data' },
  { slug: 'recording', file: 'docs/RECORDING.md', group: 'Data' },
  { slug: 'fleet', file: 'docs/FLEET.md', group: 'Data' },
  { slug: 'ai-ml', file: 'docs/AI_ML.md', group: 'AI / ML' },
  { slug: 'mobile-app', file: 'docs/MOBILE_APP.md', group: 'Apps & hardware' },
  { slug: 'vehicle-integration', file: 'docs/VEHICLE_INTEGRATION.md', group: 'Apps & hardware' },
  { slug: 'deployment', file: 'docs/DEPLOYMENT.md', group: 'Apps & hardware' },
  { slug: 'contributing', file: 'CONTRIBUTING.md', group: 'Project' },
  { slug: 'roadmap', file: 'docs/ROADMAP.md', group: 'Project' },
];

const fileToSlug = new Map(DOCS.map((d) => [path.normalize(d.file), d.slug]));

/* ------------------------------------------------------------------ helpers */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slugify = (s) =>
  s
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z]+;|&#\d+;/g, '')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
// marked's inline output is HTML; titles and TOC labels are rendered as text by React, so decode them
const unhtml = (s) =>
  String(s)
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&amp;/g, '&');
const plain = (md) =>
  md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function clip(s, n = 158) {
  if (s.length <= n) return s;
  const cut = s.slice(0, n - 1);
  return cut.slice(0, cut.lastIndexOf(' ')) + '…';
}

/** Rewrite a markdown link target relative to the doc's own file. */
function rewriteHref(href, fromFile) {
  if (!href || /^(https?:|mailto:|#|\/)/.test(href)) return href;
  const [target, hash] = href.split('#');
  const abs = path.normalize(path.join(path.dirname(fromFile), target));
  const slug = fileToSlug.get(abs);
  if (slug) return `/docs/${slug}/${hash ? '#' + hash : ''}`;
  if (abs.startsWith('docs/media/')) return '/' + abs;
  if (abs === 'README.md') return REPO + '#readme';
  const isDir = !path.extname(abs);
  return `${REPO}/${isDir ? 'tree' : 'blob'}/${BRANCH}/${abs}${hash ? '#' + hash : ''}`;
}

function renderDoc(entry) {
  const src = fs.readFileSync(path.join(repoRoot, entry.file), 'utf8');
  const toc = [];
  const used = new Map();
  let title = '';
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        if (depth === 1) {
          if (!title) title = plain(unhtml(text));
          return ''; // the page renders its own <h1>
        }
        let id = slugify(text) || 'section';
        const n = used.get(id) ?? 0;
        used.set(id, n + 1);
        if (n) id += '-' + n;
        if (depth <= 3) toc.push({ id, text: plain(unhtml(text)), level: depth });
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${text}</h${depth}>\n`;
      },
      link({ href, title: t, tokens }) {
        const text = this.parser.parseInline(tokens);
        const h = rewriteHref(href, entry.file);
        const ext = /^https?:/.test(h) && !h.startsWith(SITE_URL);
        return `<a href="${esc(h)}"${t ? ` title="${esc(t)}"` : ''}${ext ? ' rel="noopener" target="_blank"' : ''}>${text}</a>`;
      },
      image({ href, title: t, text }) {
        const h = rewriteHref(href, entry.file);
        return `<img src="${esc(h)}" alt="${esc(text)}"${t ? ` title="${esc(t)}"` : ''} loading="lazy" decoding="async">`;
      },
      table(token) {
        // wrap wide tables so they scroll instead of breaking the layout
        const html = marked.Renderer.prototype.table.call(this, token);
        return `<div class="table-wrap">${html}</div>`;
      },
    },
  });
  const html = marked.parse(src);
  // description: first real paragraph
  const para = src
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .find((b) => b && !/^(#|\||!\[|```|<|>|-|\*|\d+\.)/.test(b));
  const description = clip(plain(para || title));
  return { slug: entry.slug, file: entry.file, group: entry.group, title: title || entry.slug, description, html, toc };
}

/* ------------------------------------------------------------------ world stats */
function worldStats() {
  const fallback = { roadsKm: 36502, signals: 1944, lamps: 241407, buildings: 415482, flyoverWays: 3179, metroLines: 12, metroStations: 259, trees: 3482 };
  const file = path.join(repoRoot, 'apps/web/sim/worlds/delhi/world.json');
  if (!fs.existsSync(file)) {
    console.warn('prerender: no compiled Delhi world, using fallback stats');
    return fallback;
  }
  const w = JSON.parse(fs.readFileSync(file, 'utf8'));
  const s = w.stats || {};
  const metro = new Set((w.lines || []).filter((l) => /metro/i.test(`${l.network} ${l.name}`)).map((l) => (l.name || l.ref || '').split('(')[0].trim().toLowerCase()));
  return {
    roadsKm: s.roadsKm ?? fallback.roadsKm,
    signals: s.signals ?? fallback.signals,
    lamps: s.lamps ?? fallback.lamps,
    buildings: s.buildings ?? fallback.buildings,
    flyoverWays: s.flyoverWays ?? fallback.flyoverWays,
    metroLines: metro.size || fallback.metroLines,
    metroStations: s.metroStations ?? fallback.metroStations,
    trees: s.trees ?? fallback.trees,
    network: roadNetwork(),
  };
}

/** Kilometres of the routable network by road class, summed from the compiled graph's edges.
 *  Link roads count with their class; living streets with residential. Null without a compiled world. */
function roadNetwork() {
  const file = path.join(repoRoot, 'apps/web/sim/worlds/delhi/graph.json.gz');
  if (!fs.existsSync(file)) return null;
  const g = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  const dmPerKm = g.unit?.len === 'dm' ? 10_000 : 1000;
  const group = (c) => (c === 'living_street' ? 'residential' : c === 'road' ? 'unclassified' : c.replace(/_link$/, ''));
  const km = new Map();
  g.edges.cls.forEach((c, i) => {
    const k = group(g.classes[c]);
    km.set(k, (km.get(k) ?? 0) + g.edges.len[i] / dmPerKm);
  });
  const ORDER = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'service'];
  const byClass = ORDER.filter((k) => km.has(k)).map((k) => ({ cls: k, km: Math.round(km.get(k)) }));
  return { totalKm: byClass.reduce((a, r) => a + r.km, 0), byClass };
}

/* ------------------------------------------------------------------ routes + SEO */
const ORG = { '@type': 'Person', name: 'Dhruv Agrawat', url: 'https://github.com/dhruvagrawat' };

function routes(stats, docs) {
  const base = [
    {
      route: '/',
      title: 'TALOS · Open-source self-driving from the cameras you already have',
      description: `Open-source, camera-first autonomous driving: a Rust driving brain, safety supervisor, driver app and a to-scale New Delhi simulator with ${stats.roadsKm.toLocaleString('en')} km of real roads. Runs on a laptop.`,
      priority: 1.0,
      jsonld: [
        { '@context': 'https://schema.org', '@type': 'WebSite', name: 'TALOS', url: SITE_URL + '/', description: 'Open-source camera-first autonomous driving stack.' },
        {
          '@context': 'https://schema.org',
          '@type': 'SoftwareSourceCode',
          name: 'TALOS',
          codeRepository: REPO,
          license: 'https://opensource.org/licenses/MIT',
          programmingLanguage: ['Rust', 'JavaScript', 'TypeScript', 'Python'],
          author: ORG,
          description: 'Camera-first autonomous driving stack with a Rust brain, safety supervisor, simulator and training pipeline.',
        },
      ],
    },
    {
      route: '/simulator/',
      title: 'New Delhi driving simulator · TALOS',
      description: `Drive a to-scale New Delhi built from OpenStreetMap: ${stats.signals} signals, ${stats.flyoverWays} flyover segments, Metro viaducts and ${stats.lamps.toLocaleString('en')} street lamps, with a realistic car model and Delhi traffic. In your browser.`,
      priority: 0.9,
    },
    { route: '/docs/', title: 'Documentation · TALOS', description: 'How TALOS works: architecture, perception and planning, safety, sensors, the New Delhi simulator, the drive-log format, AI training, the mobile app and vehicle integration.', priority: 0.9 },
    { route: '/contribute/', title: 'Contribute · TALOS', description: 'Help build open self-driving: record drives with your phone or dashcam, calibrate them, check the quality score, upload to the open dataset, or contribute code.', priority: 0.8 },
    { route: '/data/', title: 'TALOS Drive Log format · Open driving data', description: 'One open zip format for phone, dashcam, vehicle and simulator drives: manifest, NDJSON telemetry, frames or video, calibration and quality metrics.', priority: 0.7 },
    { route: '/ai/', title: 'AI and ML on a laptop · TALOS', description: 'Gym environment, imitation and reinforcement learning, perception datasets, model gates and a local retrieval assistant, all with open models on a laptop CPU.', priority: 0.7 },
    { route: '/mobile/', title: 'Android app (Expo Go) · TALOS', description: 'Monitor and command your TALOS car from Android: live dashboard, map and route, camera feeds, hold-to-engage, hazard reports and a calibrated drive recorder.', priority: 0.7 },
  ];
  const docRoutes = docs.map((d) => ({
    route: `/docs/${d.slug}/`,
    title: `${d.title} · TALOS docs`,
    description: d.description,
    priority: 0.6,
    doc: d,
    jsonld: [
      {
        '@context': 'https://schema.org',
        '@type': 'TechArticle',
        headline: d.title,
        description: d.description,
        author: ORG,
        url: `${SITE_URL}/docs/${d.slug}/`,
        isPartOf: { '@type': 'WebSite', name: 'TALOS', url: SITE_URL + '/' },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'TALOS', item: SITE_URL + '/' },
          { '@type': 'ListItem', position: 2, name: 'Docs', item: SITE_URL + '/docs/' },
          { '@type': 'ListItem', position: 3, name: d.title, item: `${SITE_URL}/docs/${d.slug}/` },
        ],
      },
    ],
  }));
  return [...base, ...docRoutes, { route: '/404', title: 'Not found · TALOS', description: 'This page does not exist. Try the TALOS documentation, the New Delhi driving simulator or the contribution guide.', noindex: true }];
}

function head(r) {
  const url = SITE_URL + (r.route === '/404' ? '/' : r.route);
  const image = `${SITE_URL}/og.jpg`;
  const tags = [
    `<title>${esc(r.title)}</title>`,
    `<meta name="description" content="${esc(r.description)}" />`,
    r.noindex ? '<meta name="robots" content="noindex" />' : `<link rel="canonical" href="${url}" />`,
    `<meta property="og:type" content="${r.doc ? 'article' : 'website'}" />`,
    `<meta property="og:site_name" content="TALOS" />`,
    `<meta property="og:title" content="${esc(r.title)}" />`,
    `<meta property="og:description" content="${esc(r.description)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${image}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(r.title)}" />`,
    `<meta name="twitter:description" content="${esc(r.description)}" />`,
    `<meta name="twitter:image" content="${image}" />`,
    `<meta name="author" content="Dhruv Agrawat" />`,
  ];
  for (const j of r.jsonld || []) tags.push(`<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`);
  return tags.join('\n    ');
}

/* ------------------------------------------------------------------ main */
async function main() {
  const template = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  // Preload each page's own chunk (and the chunks it imports) so it downloads alongside the entry, not after it.
  const manifest = JSON.parse(fs.readFileSync(path.join(dist, '.vite/manifest.json'), 'utf8'));
  const PAGE_SOURCE = { home: 'src/pages/Home.tsx', contribute: 'src/pages/Contribute.tsx', docs: 'src/pages/Docs.tsx', product: 'src/pages/Product.tsx' };
  const preloads = (key) => {
    const files = new Set();
    const visit = (id) => {
      const chunk = manifest[id];
      if (!chunk || files.has(chunk.file)) return;
      files.add(chunk.file);
      for (const dep of chunk.imports ?? []) visit(dep);
    };
    visit(PAGE_SOURCE[key]);
    return [...files].filter((f) => !template.includes(`/${f}"`)).map((f) => `<link rel="modulepreload" crossorigin href="/${f}" />`).join('');
  };
  fs.rmSync(path.join(dist, '.vite'), { recursive: true, force: true }); // build metadata, not for the deployed site
  const { render, moduleFor } = await import(pathToFileURL(path.join(siteRoot, 'dist-ssr/entry-server.js')).href);
  const stats = worldStats();

  const missing = DOCS.filter((d) => !fs.existsSync(path.join(repoRoot, d.file)));
  if (missing.length && !process.env.ALLOW_MISSING_DOCS) throw new Error('prerender: missing docs: ' + missing.map((d) => d.file).join(', '));
  const docs = DOCS.filter((d) => !missing.includes(d)).map(renderDoc);
  const docsNav = docs.map(({ slug, title, group }) => ({ slug, title, group }));

  const all = routes(stats, docs);
  for (const r of all) {
    const data = { route: r.route, stats, docsNav, doc: r.doc };
    const html = render(data);
    // the client gets the same data minus the doc HTML, which it reads back from the DOM
    const clientData = { ...data, doc: r.doc ? { ...r.doc, html: '' } : undefined };
    const page = template
      .replace('<!--app-head-->', head(r) + preloads(moduleFor(data)))
      .replace('<!--app-html-->', html)
      .replace('<!--app-data-->', `<script type="application/json" id="talos-data">${JSON.stringify(clientData).replace(/</g, '\\u003c')}</script>`);
    const out = r.route === '/404' ? path.join(dist, '404.html') : path.join(dist, r.route, 'index.html');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, page);
  }

  // docs media (GIFs referenced from markdown)
  const media = path.join(repoRoot, 'docs/media');
  if (fs.existsSync(media)) fs.cpSync(media, path.join(dist, 'docs/media'), { recursive: true });

  const today = new Date().toISOString().slice(0, 10);
  const sitemap = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...all.filter((r) => !r.noindex).map((r) => `  <url><loc>${SITE_URL}${r.route}</loc><lastmod>${today}</lastmod><priority>${r.priority.toFixed(1)}</priority></url>`),
    '</urlset>',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dist, 'sitemap.xml'), sitemap);
  fs.writeFileSync(path.join(dist, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
  fs.rmSync(path.join(siteRoot, 'dist-ssr'), { recursive: true, force: true });
  console.log(`prerender: ${all.length} pages, ${docs.length} docs → ${path.relative(repoRoot, dist)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
