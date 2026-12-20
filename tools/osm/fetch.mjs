#!/usr/bin/env node
/**
 * Download OpenStreetMap data for a region, tile by tile, from public Overpass
 * mirrors. Tiles are cached on disk, so the download can be stopped and resumed
 * and a mirror that fails is simply skipped for the next one.
 *
 *   node tools/osm/fetch.mjs --region delhi            # the region in regions.json
 *   node tools/osm/fetch.mjs --bbox 28.60,77.19,28.65,77.24 --out .osm-cache/cp
 *
 * Data © OpenStreetMap contributors, ODbL 1.0. https://www.openstreetmap.org/copyright
 */
import { mkdir, readFile, writeFile, stat, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1]?.startsWith('--') ? true : (all[i + 1] ?? true)]);
    return acc;
  }, []),
);

const MIRRORS = (process.env.OVERPASS_URLS || [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
].join(',')).split(',');

const regions = JSON.parse(await readFile(join(here, 'regions.json'), 'utf8'));
const region = args.region ? regions[args.region] : null;
if (args.region && !region) throw new Error(`unknown region ${args.region}; known: ${Object.keys(regions).join(', ')}`);
const bbox = (args.bbox ? args.bbox.split(',').map(Number) : region?.bbox);
if (!bbox || bbox.length !== 4 || bbox.some((v) => !Number.isFinite(v))) {
  console.error('usage: fetch.mjs --region <name> | --bbox south,west,north,east [--out dir] [--step 0.05]');
  process.exit(2);
}
const step = Number(args.step ?? region?.fetchStep ?? 0.05);
const out = args.out ?? join(here, '..', '..', '.osm-cache', args.region ?? 'custom');
await mkdir(out, { recursive: true });

const query = (s, w, n, e) => {
  const b = `${s},${w},${n},${e}`;
  return `[out:json][timeout:300];
(
 way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link|living_street|service|road)$"](${b});
 way["railway"~"^(subway|light_rail|rail|monorail|platform)$"](${b});
 way["public_transport"="platform"]["railway"](${b});
 way["building"](${b});
 way["natural"~"^(water|wood|scrub|wetland|sand)$"](${b});
 way["waterway"~"^(river|canal|drain|stream)$"](${b});
 way["landuse"~"^(grass|forest|recreation_ground|cemetery|meadow|farmland|village_green)$"](${b});
 way["leisure"~"^(park|garden|golf_course|pitch|stadium|nature_reserve)$"](${b});
 relation["natural"="water"](${b});
 relation["leisure"~"^(park|nature_reserve)$"](${b});
 relation["landuse"~"^(forest|recreation_ground)$"](${b});
 node["highway"~"^(traffic_signals|street_lamp|crossing|stop|give_way|speed_camera|bus_stop|motorway_junction)$"](${b});
 node["railway"~"^(station|stop|subway_entrance|level_crossing)$"](${b});
 node["natural"="tree"](${b});
 node["man_made"="street_cabinet"](${b});
);
out body geom qt;`;
};

/** metro / rail line relations, once for the whole region: names and official colours */
const linesQuery = ([s, w, n, e]) => `[out:json][timeout:300];
relation["route"~"^(subway|light_rail|monorail|train)$"](${s},${w},${n},${e});
out body;`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let mirror = 0;

async function overpass(q, label, rounds = 8) {
  for (let attempt = 0; attempt < MIRRORS.length * rounds; attempt++) {
    const url = MIRRORS[mirror % MIRRORS.length];
    const t0 = Date.now();
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'talos-osm-fetch/1.0 (open-source map builder)' },
        body: 'data=' + encodeURIComponent(q),
        signal: AbortSignal.timeout(660_000),
      });
      const text = await res.text();
      if (!res.ok || !text.trimStart().startsWith('{')) throw new Error(`HTTP ${res.status}: ${text.slice(0, 160).replace(/\s+/g, ' ')}`);
      const json = JSON.parse(text);
      if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error(json.remark);
      console.log(`  ${label}: ${(text.length / 1e6).toFixed(1)} MB, ${json.elements.length} elements in ${((Date.now() - t0) / 1000).toFixed(0)} s via ${new URL(url).host}`);
      return text;
    } catch (err) {
      console.warn(`  ${label}: ${new URL(url).host} failed (${err.message.slice(0, 120)}); trying the next mirror`);
      mirror++;
      await sleep(Math.min(60_000, 2000 * (1 + attempt)));
    }
  }
  throw new Error(`${label}: every mirror failed`);
}

async function save(file, text) {
  await writeFile(file + '.part', text);
  await rename(file + '.part', file);
}

const [S, W, N, E] = bbox;
const tiles = [];
for (let s = S; s < N - 1e-9; s += step) {
  for (let w = W; w < E - 1e-9; w += step) {
    tiles.push([+s.toFixed(5), +w.toFixed(5), +Math.min(N, s + step).toFixed(5), +Math.min(E, w + step).toFixed(5)]);
  }
}
// start at the region's origin and spiral outwards, so the centre is usable first
if (region?.origin) {
  const [la, lo] = region.origin;
  tiles.sort((a, b) => Math.hypot((a[0] + a[2]) / 2 - la, (a[1] + a[3]) / 2 - lo) - Math.hypot((b[0] + b[2]) / 2 - la, (b[1] + b[3]) / 2 - lo));
}
console.log(`${tiles.length} tiles of ${step}° over ${bbox.join(',')} → ${out}`);

const linesFile = join(out, 'lines.json');
if (!existsSync(linesFile)) await save(linesFile, await overpass(linesQuery(bbox), 'transit lines'));

/**
 * Fetch one tile; if every mirror keeps timing out (dense city blocks), split it
 * into four and merge the parts. Elements on the seams appear in several parts:
 * the compiler de-duplicates by OSM id.
 */
async function fetchTile(t, depth = 0) {
  try {
    return JSON.parse(await overpass(query(...t), `tile ${t.join(',')}`, depth >= 2 ? 6 : 2));
  } catch (err) {
    if (depth >= 2) throw err;
    console.warn(`  splitting ${t.join(',')} into quarters`);
    const [s, w, n, e] = t;
    const ms = +((s + n) / 2).toFixed(5);
    const mw = +((w + e) / 2).toFixed(5);
    const parts = [];
    for (const q of [[s, w, ms, mw], [s, mw, ms, e], [ms, w, n, mw], [ms, mw, n, e]]) {
      parts.push(await fetchTile(q, depth + 1));
      await sleep(1000);
    }
    return { ...parts[0], elements: parts.flatMap((p) => p.elements) };
  }
}

let done = 0;
for (const t of tiles) {
  const file = join(out, `tile_${t[0]}_${t[1]}.json`);
  done++;
  if (existsSync(file) && (await stat(file)).size > 0) continue;
  console.log(`[${done}/${tiles.length}] ${t.join(',')}`);
  await save(file, JSON.stringify(await fetchTile(t)));
  await sleep(1500); // be polite to the volunteer-run mirrors
}
await writeFile(join(out, 'manifest.json'), JSON.stringify({ bbox, step, tiles: tiles.length, fetchedAt: new Date().toISOString() }, null, 2));
console.log('done');
