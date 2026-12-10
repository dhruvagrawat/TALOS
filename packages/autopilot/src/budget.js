/**
 * Bandwidth budget allocator.
 *
 * Phones, dashcams and action cams on Wi-Fi/LTE share a finite uplink. Rather than
 * letting every feed fight for it (and blow up latency), the core assigns each
 * camera a frame rate, JPEG quality and resolution scale proportional to how
 * important its viewpoint is for driving (front > sides > rear > cabin).
 *
 * The estimate is intentionally simple: bits/pixel as a function of JPEG quality.
 * The core feeds back the measured size of real frames via `calibration` so the
 * model self-corrects for each camera and scene.
 */
export function estimateKbps({ width, height }, { fps, quality, scale }, calibration = 1) {
  const bpp = (0.25 + 1.6 * quality * quality) * calibration;
  return (width * height * scale * scale * bpp * fps) / 1000;
}

const LADDER = [
  { quality: 0.75, scale: 1.0 },
  { quality: 0.6, scale: 1.0 },
  { quality: 0.6, scale: 0.75 },
  { quality: 0.5, scale: 0.75 },
  { quality: 0.5, scale: 0.5 },
  { quality: 0.4, scale: 0.5 },
  { quality: 0.35, scale: 0.4 },
];

/**
 * @param {{id:string, priority:number, width:number, height:number, maxFps?:number, minFps?:number, calibration?:number}[]} sensors
 * @param {number} totalKbps
 * @returns {Record<string,{fps:number, quality:number, scale:number, kbps:number}>}
 */
export function allocateBandwidth(sensors, totalKbps) {
  const out = {};
  if (!sensors.length) return out;
  const weights = sensors.map((s) => Math.max(0.5, s.priority ?? 1) ** 1.5);
  const sum = weights.reduce((a, b) => a + b, 0);
  sensors.forEach((s, i) => {
    const share = (totalKbps * weights[i]) / sum;
    const maxFps = s.maxFps ?? (s.priority >= 4 ? 30 : 15);
    const minFps = s.minFps ?? 2;
    let pick = null;
    // prefer frame rate for high-priority (motion matters), resolution for low-priority
    const fpsSteps = [maxFps, Math.round(maxFps * 0.66), Math.round(maxFps / 2), Math.round(maxFps / 3), 5, minFps]
      .filter((f, k, arr) => f >= minFps && arr.indexOf(f) === k);
    outer: for (const fps of fpsSteps) {
      for (const rung of LADDER) {
        const cfg = { fps, ...rung };
        const kbps = estimateKbps(s, cfg, s.calibration ?? 1);
        if (kbps <= share) {
          pick = { ...cfg, kbps };
          break outer;
        }
      }
    }
    if (!pick) {
      const cfg = { fps: minFps, ...LADDER[LADDER.length - 1] };
      pick = { ...cfg, kbps: estimateKbps(s, cfg, s.calibration ?? 1) };
    }
    pick.kbps = Math.round(pick.kbps);
    out[s.id] = pick;
  });
  return out;
}
