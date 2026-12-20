/**
 * Turn other formats into TALOS telemetry records ({t, type: 'gps', ...}).
 *
 *  - GPX 1.0/1.1 (most dashcam players, phone trackers, Garmin) incl. speed/course extensions
 *  - NMEA 0183 ($GPRMC / $GNRMC, $GPGGA / $GNGGA) — many dashcams embed or side-car this
 *  - CSV with a header row (time/timestamp, lat/latitude, lon/lng/longitude, speed, heading, alt, acc)
 *
 * `t` is milliseconds from the first fix; the absolute start time is returned as `startTime`.
 */

const KNOT = 0.514444;

export function parseGPX(text) {
  const pts = [];
  const re = /<trkpt\b([^>]*)>([\s\S]*?)<\/trkpt>|<trkpt\b([^>]*)\/>/g;
  let m;
  while ((m = re.exec(text))) {
    const attrs = m[1] ?? m[3];
    const body = m[2] ?? '';
    const lat = Number(attrs.match(/lat="([^"]+)"/)?.[1]);
    const lon = Number(attrs.match(/lon="([^"]+)"/)?.[1]);
    const time = body.match(/<time>([^<]+)<\/time>/)?.[1];
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !time) continue;
    const tag = (name) => {
      const v = body.match(new RegExp(`<(?:\\w+:)?${name}>([^<]+)</(?:\\w+:)?${name}>`))?.[1];
      return v != null ? Number(v) : undefined;
    };
    const rec = { ms: Date.parse(time), lat, lon };
    const ele = tag('ele');
    if (Number.isFinite(ele)) rec.alt = ele;
    const speed = tag('speed');
    if (Number.isFinite(speed)) rec.speed = speed;
    const course = tag('course');
    if (Number.isFinite(course)) rec.heading = course;
    const hdop = tag('hdop');
    if (Number.isFinite(hdop)) rec.acc = hdop * 5; // rough: HDOP × typical UERE
    const sat = tag('sat');
    if (Number.isFinite(sat)) rec.sats = sat;
    if (Number.isFinite(rec.ms)) pts.push(rec);
  }
  return finish(pts, 'gpx');
}

/** NMEA checksum: XOR of all characters between $ and * */
function nmeaOk(line) {
  const star = line.indexOf('*');
  if (star < 0) return true; // some loggers omit it
  let x = 0;
  for (let i = 1; i < star; i++) x ^= line.charCodeAt(i);
  return x === parseInt(line.slice(star + 1, star + 3), 16);
}

function nmeaCoord(v, hemi) {
  if (!v) return NaN;
  const dot = v.indexOf('.');
  const degLen = dot - 2;
  const deg = Number(v.slice(0, degLen));
  const min = Number(v.slice(degLen));
  const out = deg + min / 60;
  return hemi === 'S' || hemi === 'W' ? -out : out;
}

export function parseNMEA(text) {
  const pts = [];
  let lastGGA = null;
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.slice(raw.indexOf('$'));
    if (!line.startsWith('$')) continue;
    if (!nmeaOk(line)) {
      skipped++;
      continue;
    }
    const f = line.split('*')[0].split(',');
    const kind = f[0].slice(3);
    if (kind === 'GGA') {
      lastGGA = { time: f[1], hdop: Number(f[8]), alt: Number(f[9]), sats: Number(f[7]), fix: Number(f[6]) };
    } else if (kind === 'RMC') {
      if (f[2] !== 'A') continue; // void fix
      const time = f[1];
      const date = f[9];
      if (!time || !date || date.length < 6) continue;
      const ms = Date.UTC(2000 + Number(date.slice(4, 6)), Number(date.slice(2, 4)) - 1, Number(date.slice(0, 2)), Number(time.slice(0, 2)), Number(time.slice(2, 4)), Number(time.slice(4)) | 0, Math.round((Number(time.slice(4)) % 1) * 1000));
      const rec = { ms, lat: nmeaCoord(f[3], f[4]), lon: nmeaCoord(f[5], f[6]) };
      if (f[7]) rec.speed = Number(f[7]) * KNOT;
      if (f[8]) rec.heading = Number(f[8]);
      if (lastGGA && lastGGA.time === time) {
        if (Number.isFinite(lastGGA.alt)) rec.alt = lastGGA.alt;
        if (Number.isFinite(lastGGA.hdop)) rec.acc = lastGGA.hdop * 5;
        if (Number.isFinite(lastGGA.sats)) rec.sats = lastGGA.sats;
      }
      if (Number.isFinite(rec.lat) && Number.isFinite(rec.lon)) pts.push(rec);
    }
  }
  const out = finish(pts, 'nmea');
  out.skipped = skipped;
  return out;
}

