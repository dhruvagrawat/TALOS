import { decodeFrame, decodeSample, FrameKind, MountPresets, encodeMessage } from '@talos/protocol';
import { allocateBandwidth, estimateKbps } from '@talos/autopilot';

/**
 * SensorHub — registry and hot path for every connected sensor.
 *
 * Design rules that keep latency low no matter how many cameras are attached:
 *  - latest-wins: we keep only the newest frame per camera; stale frames are dropped,
 *    never queued (a 300 ms old frame is worse than no frame for driving)
 *  - zero-copy: frames are kept as the received bytes and forwarded as-is to viewers
 *  - budgeted: each camera is told what fps / quality / resolution to send so the
 *    total uplink fits TALOS_BANDWIDTH_KBPS; the budget is re-balanced as feeds come and go
 */
export class SensorHub {
  constructor({ bandwidthKbps, log, onFrame, onSample, onChange }) {
    this.bandwidthKbps = bandwidthKbps;
    this.log = log;
    this.sensors = new Map();
    this.onFrame = onFrame ?? (() => {});
    this.onSample = onSample ?? (() => {});
    this.onChange = onChange ?? (() => {});
    this.nextId = 1;
    this.rebalanceTimer = setInterval(() => this.rebalance(), 2000);
    this.rebalanceTimer.unref?.();
  }

  close() {
    clearInterval(this.rebalanceTimer);
  }

  /** Register a sensor from its hello message. Returns the sensor record. */
  register(ws, hello) {
    let id = String(hello.id || `${hello.position || 'cam'}-${this.nextId++}`).replace(/[^\w.-]/g, '').slice(0, 40) || `cam-${this.nextId++}`;
    if (this.sensors.has(id)) id = `${id}-${this.nextId++}`;
    const position = hello.position in MountPresets ? hello.position : 'front';
    const preset = MountPresets[position];
    const sensor = {
      id,
      name: String(hello.name ?? id).slice(0, 60),
      source: String(hello.source ?? 'unknown').slice(0, 40), // phone | dashcam | gopro | ipcam | sim
      position,
      kinds: sensorKinds(hello.kinds),
      width: clampInt(hello.width, 64, 3840, 1280),
      height: clampInt(hello.height, 64, 2160, 720),
      fov: Number(hello.fov) > 10 && Number(hello.fov) < 200 ? Number(hello.fov) : 70,
      mount: { ...preset, ...numericFields(hello.mount, preset) },
      priority: Number.isFinite(Number(hello.priority)) ? Number(hello.priority) : preset.priority,
      onDeviceDetection: !!hello.onDeviceDetection,
      ws,
      connectedAt: Date.now(),
      stats: { frames: 0, bytes: 0, dropped: 0, fps: 0, kbps: 0, latencyMs: 0, lastFrameAt: 0, lastSampleAt: 0 },
      config: null,
      calibration: 1,
      latest: null, // latest encoded image frame (bytes, for viewers)
      latestMeta: null,
      detections: null, // {t, list}
      window: { frames: 0, bytes: 0, since: Date.now() },
    };
    this.sensors.set(id, sensor);
    this.log.info(`sensor connected: ${id} (${sensor.source}, ${position}, ${sensor.width}x${sensor.height}, fov ${sensor.fov}°)`);
    this.rebalance();
    this.onChange();
    return sensor;
  }

  unregister(id) {
    if (!this.sensors.delete(id)) return;
    this.log.info(`sensor disconnected: ${id}`);
    this.rebalance();
    this.onChange();
  }

  cameras() {
    return [...this.sensors.values()].filter((s) => s.kinds.includes('camera'));
  }

