#!/usr/bin/env node
/**
 * talos-log — inspect, validate, import and upload TALOS drive logs.
 *
 *   talos-log report  drive.talos.zip                 quality, calibration and driving metrics
 *   talos-log validate drive.talos.zip                exit code 1 if invalid
 *   talos-log import  --track ride.gpx|.nmea|.csv [--video front.mp4] [--camera front (name)] [--position front|rear|left|right]
 *                     [--fov 120] [--height 1.3 (camera mount height, m)] [--offset 0 (s: video start on the track clock)]
 *                     [--source dashcam] [--out ride.talos.zip]
 *   talos-log privacy drive.talos.zip [--trim 200] [--zone lat,lon,radiusM[;lat,lon,radiusM…]] [--out private.talos.zip]
 *   talos-log upload  drive.talos.zip [--fleet http://localhost:8090] [--token …]
 */
import { readFile, writeFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { DriveLog, parseTrack, createManifest } from '../src/index.js';

const [cmd, ...rest] = process.argv.slice(2);
const flags = {};
const positional = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) {
    const k = rest[i].slice(2);
    flags[k] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true;
  } else positional.push(rest[i]);
}

const C = process.stdout.isTTY ? { g: '\x1b[32m', y: '\x1b[33m', r: '\x1b[31m', d: '\x1b[2m', b: '\x1b[1m', x: '\x1b[0m' } : { g: '', y: '', r: '', d: '', b: '', x: '' };

async function load(file) {
  if (!file) throw new Error('give a .talos.zip file');
  return DriveLog.fromZip(await readFile(file));
}

function printReport(log) {
  const m = log.finalize().metrics;
  const v = log.validate();
  const col = m.score >= 70 ? C.g : m.score >= 40 ? C.y : C.r;
  console.log(`${C.b}${log.manifest.id}${C.x}  ${log.manifest.source.kind} · ${log.manifest.source.app ?? ''}  ${C.d}${log.manifest.createdAt}${C.x}`);
  console.log(`score ${col}${C.b}${m.score}/100 (${m.grade})${C.x}  ${m.accepted ? `${C.g}accepted for the dataset${C.x}` : `${C.r}not accepted${C.x}`}   ${v.ok ? `${C.g}valid${C.x}` : `${C.r}${v.errors.length} errors${C.x}`}`);
  console.log(`  breakdown   gps ${m.breakdown.gps}/30 · imu ${m.breakdown.imu}/20 · camera ${m.breakdown.camera}/30 · content ${m.breakdown.content}/20`);
  console.log(`  content     ${m.content.durationS} s · ${m.content.distanceM} m · moving ${Math.round(m.content.movingShare * 100)}% · ${m.content.records} records`);
  console.log(`  gps         ${m.gps.fixes} fixes @ ${m.gps.rateHz} Hz · accuracy p50 ${m.gps.accuracy?.p50 ?? '–'} m · ${m.gps.jumps} jumps · ${m.gps.gaps} gaps`);
  if (m.imu.samples) console.log(`  imu         ${m.imu.rateHz} Hz · g ${m.imu.gravity?.magnitude} (${m.imu.gravity?.errorPct}%) · vibration ${m.imu.vibration ?? '–'} · mount pitch ${m.imu.mount?.pitchDeg}° roll ${m.imu.mount?.rollDeg}° yaw ${m.imu.alignment?.yawDeg ?? '–'}° (${m.imu.alignment?.confidence ?? 'n/a'})`);
  for (const c of m.cameras) console.log(`  camera ${c.id.padEnd(5)} ${c.frames} frames · ${c.fps ?? '–'} fps · dropped ${c.droppedPct ?? '–'}% · jitter ${c.jitterMs ?? '–'} ms · calibration ${c.calibration}`);
  const d = m.driving;
  if (d.speedKmh) console.log(`  driving     mean ${d.speedKmh.mean} km/h · max ${d.speedKmh.max} · accel ${d.accel.minG}…${d.accel.maxG} g · hard brakes ${d.events.hardBrake} · harsh turns ${d.events.harshTurn} · smoothness ${d.smoothness}`);
  for (const i of [...v.errors, ...v.warnings]) console.log(`  ${i.level === 'error' ? C.r : C.y}${i.level}${C.x} ${i.path}: ${i.message}`);
  for (const i of m.issues) console.log(`  ${i.level === 'error' ? C.r : i.level === 'warn' ? C.y : C.d}${i.level}${C.x} ${i.message}${i.hint ? `${C.d} — ${i.hint}${C.x}` : ''}`);
  return { m, v };
}

function probeVideo(file) {
  try {
    const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,avg_frame_rate:format=duration', '-of', 'json', file], { encoding: 'utf8' });
    const j = JSON.parse(out);
    const s = j.streams?.[0] ?? {};
    const [a, b] = String(s.avg_frame_rate ?? '0/1').split('/').map(Number);
    return { width: s.width, height: s.height, fps: b ? a / b : null, duration: Number(j.format?.duration) };
  } catch {
    return null;
  }
}

