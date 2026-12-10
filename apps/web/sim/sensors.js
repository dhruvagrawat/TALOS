import * as THREE from 'three';
import { CameraModel, toEgo } from '../../../packages/autopilot/src/index.js';
import { MountPresets } from '../../../packages/protocol/src/index.js';

/**
 * Virtual camera rig on the ego vehicle.
 *
 * Each camera is BOTH a three.js camera (renders what the sensor "sees") and an
 * autopilot CameraModel (the exact intrinsics/extrinsics the perception stack
 * uses). The simulated detector projects ground-truth objects through the
 * CameraModel, applies occlusion, range limits, visibility and noise, and emits
 * 2D bounding boxes — the same format a real YOLO model or a phone produces.
 * Everything downstream (monocular ranging, tracking, planning) is the real code.
 */
export const RIG = [
  { id: 'front', position: 'front', fov: 90, width: 640, height: 360 },
  { id: 'left', position: 'left', fov: 100, width: 480, height: 270 },
  { id: 'right', position: 'right', fov: 100, width: 480, height: 270 },
  { id: 'rear', position: 'rear', fov: 100, width: 480, height: 270 },
];

export class SensorRig {
  constructor({ ego, renderScale = 0.5 }) {
    this.cams = RIG.map((spec) => {
      const mount = { ...MountPresets[spec.position] };
      const model = new CameraModel({ id: spec.id, width: spec.width, height: spec.height, fov: spec.fov, mount });
      const aspect = spec.width / spec.height;
      const vfov = (2 * Math.atan(Math.tan((spec.fov * Math.PI) / 360) / aspect) * 180) / Math.PI;
      const cam = new THREE.PerspectiveCamera(vfov, aspect, 0.5, 700);
      cam.rotation.order = 'YXZ';
      cam.rotation.y = -Math.PI / 2 - (mount.yaw * Math.PI) / 180;
      cam.rotation.x = -(mount.pitch * Math.PI) / 180;
      cam.position.set(mount.x, mount.z, mount.y);
      ego.add(cam);
      const target = new THREE.WebGLRenderTarget(Math.round(spec.width * renderScale), Math.round(spec.height * renderScale), { samples: 2 });
      target.texture.colorSpace = THREE.SRGBColorSpace;
      return { ...spec, mount, model, cam, target, detections: [] };
    });
    this.visibility = 1; // 0..1 (fog/rain/night degrade detection range)
    this.noise = 1;
  }

  /** Render every sensor view into its render target. */
  render(renderer, scene) {
    for (const c of this.cams) {
      renderer.setRenderTarget(c.target);
      renderer.render(scene, c.cam);
    }
    renderer.setRenderTarget(null);
  }