const COLS = {
  time: ['time', 'timestamp', 'datetime', 'date_time', 'utc', 't', 'time_ms', 'ms'],
  lat: ['lat', 'latitude'],
  lon: ['lon', 'lng', 'long', 'longitude'],
  speed: ['speed', 'speed_ms', 'speed_mps', 'velocity'],
  speedKmh: ['speed_kmh', 'speed_kph', 'kmh', 'kph'],
  heading: ['heading', 'course', 'bearing', 'direction'],
  alt: ['alt', 'altitude', 'elevation', 'ele'],
  acc: ['acc', 'accuracy', 'hacc', 'horizontal_accuracy'],
};

export function parseCSV(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  if (lines.length < 2) return finish([], 'csv');
  const sep = [',', ';', '\t'].map((s) => [s, lines[0].split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const head = lines[0].split(sep).map((h) => h.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/_+$/, ''));
  const col = (k) => head.findIndex((h) => COLS[k].includes(h));
  const ci = Object.fromEntries(Object.keys(COLS).map((k) => [k, col(k)]));
  if (ci.lat < 0 || ci.lon < 0 || ci.time < 0) throw new Error(`CSV needs time, lat and lon columns (found: ${head.join(', ')})`);
  const pts = [];
  for (const line of lines.slice(1)) {
    const f = line.split(sep).map((x) => x.trim());
    const tv = f[ci.time];
    const num = Number(tv);
    // epoch seconds, epoch ms, ms-from-start, or an ISO date
    const ms = Number.isFinite(num) ? (num > 1e12 ? num : num > 1e9 ? num * 1000 : num) : Date.parse(tv);
    const rec = { ms, lat: Number(f[ci.lat]), lon: Number(f[ci.lon]) };
    if (ci.speed >= 0 && f[ci.speed] !== '') rec.speed = Number(f[ci.speed]);
    else if (ci.speedKmh >= 0 && f[ci.speedKmh] !== '') rec.speed = Number(f[ci.speedKmh]) / 3.6;
    for (const k of ['heading', 'alt', 'acc']) if (ci[k] >= 0 && f[ci[k]] !== '') rec[k] = Number(f[ci[k]]);
    if (Number.isFinite(rec.ms) && Number.isFinite(rec.lat) && Number.isFinite(rec.lon)) pts.push(rec);
  }
  return finish(pts, 'csv');
}

/** Pick the parser from the file name / content. */
export function parseTrack(name, text) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.gpx') || text.includes('<gpx')) return parseGPX(text);
  if (lower.endsWith('.nmea') || /^\s*\$G[PNL]/m.test(text)) return parseNMEA(text);
  return parseCSV(text);
}

function finish(pts, format) {
  pts.sort((a, b) => a.ms - b.ms);
  // drop duplicate timestamps (common when RMC repeats while the receiver has no new fix)
  const uniq = pts.filter((p, i) => i === 0 || p.ms !== pts[i - 1].ms);
  const startMs = uniq[0]?.ms ?? null;
  const records = uniq.map(({ ms, ...rest }) => ({ t: ms - startMs, type: 'gps', ...rest }));
  return { format, startTime: startMs != null && startMs > 1e11 ? new Date(startMs).toISOString() : null, records };
}
