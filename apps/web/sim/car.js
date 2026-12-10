import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Low-poly vehicle models (facing +x, origin at ground level under the centre).
 * Geometries are shared; each vehicle gets its own body and brake-light materials.
 */
const cache = {};

function shared(kind) {
  if (cache[kind]) return cache[kind];
  const d = DIMS[kind];
  const body = new RoundedBoxGeometry(d.length, d.bodyH, d.width, 3, 0.22);
  body.translate(0, d.clear + d.bodyH / 2, 0);
  const cabin = new RoundedBoxGeometry(d.cabinL, d.cabinH, d.width * 0.9, 3, kind === 'car' ? 0.28 : 0.12);
  cabin.translate(d.cabinX, d.clear + d.bodyH + d.cabinH / 2 - 0.05, 0);
  const wheels = [];
  for (const sx of [d.length / 2 - d.wheelInset, -d.length / 2 + d.wheelInset])
    for (const sz of [d.width / 2 - 0.12, -d.width / 2 + 0.12]) {
      const w = new THREE.CylinderGeometry(d.wheelR, d.wheelR, 0.26, 14);
      w.rotateX(Math.PI / 2);
      w.translate(sx, d.wheelR, sz);
      wheels.push(w);
    }
  const lightsF = [];
  const lightsR = [];
  for (const sz of [d.width / 2 - 0.3, -d.width / 2 + 0.3]) {
    const f = new THREE.BoxGeometry(0.06, 0.14, 0.42);
    f.translate(d.length / 2 + 0.01, d.clear + d.bodyH * 0.72, sz);
    lightsF.push(f);
    const r = new THREE.BoxGeometry(0.06, 0.16, 0.38);
    r.translate(-d.length / 2 - 0.01, d.clear + d.bodyH * 0.75, sz);
    lightsR.push(r);
  }
  cache[kind] = {
    body,
    cabin,
    wheels: mergeGeometries(wheels),
    head: mergeGeometries(lightsF),
    tail: mergeGeometries(lightsR),
  };
  return cache[kind];
}

export const DIMS = {
  car: { length: 4.5, width: 1.85, bodyH: 0.72, clear: 0.28, cabinL: 2.35, cabinH: 0.62, cabinX: -0.25, wheelR: 0.34, wheelInset: 0.85 },
  suv: { length: 4.8, width: 1.95, bodyH: 0.85, clear: 0.36, cabinL: 2.9, cabinH: 0.75, cabinX: -0.35, wheelR: 0.38, wheelInset: 0.9 },
  van: { length: 5.4, width: 2.0, bodyH: 1.0, clear: 0.34, cabinL: 4.1, cabinH: 1.05, cabinX: -0.55, wheelR: 0.37, wheelInset: 0.95 },
  bus: { length: 11, width: 2.5, bodyH: 1.4, clear: 0.4, cabinL: 10.8, cabinH: 1.5, cabinX: 0, wheelR: 0.5, wheelInset: 1.8 },
};

const glass = new THREE.MeshStandardMaterial({ color: 0x0d1418, roughness: 0.08, metalness: 0.9, envMapIntensity: 1.4 });
const rubber = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 });
const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4dd, emissiveIntensity: 0.4 });

const PALETTE = [0xb8bcc2, 0x1d1f22, 0xf2f2f0, 0x8a1c1c, 0x1f3f73, 0x4a4f55, 0x2f5d3a, 0xc9a227, 0x6b6f75, 0x0f2a4a, 0xd9d4c7, 0x7a2e12];

export function createVehicle(kind = 'car', color, { ego = false } = {}) {
  const g = shared(kind);
  const d = DIMS[kind];
  const group = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({
    color: color ?? PALETTE[Math.floor(Math.random() * PALETTE.length)],
    roughness: 0.32,
    metalness: 0.55,
    envMapIntensity: 1.1,
  });
  const tail = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a1a, emissiveIntensity: 0.25 });
  const meshes = [
    new THREE.Mesh(g.body, paint),
    new THREE.Mesh(g.cabin, kind === 'bus' || kind === 'van' ? paint : glass),
    new THREE.Mesh(g.wheels, rubber),
    new THREE.Mesh(g.head, headMat),
    new THREE.Mesh(g.tail, tail),
  ];
  if (kind === 'bus' || kind === 'van') {
    // window band
    const band = new THREE.Mesh(new THREE.BoxGeometry(d.cabinL * 0.96, d.cabinH * 0.5, d.width * 0.92), glass);
    band.position.set(d.cabinX, d.clear + d.bodyH + d.cabinH * 0.55, 0);
    meshes.push(band);
  }
  for (const m of meshes) {
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  if (ego) addEgoKit(group, d);
  group.userData = { kind, length: d.length, width: d.width, height: d.clear + d.bodyH + d.cabinH, tail, paint };
  return group;
}

/** Sensor pods + roof light bar so the TALOS vehicle is recognisable. */
function addEgoKit(group, d) {
  const pod = new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.3, metalness: 0.6 });
  const glow = new THREE.MeshStandardMaterial({ color: 0x0a1a20, emissive: 0x2ee6d6, emissiveIntensity: 1.6 });
  const roofY = d.clear + d.bodyH + d.cabinH - 0.02;
  const bar = new THREE.Mesh(new RoundedBoxGeometry(1.1, 0.12, 1.3, 2, 0.05), pod);
  bar.position.set(-0.2, roofY + 0.06, 0);
  const strip = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.03, 1.32), glow);
  strip.position.set(-0.2, roofY + 0.1, 0);
  group.add(bar, strip);
  for (const [x, z, ry] of [[0.35, 0, 0], [-0.75, 0, Math.PI], [-0.2, 0.66, Math.PI / 2], [-0.2, -0.66, -Math.PI / 2]]) {
    const cam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.16), pod);
    cam.position.set(x, roofY + 0.16, z);
    cam.rotation.y = ry;
    group.add(cam);
  }
  group.userData.glow = glow;
}