  /**
   * Simulated detector.
   * @param {{x,y,yaw}} pose ego pose
   * @param {object[]} objects ground-truth actors {x,y,yaw?,cls,length,width,height}
   * @param {object[]} lightHeads {x,y,z,faceX,faceY,state}
   * @param {(ax,ay,bx,by)=>boolean} occluded building occlusion test
   */
  detect(pose, objects, lightHeads, occluded, rand = Math.random) {
    const range = 25 + 75 * this.visibility;
    const out = {};
    for (const c of this.cams) {
      const dets = [];
      const camWorld = toWorldPt(pose, c.mount.x, c.mount.y);
      for (const ob of objects) {
        const dx = ob.x - pose.x;
        const dy = ob.y - pose.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > range * range) continue;
        const box = this.#projectBox(c.model, pose, ob);
        if (!box) continue;
        if (occluded(camWorld.x, camWorld.y, ob.x, ob.y)) continue;
        const dist = Math.sqrt(d2);
        // miss probability grows with distance and poor visibility
        if (rand() < 0.02 + 0.25 * (dist / range) ** 3) continue;
        const j = this.noise * (0.6 + dist * 0.03);
        box[0] += (rand() - 0.5) * j;
        box[1] += (rand() - 0.5) * j;
        box[2] *= 1 + (rand() - 0.5) * 0.04 * this.noise;
        box[3] *= 1 + (rand() - 0.5) * 0.04 * this.noise;
        dets.push({ cls: ob.cls, score: Math.max(0.4, Math.min(0.99, 0.97 - dist / (range * 2.2) + (rand() - 0.5) * 0.08)), bbox: box, depth: dist, truth: ob.id });
      }
      for (const h of lightHeads) {
        const e = toEgo(pose, h.x, h.y);
        const dist = Math.hypot(e.x, e.y);
        if (dist > Math.min(range, 75)) continue;
        // only the faces pointing at us are readable
        const camYaw = pose.yaw + (c.mount.yaw * Math.PI) / 180;
        if (h.faceX * Math.cos(camYaw) + h.faceY * Math.sin(camYaw) > -0.75) continue;
        const box = this.#projectBox(c.model, pose, { x: h.x, y: h.y, yaw: Math.atan2(h.faceY, h.faceX), length: 0.34, width: 0.34, height: 1.05, z0: h.z - 0.52 });
        if (!box || box[3] < 3) continue;
        dets.push({ cls: 'traffic_light', state: h.state, score: 0.9, bbox: box, depth: dist });
      }
      // object-vs-object occlusion: drop boxes mostly hidden behind nearer boxes
      dets.sort((a, b) => a.depth - b.depth);
      const kept = [];
      for (const d of dets) {
        if (d.cls !== 'traffic_light' && kept.some((k) => k.cls !== 'traffic_light' && coverage(d.bbox, k.bbox) > 0.8)) continue;
        kept.push(d);
      }
      c.detections = kept;
      out[c.id] = kept.map(({ cls, score, bbox, state }) => ({ cls, score: round(score, 2), bbox: bbox.map((v) => round(v, 1)), ...(state ? { state } : {}) }));
    }
    return out;
  }

  #projectBox(model, pose, ob) {
    const hl = (ob.length ?? 4.5) / 2;
    const hw = (ob.width ?? 1.8) / 2;
    const z0 = ob.z0 ?? 0;
    const z1 = z0 + (ob.height ?? 1.5);
    const c = Math.cos(ob.yaw ?? 0);
    const s = Math.sin(ob.yaw ?? 0);
    let u0 = Infinity;
    let v0 = Infinity;
    let u1 = -Infinity;
    let v1 = -Infinity;
    let behind = 0;
    for (const [lx, ly] of [[hl, hw], [hl, -hw], [-hl, hw], [-hl, -hw]]) {
      const wx = ob.x + lx * c - ly * s;
      const wy = ob.y + lx * s + ly * c;
      const e = toEgo(pose, wx, wy);
      for (const z of [z0, z1]) {
        const p = model.project(e.x, e.y, z);
        if (!p) {
          behind++;
          continue;
        }
        u0 = Math.min(u0, p.u);
        v0 = Math.min(v0, p.v);
        u1 = Math.max(u1, p.u);
        v1 = Math.max(v1, p.v);
      }
    }
    if (behind > 4 || u1 < 0 || v1 < 0 || u0 > model.width || v0 > model.height) return null;
    const visibleW = Math.min(u1, model.width) - Math.max(u0, 0);
    if (visibleW < 0.35 * (u1 - u0) || visibleW < 3) return null; // mostly outside the frame
    u0 = Math.max(0, u0);
    v0 = Math.max(0, v0);
    u1 = Math.min(model.width, u1);
    v1 = Math.min(model.height, v1);
    if (u1 - u0 < 3 || v1 - v0 < 4) return null;
    return [u0, v0, u1 - u0, v1 - v0];
  }

  /** Read back one sensor image as a JPEG blob (used to stream video to TALOS Core). */
  async capture(renderer, id, quality = 0.6) {
    const c = this.cams.find((x) => x.id === id);
    const { width, height } = c.target;
    const px = new Uint8Array(width * height * 4);
    renderer.readRenderTargetPixels(c.target, 0, 0, width, height, px);
    this._cv ??= document.createElement('canvas');
    const cv = this._cv;
    cv.width = width;
    cv.height = height;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(width, height);
    for (let y = 0; y < height; y++) img.data.set(px.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
    ctx.putImageData(img, 0, 0);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', quality));
    return { blob, width, height };
  }
}

function toWorldPt(pose, ex, ey) {
  const c = Math.cos(pose.yaw);
  const s = Math.sin(pose.yaw);
  return { x: pose.x + ex * c - ey * s, y: pose.y + ex * s + ey * c };
}

function coverage(a, b) {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y1 = Math.min(a[1] + a[3], b[1] + b[3]);
  if (x1 <= x0 || y1 <= y0) return 0;
  return ((x1 - x0) * (y1 - y0)) / (a[2] * a[3]);
}

const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
