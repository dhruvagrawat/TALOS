import { encodeFrame, encodeGnss, encodeImu, FrameKind, MountPresets } from '../../../packages/protocol/src/index.js';

/**
 * TALOS camera node — turns any browser with a camera into a TALOS sensor.
 *
 *  - streams JPEG frames over a WebSocket as compact binary frames
 *  - obeys the fps / quality / scale the Core assigns (bandwidth budget)
 *  - latest-frame-wins: if the network is slow, frames are skipped, never queued
 *  - optional GPS + IMU (DeviceMotion) for localisation
 *  - optional on-device object detection (TensorFlow.js COCO-SSD)
 */
const $ = (id) => document.getElementById(id);
const video = $('video');
const overlay = $('overlay');
const work = document.createElement('canvas');
const store = (k, v) => (v === undefined ? localStorage.getItem(`talos.cam.${k}`) : localStorage.setItem(`talos.cam.${k}`, v));

const defaultUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host || 'localhost:8080'}/ws/sensor`;
$('url').value = store('url') ?? (location.port === '8080' || location.port === '8443' ? defaultUrl : 'ws://localhost:8080/ws/sensor');
for (const k of ['position', 'fov', 'res', 'height', 'name']) if (store(k)) $(k).value = store(k);

let ws = null;
let stream = null;
let running = false;
let config = { fps: 10, quality: 0.6, scale: 1 };
let seq = 0;
let busy = false;
let lastSent = 0;
let sentFrames = 0;
let sentBytes = 0;
let rtt = null;
let geoWatch = null;
let detector = null;
let lastDetections = [];
let wakeLock = null;
let reconnectTimer = null;
let backoff = 1000;

function log(msg) {
  const li = document.createElement('li');
  li.textContent = `${new Date().toLocaleTimeString()}  ${msg}`;
  $('log').prepend(li);
  while ($('log').children.length > 12) $('log').lastChild.remove();
}

function setConn(text, cls) {
  $('conn').textContent = text;
  $('conn').className = `pill ${cls}`;
}

async function listCameras() {
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    const sel = $('device');
    const keep = sel.value;
    sel.innerHTML = '<option value="">Rear / environment camera</option>' + devs.map((d, i) => `<option value="${d.deviceId}">${d.label || `Camera ${i + 1}`}</option>`).join('');
    sel.value = keep;
  } catch {
    /* permissions not granted yet */
  }
}
listCameras();

$('setup').addEventListener('submit', async (e) => {
  e.preventDefault();
  for (const k of ['url', 'position', 'fov', 'res', 'height', 'name']) store(k, $(k).value);
  try {
    await start();
  } catch (err) {
    log(`error: ${err.message}`);
    alert(`Could not start: ${err.message}`);
    stop();
  }
});
$('stop').onclick = () => stop();

async function start() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('camera API unavailable — open this page over https:// or on localhost');
  const [w, h] = $('res').value.split('x').map(Number);
  const deviceId = $('device').value;
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: deviceId ? { deviceId: { exact: deviceId }, width: { ideal: w }, height: { ideal: h } } : { facingMode: { ideal: 'environment' }, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } },
  });
  video.srcObject = stream;
  await video.play();
  listCameras();
  document.body.classList.add('live');
  running = true;
  $('start').disabled = true;
  $('stop').disabled = false;
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
  } catch {
    /* not supported */
  }
  if ($('gps').checked) startSensors();
  if ($('ondevice').checked) loadDetector();
  connect();
  pump();
}

function stop() {
  running = false;
  clearTimeout(reconnectTimer);
  ws?.close();
  ws = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  if (geoWatch !== null) navigator.geolocation.clearWatch(geoWatch);
  geoWatch = null;
  window.removeEventListener('devicemotion', onMotion);
  wakeLock?.release?.();
  document.body.classList.remove('live');
  $('start').disabled = false;
  $('stop').disabled = true;
  setConn('offline', 'off');
}

function connect() {
  if (!running) return;
  const settings = video.getVideoTracks?.()[0]?.getSettings?.() ?? {};
  const width = video.videoWidth || settings.width || 1280;
  const height = video.videoHeight || settings.height || 720;
  const position = $('position').value;
  setConn('connecting', 'warn');
  ws = new WebSocket($('url').value);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => {
    backoff = 1000;
    ws.send(JSON.stringify({
      type: 'hello',
      t: Date.now(),
      role: 'sensor',
      name: $('name').value || `${/iPhone|Android/.test(navigator.userAgent) ? 'phone' : 'camera'} (${position})`,
      source: /iPhone|iPad|Android/.test(navigator.userAgent) ? 'phone' : 'webcam',
      position,
      width,
      height,
      fov: Number($('fov').value),
      mount: { ...MountPresets[position], z: Number($('height').value) },
      kinds: ['camera', ...($('gps').checked ? ['gnss', 'imu'] : [])],
      onDeviceDetection: $('ondevice').checked,
    }));
    log(`connected to ${$('url').value} as ${position} camera (${width}×${height})`);
  };
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') return;
    const m = JSON.parse(e.data);
    if (m.type === 'config') {
      config = { fps: m.fps, quality: m.quality, scale: m.scale };
      $('cfg').textContent = `budget ${m.fps} fps · q${m.quality} · ×${m.scale} · ~${m.kbps} kbps`;
      log(`core assigned ${m.fps} fps, quality ${m.quality}, scale ${m.scale}`);
    } else if (m.type === 'hello') {
      setConn(`live · ${m.id}`, 'on');
      if (m.config) config = { fps: m.config.fps, quality: m.config.quality, scale: m.config.scale };
    } else if (m.type === 'pong') rtt = Date.now() - m.echo;
  };
  ws.onclose = () => {
    if (!running) return;
    setConn('reconnecting', 'warn');
    reconnectTimer = setTimeout(connect, backoff);
    backoff = Math.min(15000, backoff * 1.7);
  };
  ws.onerror = () => log('connection error');
}

setInterval(() => ws?.readyState === 1 && ws.send(JSON.stringify({ type: 'ping', t: Date.now() })), 2000);

/** Capture loop: paced by the budget, skips (never queues) when the link is busy. */
function pump() {
  if (!running) return;
  const now = performance.now();
  const interval = 1000 / Math.max(1, config.fps);
  if (now - lastSent >= interval && !busy && ws?.readyState === 1 && ws.bufferedAmount < 256 * 1024 && video.videoWidth) {
    lastSent = now;
    sendFrame();
  }
  if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(pump);
  else setTimeout(pump, 15);
}

async function sendFrame() {
  busy = true;
  try {
    const capturedAt = Date.now();
    const w = Math.round(video.videoWidth * config.scale);
    const h = Math.round(video.videoHeight * config.scale);
    work.width = w;
    work.height = h;
    const ctx = work.getContext('2d');
    ctx.drawImage(video, 0, 0, w, h);
    const blob = await new Promise((r) => work.toBlob(r, 'image/jpeg', config.quality));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (ws?.readyState !== 1) return;
    ws.send(encodeFrame({ kind: FrameKind.JPEG, seq: seq++, timestamp: capturedAt, width: w, height: h }, bytes));
    sentFrames++;
    sentBytes += bytes.byteLength;
    if (detector) await detect(capturedAt);
  } finally {
    busy = false;
  }
}

// ------------------------------------------------------------------ GPS + IMU
function startSensors() {
  if ('geolocation' in navigator) {
    geoWatch = navigator.geolocation.watchPosition(
      (p) => {
        const c = p.coords;
        $('s-gps').textContent = c.accuracy.toFixed(0);
        if (ws?.readyState === 1)
          ws.send(encodeGnss({ lat: c.latitude, lon: c.longitude, alt: c.altitude ?? 0, accuracy: c.accuracy, speed: c.speed ?? NaN, heading: c.heading ?? NaN }, seq++, p.timestamp));
      },
      (err) => log(`GPS: ${err.message}`),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
    );
  }
  const attach = () => window.addEventListener('devicemotion', onMotion);
  if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
    DeviceMotionEvent.requestPermission().then((s) => s === 'granted' && attach()).catch(() => {});
  } else attach();
}

let lastImu = 0;
function onMotion(e) {
  const now = performance.now();
  if (now - lastImu < 20 || ws?.readyState !== 1) return; // 50 Hz is plenty
  lastImu = now;
  const a = e.accelerationIncludingGravity ?? {};
  const g = e.rotationRate ?? {};
  const d2r = Math.PI / 180;
  ws.send(encodeImu({ ax: a.x ?? 0, ay: a.y ?? 0, az: a.z ?? 0, gx: (g.beta ?? 0) * d2r, gy: (g.gamma ?? 0) * d2r, gz: (g.alpha ?? 0) * d2r }, seq++));
}

// ------------------------------------------------------------------ on-device detection
const COCO = { person: 'person', car: 'car', truck: 'truck', bus: 'bus', bicycle: 'bicycle', motorcycle: 'motorcycle', 'traffic light': 'traffic_light', 'stop sign': 'stop_sign' };
async function loadDetector() {
  try {
    log('loading on-device detector (TensorFlow.js COCO-SSD)…');
    await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js');
    await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js');
    detector = await window.cocoSsd.load({ base: 'lite_mobilenet_v2' });
    log('on-device detector ready');
  } catch (err) {
    log(`detector unavailable: ${err.message}`);
  }
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`failed to load ${src}`));
    document.head.append(s);
  });
}

async function detect(capturedAt) {
  const preds = await detector.detect(video, 20, 0.4);
  const sx = 1;
  lastDetections = preds
    .filter((p) => COCO[p.class])
    .map((p) => {
      const d = { cls: COCO[p.class], score: +p.score.toFixed(2), bbox: p.bbox.map((v) => +(v * sx).toFixed(1)) };
      if (d.cls === 'traffic_light') d.state = lightColor(p.bbox);
      return d;
    });
  $('s-det').textContent = lastDetections.length;
  drawOverlay();
  if (ws?.readyState === 1) ws.send(encodeFrame({ kind: FrameKind.DETECTIONS, seq: seq++, timestamp: capturedAt }, new TextEncoder().encode(JSON.stringify(lastDetections))));
}

/** Crude traffic-light colour classifier: which third of the housing is brightest and in what hue. */
function lightColor([x, y, w, h]) {
  const c = document.createElement('canvas');
  c.width = 12;
  c.height = 30;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, x, y, w, h, 0, 0, 12, 30);
  const px = ctx.getImageData(0, 0, 12, 30).data;
  let r = 0;
  let g = 0;
  let yel = 0;
  for (let i = 0; i < px.length; i += 4) {
    const [R, G, B] = [px[i], px[i + 1], px[i + 2]];
    if (R + G + B < 300) continue;
    if (R > 180 && G < 120) r++;
    else if (G > 170 && R < 140) g++;
    else if (R > 180 && G > 140 && B < 100) yel++;
  }
  const max = Math.max(r, g, yel);
  if (max < 3) return 'unknown';
  return max === r ? 'red' : max === g ? 'green' : 'yellow';
}

function drawOverlay() {
  const r = overlay.getBoundingClientRect();
  overlay.width = r.width * devicePixelRatio;
  overlay.height = r.height * devicePixelRatio;
  const ctx = overlay.getContext('2d');
  const scale = Math.min(overlay.width / video.videoWidth, overlay.height / video.videoHeight);
  const ox = (overlay.width - video.videoWidth * scale) / 2;
  const oy = (overlay.height - video.videoHeight * scale) / 2;
  ctx.lineWidth = 2 * devicePixelRatio;
  ctx.font = `${12 * devicePixelRatio}px ui-monospace, monospace`;
  for (const d of lastDetections) {
    const [x, y, w, h] = d.bbox;
    ctx.strokeStyle = d.cls === 'person' ? '#ffcc33' : '#2ee6d6';
    ctx.strokeRect(ox + x * scale, oy + y * scale, w * scale, h * scale);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.fillText(`${d.cls}${d.state ? ' ' + d.state : ''} ${(d.score * 100).toFixed(0)}%`, ox + x * scale + 3, oy + y * scale - 4);
  }
}

// ------------------------------------------------------------------ stats
setInterval(() => {
  $('s-fps').textContent = sentFrames;
  $('s-kbps').textContent = Math.round((sentBytes * 8) / 1000);
  $('s-rtt').textContent = rtt ?? '—';
  $('sent').textContent = running ? `${video.videoWidth}×${video.videoHeight} → ×${config.scale}` : '—';
  sentFrames = 0;
  sentBytes = 0;
}, 1000);

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && running && !wakeLock) {
    try {
      wakeLock = await navigator.wakeLock?.request('screen');
    } catch {
      /* ignore */
    }
  }
});