  /** Handle a binary frame from a sensor. */
  ingest(sensor, data) {
    let frame;
    try {
      frame = decodeFrame(data);
    } catch (err) {
      sensor.stats.dropped++;
      return;
    }
    const now = Date.now();
    const st = sensor.stats;
    st.frames++;
    st.bytes += frame.payload.byteLength;
    sensor.window.frames++;
    sensor.window.bytes += frame.payload.byteLength;
    // sensor clocks are not synchronised; this measures (clock offset + transport latency) — the trend is what matters
    st.latencyMs = st.latencyMs * 0.9 + Math.max(0, now - frame.timestamp) * 0.1;

    if (frame.kind === FrameKind.JPEG || frame.kind === FrameKind.WEBP) {
      st.lastFrameAt = now;
      sensor.latest = data; // latest-wins: older frames are simply overwritten
      sensor.latestMeta = { seq: frame.seq, timestamp: frame.timestamp, width: frame.width, height: frame.height, receivedAt: now, kind: frame.kind };
      this.onFrame(sensor, frame);
    } else if (frame.kind === FrameKind.DETECTIONS) {
      sensor.detections = { t: now, list: decodeSample(frame) };
      st.lastFrameAt = now;
    } else if (frame.kind === FrameKind.IMU || frame.kind === FrameKind.GNSS) {
      st.lastSampleAt = now;
      this.onSample(sensor, frame.kind, decodeSample(frame), frame.timestamp);
    }
  }

  /** Recompute per-camera fps/quality/scale and push changed configs to sensors. */
  rebalance() {
    const now = Date.now();
    const cams = this.cameras().filter((c) => c.source !== 'sim');
    for (const c of cams) {
      const secs = (now - c.window.since) / 1000;
      if (secs >= 1) {
        c.stats.fps = c.window.frames / secs;
        c.stats.kbps = (c.window.bytes * 8) / 1000 / secs;
        // self-calibrate the size model against reality
        if (c.config && c.window.frames > 2) {
          const predicted = estimateKbps(c, { ...c.config, fps: c.stats.fps }, 1);
          if (predicted > 0) c.calibration = clamp(c.calibration * 0.6 + (c.stats.kbps / predicted) * 0.4, 0.2, 4);
        }
        c.window = { frames: 0, bytes: 0, since: now };
      }
    }
    const alloc = allocateBandwidth(cams.map((c) => ({ id: c.id, priority: c.priority, width: c.width, height: c.height, calibration: c.calibration })), this.bandwidthKbps);
    for (const c of cams) {
      const a = alloc[c.id];
      if (!a) continue;
      const changed = !c.config || c.config.fps !== a.fps || c.config.quality !== a.quality || c.config.scale !== a.scale;
      c.config = a;
      if (changed && c.ws.readyState === 1) c.ws.send(encodeMessage('config', { id: c.id, ...a }));
    }
    // simulated cameras report their own stats
    for (const c of this.cameras().filter((x) => x.source === 'sim')) {
      const secs = (now - c.window.since) / 1000;
      if (secs >= 1) {
        c.stats.fps = c.window.frames / secs;
        c.stats.kbps = (c.window.bytes * 8) / 1000 / secs;
        c.window = { frames: 0, bytes: 0, since: now };
      }
    }
  }

  snapshot() {
    return [...this.sensors.values()].map((s) => ({
      id: s.id,
      name: s.name,
      source: s.source,
      position: s.position,
      kinds: s.kinds,
      width: s.width,
      height: s.height,
      fov: s.fov,
      onDeviceDetection: s.onDeviceDetection,
      config: s.config,
      stats: {
        fps: round(s.stats.fps, 1),
        kbps: Math.round(s.stats.kbps),
        latencyMs: Math.round(s.stats.latencyMs),
        frames: s.stats.frames,
        dropped: s.stats.dropped,
        ageMs: s.stats.lastFrameAt ? Date.now() - s.stats.lastFrameAt : null,
      },
      detections: s.detections?.list?.length ?? 0,
    }));
  }
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
function clampInt(v, lo, hi, d) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? clamp(n, lo, hi) : d;
}

const SENSOR_KINDS = ['camera', 'gnss', 'imu', 'can', 'lidar', 'radar'];

/** Only known kinds survive: they are shown in dashboards and drive routing of samples. */
function sensorKinds(kinds) {
  if (!Array.isArray(kinds)) return ['camera'];
  const out = [...new Set(kinds.filter((k) => SENSOR_KINDS.includes(k)))];
  return out.length ? out : ['camera'];
}

/** Mount overrides from a client: only the preset's own keys, and only finite numbers. */
function numericFields(mount, preset) {
  if (!mount || typeof mount !== 'object') return {};
  const out = {};
  for (const k of Object.keys(preset)) if (Number.isFinite(Number(mount[k])) && mount[k] !== null && mount[k] !== '') out[k] = Number(mount[k]);
  return out;
}
