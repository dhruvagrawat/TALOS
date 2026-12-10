/**
 * Perception backends turn camera frames into 2D detections:
 *   { cls: 'car'|'person'|'truck'|'bus'|'bicycle'|'motorcycle'|'traffic_light'|'stop_sign',
 *     score: 0..1, bbox: [x, y, w, h] (pixels of the original image), state?: 'red'|'yellow'|'green' }
 *
 * passthrough  detections are produced upstream — by the simulator, or on the phone itself
 *              (the camera page can run a detector on-device). Zero server cost.
 * http         POST each frame (latest-wins, one in flight per camera) to an inference
 *              service such as ml/serve (YOLO). Scales to a GPU box or a Jetson on the LAN.
 */
export function createPerception(config, log) {
  if (config.perception === 'http') return new HttpPerception(config.perceptionUrl, log);
  return new PassthroughPerception();
}

class PassthroughPerception {
  name = 'passthrough';
  submit() {}
  stats() {
    return { backend: this.name };
  }
}

class HttpPerception {
  name = 'http';
  constructor(url, log) {
    this.url = url;
    this.log = log;
    this.inflight = new Set();
    this.pending = new Map(); // sensorId -> frame awaiting a free slot (latest-wins)
    this.latencyMs = 0;
    this.errors = 0;
    this.lastErrorLog = 0;
  }

  submit(sensor, frame) {
    if (sensor.onDeviceDetection) return; // the sensor does its own inference
    if (this.inflight.has(sensor.id)) {
      this.pending.set(sensor.id, { sensor, frame });
      return;
    }
    this.#run(sensor, frame);
  }

  async #run(sensor, frame) {
    this.inflight.add(sensor.id);
    const started = Date.now();
    try {
      const res = await fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'image/jpeg', 'x-talos-sensor': sensor.id },
        body: frame.payload,
        signal: AbortSignal.timeout(1000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      const sx = sensor.width / (frame.width || sensor.width);
      const sy = sensor.height / (frame.height || sensor.height);
      // rescale detections from the (possibly downscaled) frame to the calibrated resolution
      const list = (body.detections ?? []).map((d) => ({ ...d, bbox: [d.bbox[0] * sx, d.bbox[1] * sy, d.bbox[2] * sx, d.bbox[3] * sy] }));
      sensor.detections = { t: Date.now(), list };
      this.latencyMs = this.latencyMs * 0.8 + (Date.now() - started) * 0.2;
    } catch (err) {
      this.errors++;
      if (Date.now() - this.lastErrorLog > 5000) {
        this.log.warn(`perception backend error (${this.url}): ${err.message}`);
        this.lastErrorLog = Date.now();
      }
    } finally {
      this.inflight.delete(sensor.id);
      const next = this.pending.get(sensor.id);
      if (next) {
        this.pending.delete(sensor.id);
        this.#run(next.sensor, next.frame);
      }
    }
  }

  stats() {
    return { backend: this.name, url: this.url, latencyMs: Math.round(this.latencyMs), errors: this.errors };
  }
}