async function main() {
  switch (cmd) {
    case 'report':
    case 'inspect': {
      const { v } = printReport(await load(positional[0]));
      process.exitCode = v.ok ? 0 : 1;
      break;
    }
    case 'validate': {
      const v = (await load(positional[0])).validate();
      for (const e of v.errors) console.log(`error ${e.path}: ${e.message}`);
      console.log(v.ok ? 'valid' : 'invalid');
      process.exitCode = v.ok ? 0 : 1;
      break;
    }
    case 'import': {
      if (!flags.track) throw new Error('import needs --track <file.gpx|.nmea|.csv>');
      const parsed = parseTrack(flags.track, await readFile(flags.track, 'utf8'));
      if (!parsed.records.length) throw new Error(`no GPS fixes found in ${flags.track}`);
      const cameraId = flags.camera ?? 'front';
      const cameras = [];
      const files = new Map();
      const records = [...parsed.records];
      if (flags.video) {
        const probe = probeVideo(flags.video) ?? {};
        const fps = Number(flags.fps ?? probe.fps ?? 30);
        const duration = Number(flags.duration ?? probe.duration);
        if (!Number.isFinite(duration)) throw new Error('could not read the video duration (install ffprobe or pass --duration seconds)');
        const name = `video/${cameraId}${extname(flags.video) || '.mp4'}`;
        files.set(name, new Uint8Array(await readFile(flags.video)));
        cameras.push({ id: cameraId, position: flags.position ?? 'front', fov: Number(flags.fov ?? 120), width: probe.width ?? Number(flags['video-width'] ?? 1920), height: probe.height ?? Number(flags['video-height'] ?? 1080), fps, video: name, orientation: 'vehicle', mount: { x: 1.5, y: 0, z: Number(flags['mount-height'] ?? flags.height ?? 1.3), yaw: 0, pitch: Number(flags.pitch ?? 0), roll: 0 } });
        // the video's first frame is at --offset seconds on the track's clock (dashcam clocks drift)
        const offsetMs = Number(flags.offset ?? 0) * 1000;
        const n = Math.floor(duration * fps);
        for (let i = 0; i < n; i++) records.push({ t: Math.max(0, offsetMs + (i * 1000) / fps), type: 'frame', camera: cameraId, index: i, pts: i / fps });
      }
      const log = new DriveLog(
        createManifest({
          createdAt: parsed.startTime ?? new Date().toISOString(),
          source: { kind: flags.source ?? (flags.video ? 'dashcam' : 'other'), app: 'talos-log import', device: flags.device ?? null },
          cameras,
          sensors: { gps: { from: parsed.format, file: basename(flags.track) } },
          region: { country: flags.country ?? null, city: flags.city ?? null },
          license: flags.license ?? 'CC-BY-4.0',
        }),
        records.sort((a, b) => a.t - b.t),
        files,
      );
      const out = flags.out ?? `${basename(flags.track).replace(/\.[^.]+$/, '')}.talos.zip`;
      const zip = log.finalize().toZip();
      await writeFile(out, zip);
      printReport(log);
      console.log(`\nwrote ${out} (${(zip.length / 1e6).toFixed(1)} MB)`);
      break;
    }
    case 'privacy': {
      const zones = typeof flags.zone === 'string'
        ? flags.zone.split(';').filter(Boolean).map((z) => {
            const [lat, lon, radiusM] = z.split(',').map(Number);
            if (![lat, lon, radiusM].every(Number.isFinite) || radiusM <= 0) throw new Error(`bad --zone "${z}" (expected lat,lon,radiusM)`);
            return { lat, lon, radiusM };
          })
        : [];
      const log = (await load(positional[0])).privacy({ trimEndsM: Number(flags.trim ?? 200), zones });
      const out = flags.out ?? positional[0].replace(/(\.talos)?\.zip$/, '.private.talos.zip');
      await writeFile(out, log.toZip());
      console.log(`removed ${log.removed} records near the start and end; wrote ${out}`);
      break;
    }
    case 'upload': {
      const file = positional[0];
      const log = await load(file);
      const v = log.validate();
      if (!v.ok) throw new Error(`refusing to upload an invalid log: ${v.errors[0].path}: ${v.errors[0].message}`);
      const fleet = flags.fleet ?? process.env.TALOS_FLEET_URL ?? 'http://localhost:8090';
      const size = (await stat(file)).size;
      const res = await fetch(`${fleet.replace(/\/$/, '')}/v1/contributions`, {
        method: 'POST',
        headers: { 'content-type': 'application/zip', 'content-length': String(size), ...(flags.token || process.env.TALOS_FLEET_TOKEN ? { authorization: `Bearer ${flags.token ?? process.env.TALOS_FLEET_TOKEN}` } : {}) },
        body: await readFile(file),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`fleet refused the upload (${res.status}): ${body.error ?? JSON.stringify(body)}`);
      if (body.duplicate) console.log(`already uploaded: ${body.id ?? log.manifest.id} · the fleet kept the first copy`);
      else console.log(`uploaded: ${body.id} · score ${body.score} (${body.grade}) · ${body.accepted ? 'accepted' : 'kept for review'}`);
      break;
    }
    default:
      if (cmd && !['help', '--help', '-h'].includes(cmd)) console.error(`unknown command "${cmd}"\n`);
      console.log((await readFile(new URL(import.meta.url), 'utf8')).split('*/')[0].replace(/^#!.*\n\/\*\*\n?/, '').replace(/^ \* ?/gm, ''));
      process.exitCode = cmd && !['help', '--help', '-h'].includes(cmd) ? 2 : 0;
  }
}

main().catch((err) => {
  console.error(`talos-log: ${err.message}`);
  process.exitCode = 1;
});
