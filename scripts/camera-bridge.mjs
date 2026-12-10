#!/usr/bin/env node
/**
 * TALOS camera bridge — connect ANY video source ffmpeg can read to TALOS Core:
 * RTSP/ONVIF IP cameras, dashcams with Wi-Fi streaming, GoPro (webcam mode / UDP preview),
 * HDMI capture sticks, USB webcams, or a recorded video file for replay testing.
 *
 *   node scripts/camera-bridge.mjs --input rtsp://user:pass@192.168.1.50/stream1 --position front --fov 110
 *   node scripts/camera-bridge.mjs --input /dev/video0 --position rear  --fov 120          (Linux webcam / capture stick)
 *   node scripts/camera-bridge.mjs --input udp://@:8554 --position left --fov 118 --name gopro-left
 *   node scripts/camera-bridge.mjs --input drive.mp4 --position front --realtime            (replay a recording)
 *
 * ffmpeg decodes, scales and re-encodes to JPEG at the frame rate / quality / scale the
 * Core assigns; frames are split on JPEG markers and sent as TALOS binary frames.
 * When the Core changes the budget, ffmpeg is restarted with the new settings.
 */
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { encodeFrame, FrameKind, MountPresets } from '../packages/protocol/src/index.js';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
    return acc;
  }, []),
);
if (!args.input) {
  console.error('usage: camera-bridge --input <rtsp://… | /dev/video0 | file.mp4 | udp://…> [--position front] [--fov 90] [--width 1280 --height 720] [--core ws://localhost:8080/ws/sensor] [--name n] [--realtime]');
  process.exit(1);
}
const core = args.core ?? 'ws://localhost:8080/ws/sensor';
const position = args.position ?? 'front';
const width = Number(args.width ?? 1280);
const height = Number(args.height ?? 720);
const fov = Number(args.fov ?? 90);
let config = { fps: Number(args.fps ?? 10), quality: 0.6, scale: 1 };
let ws;
let ff;
let seq = 0;
let sent = 0;
let bytes = 0;

function inputArgs(input) {
  const a = ['-hide_banner', '-loglevel', 'error'];
  if (String(input).startsWith('rtsp://')) a.push('-rtsp_transport', 'tcp', '-fflags', 'nobuffer', '-flags', 'low_delay');
  if (String(input).startsWith('/dev/video')) a.push('-f', 'v4l2');
  if (args.realtime) a.push('-re');
  if (args.loop) a.push('-stream_loop', '-1');
  if (String(input).startsWith('lavfi:')) return [...a, '-f', 'lavfi', '-i', input.slice(6)];
  return [...a, '-i', input];
}

function startFfmpeg() {
  ff?.kill('SIGKILL');
  const w = Math.round((width * config.scale) / 2) * 2;
  const h = Math.round((height * config.scale) / 2) * 2;
  const q = Math.round(2 + (1 - config.quality) * 20); // ffmpeg mjpeg qscale: 2 (best) .. 31
  ff = spawn('ffmpeg', [...inputArgs(args.input), '-an', '-vf', `fps=${config.fps},scale=${w}:${h}`, '-c:v', 'mjpeg', '-q:v', String(q), '-f', 'image2pipe', 'pipe:1'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let buf = Buffer.alloc(0);
  ff.stdout.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    // split concatenated JPEGs on SOI (FFD8) / EOI (FFD9) markers
    for (;;) {
      const start = buf.indexOf(Buffer.from([0xff, 0xd8]));
      if (start < 0) {
        buf = Buffer.alloc(0);
        break;
      }
      const end = buf.indexOf(Buffer.from([0xff, 0xd9]), start + 2);
      if (end < 0) {
        buf = buf.subarray(start);
        break;
      }
      const jpeg = buf.subarray(start, end + 2);
      buf = buf.subarray(end + 2);
      if (ws?.readyState === 1 && ws.bufferedAmount < 512 * 1024) {
        ws.send(encodeFrame({ kind: FrameKind.JPEG, seq: seq++, width: w, height: h }, jpeg));
        sent++;
        bytes += jpeg.length;
      }
    }
  });
  ff.on('exit', (code, sig) => {
    if (sig !== 'SIGKILL') {
      console.error(`ffmpeg exited (${code ?? sig}); restarting in 2 s`);
      setTimeout(startFfmpeg, 2000);
    }
  });
}

function connect() {
  ws = new WebSocket(core);
  ws.on('open', () => {
    ws.send(JSON.stringify({ type: 'hello', name: args.name ?? `bridge ${position}`, source: args.source ?? 'ipcam', position, width, height, fov, mount: { ...MountPresets[position], ...(args.height_m ? { z: Number(args.height_m) } : {}) }, kinds: ['camera'] }));
    console.log(`connected to ${core} as ${position} camera`);
  });
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    const m = JSON.parse(data.toString());
    if (m.type === 'config' && (m.fps !== config.fps || m.quality !== config.quality || m.scale !== config.scale)) {
      config = { fps: m.fps, quality: m.quality, scale: m.scale };
      console.log(`core budget: ${m.fps} fps, quality ${m.quality}, scale ${m.scale} (~${m.kbps} kbps)`);
      startFfmpeg();
    }
  });
  ws.on('close', () => {
    console.error('disconnected from core; retrying in 2 s');
    setTimeout(connect, 2000);
  });
  ws.on('error', () => {});
}

connect();
startFfmpeg();
setInterval(() => {
  if (sent) process.stdout.write(`\r${sent} fps · ${Math.round((bytes * 8) / 1000)} kbps   `);
  sent = 0;
  bytes = 0;
}, 1000);
for (const sig of ['SIGINT', 'SIGTERM'])
  process.on(sig, () => {
    ff?.kill('SIGKILL');
    process.exit(0);
  });
