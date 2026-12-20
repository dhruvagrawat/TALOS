/** Loading and decoding of compiled OSM worlds (see tools/osm/compile.mjs). */

/** fetch a .json.gz file and parse it (works on any static host: no content-encoding needed) */
export async function fetchGz(url, { signal } = {}) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  // some servers/CDNs transparently decompress .gz files; detect the gzip magic number
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text());
  }
  return JSON.parse(new TextDecoder().decode(buf));
}

/** undo delta encoding of a flat [x, y, ...] (stride 2) or [x, y, z, ...] (stride 3) array */
export function undelta(arr, stride) {
  const out = new Float64Array(arr.length);
  for (let i = 0; i < arr.length; i++) out[i] = i >= stride ? out[i - stride] + arr[i] : arr[i];
  return out;
}

/** decode a tile-relative polyline into world metres: [{x, y, z}] */
export function decodePts(p, i, j, tileSize, withZ) {
  const stride = withZ ? 3 : 2;
  const raw = undelta(p, stride);
  const ox = i * tileSize;
  const oy = j * tileSize;
  const out = [];
  for (let k = 0; k < raw.length; k += stride) out.push({ x: ox + raw[k] / 10, y: oy + raw[k + 1] / 10, z: withZ ? raw[k + 2] / 100 : 0 });
  return out;
}

/** cumulative sum of a delta-encoded 1-D array */
export function cumsum(arr) {
  const out = new Float64Array(arr.length);
  let acc = 0;
  for (let i = 0; i < arr.length; i++) out[i] = acc += arr[i];
  return out;
}
