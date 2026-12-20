import * as THREE from 'three';
import * as TX from '../textures.js';

/**
 * Shared materials for real-city worlds. Façades are neutral (near white) and
 * tinted per building through vertex colours, so one draw call per tile covers
 * thousands of buildings in Delhi's plaster, brick and sandstone tones.
 */
function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}
function tex(c, { srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** One texture tile = 3 bays × 3 floors (≈ 10 m × 9.6 m). The top 1/16 band is plain wall (used by roofs). */
function delhiFacade() {
  const S = 512;
  const [c, ctx] = canvas(S);
  const [e, ectx] = canvas(S);
  const r = TX.rng(4242);
  ctx.fillStyle = '#f2efe9';
  ctx.fillRect(0, 0, S, S);
  // plaster grain and monsoon staining
  for (let i = 0; i < 9000; i++) {
    const v = 225 + Math.floor(r() * 30);
    ctx.fillStyle = `rgb(${v},${v - 3},${v - 8})`;
    ctx.fillRect(r() * S, r() * S, 1 + r() * 2, 1 + r() * 2);
  }
  for (let i = 0; i < 40; i++) {
    const x = r() * S;
    const g = ctx.createLinearGradient(x, 0, x, S);
    g.addColorStop(0, 'rgba(90,80,70,0)');
    g.addColorStop(1, `rgba(90,80,70,${0.05 + r() * 0.08})`);
    ctx.fillStyle = g;
    ctx.fillRect(x, S * 0.3 * r(), 4 + r() * 12, S);
  }
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, S, S);
  const band = S / 16;
  const fh = (S - band) / 3;
  const bw = S / 3;
  for (let f = 0; f < 3; f++) {
    const y0 = band + f * fh;
    // slab / chajja (sunshade) line
    ctx.fillStyle = 'rgba(120,110,98,0.55)';
    ctx.fillRect(0, y0, S, fh * 0.06);
    for (let b = 0; b < 3; b++) {
      const kind = r();
      const x = b * bw + bw * 0.18;
      const y = y0 + fh * 0.24;
      const w = bw * 0.64;
      const h = fh * 0.5;
      // window recess + glass
      ctx.fillStyle = '#3b4148';
      ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, '#6f8796');
      g.addColorStop(1, '#25313a');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
      // window grills (very common in Delhi)
      ctx.strokeStyle = 'rgba(40,40,40,0.75)';
      ctx.lineWidth = 2;
      for (let q = 1; q < 5; q++) {
        ctx.beginPath();
        ctx.moveTo(x + (w * q) / 5, y);
        ctx.lineTo(x + (w * q) / 5, y + h);
        ctx.stroke();
      }
      // sunshade above the window
      ctx.fillStyle = 'rgba(95,88,80,0.8)';
      ctx.fillRect(x - 8, y - 10, w + 16, 6);
      // balcony railing on some bays
      if (kind < 0.35) {
        ctx.fillStyle = 'rgba(70,70,72,0.85)';
        ctx.fillRect(x - 10, y + h + 2, w + 20, 4);
        for (let q = 0; q <= 10; q++) ctx.fillRect(x - 10 + ((w + 20) * q) / 10, y + h * 0.62, 2, h * 0.4);
      }
      // split-AC outdoor unit
      if (kind > 0.7) {
        ctx.fillStyle = '#d8d8d4';
        ctx.fillRect(x + w * 0.55, y + h + 6, w * 0.4, fh * 0.12);
        ctx.fillStyle = '#9a9a96';
        ctx.beginPath();
        ctx.arc(x + w * 0.66, y + h + 6 + fh * 0.06, fh * 0.045, 0, Math.PI * 2);
        ctx.fill();
      }
      if (r() < 0.42) {
        ectx.fillStyle = r() < 0.7 ? `hsl(${36 + r() * 12}, 85%, ${52 + r() * 18}%)` : `hsl(195, 55%, ${62 + r() * 15}%)`;
        ectx.fillRect(x + 2, y + 2, w - 4, h - 4);
      }
    }
  }
  return { map: tex(c), emissive: tex(e, { aniso: 4 }) };
}

function lightPool() {
  const S = 128;
  const [c, ctx] = canvas(S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,214,150,0.9)');
  g.addColorStop(0.4, 'rgba(255,190,120,0.35)');
  g.addColorStop(1, 'rgba(255,170,100,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return tex(c, { aniso: 1 });
}

function ground() {
  const S = 512;
  const [c, ctx] = canvas(S);
  const r = TX.rng(77);
  ctx.fillStyle = '#9d9483';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 26; i++) {
    ctx.fillStyle = `rgba(${r() < 0.5 ? '120,112,95' : '150,140,120'},0.25)`;
    ctx.beginPath();
    ctx.ellipse(r() * S, r() * S, 30 + r() * 90, 20 + r() * 60, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 20000; i++) {
    const v = 120 + Math.floor(r() * 60);
    ctx.fillStyle = `rgb(${v + 10},${v + 4},${v - 10})`;
    ctx.fillRect(r() * S, r() * S, 1.2, 1.2);
  }
  return tex(c);
}

let cache = null;
export function materials() {
  if (cache) return cache;
  const asphaltTex = TX.asphalt();
  const facade = delhiFacade();
  const concreteTex = TX.concrete(false);
  const groundTex = ground();
  const grassTex = TX.grass();
  cache = {
    road: new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.92, color: 0xd9d9d9 }),
    roadMinor: new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.95, color: 0xc4bfb5 }),
    marking: new THREE.MeshStandardMaterial({ color: 0xf2f2ea, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    markingYellow: new THREE.MeshStandardMaterial({ color: 0xf0c419, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    kerb: new THREE.MeshStandardMaterial({ map: concreteTex, color: 0xcfc8ba, roughness: 0.9 }),
    concrete: new THREE.MeshStandardMaterial({ map: concreteTex, color: 0xd6d1c6, roughness: 0.85 }),
    viaduct: new THREE.MeshStandardMaterial({ map: concreteTex, color: 0xc9c5bc, roughness: 0.8 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x8a8d91, metalness: 0.7, roughness: 0.35 }),
    ballast: new THREE.MeshStandardMaterial({ color: 0x6e6a63, roughness: 1 }),
    building: new THREE.MeshStandardMaterial({ map: facade.map, emissiveMap: facade.emissive, emissive: 0xffffff, emissiveIntensity: 0, vertexColors: true, roughness: 0.88 }),
    roofDetail: new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.6 }),
    dome: new THREE.MeshStandardMaterial({ color: 0xf1ece2, roughness: 0.45 }),
    ground: new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1, color: 0xbdb3a0 }),
    grass: new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }),
    area: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, map: grassTex }),
    water: new THREE.MeshStandardMaterial({ color: 0x3c6a7c, roughness: 0.12, metalness: 0.25 }),
    trunk: new THREE.MeshStandardMaterial({ color: 0x5b4636, roughness: 1 }),
    crown: new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }),
    pole: new THREE.MeshStandardMaterial({ color: 0x6b6f73, metalness: 0.6, roughness: 0.45 }),
    lampHead: new THREE.MeshStandardMaterial({ color: 0xdedede, emissive: 0xffc98a, emissiveIntensity: 0 }),
    pool: new THREE.MeshBasicMaterial({ map: lightPool(), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -6 }),
    signalPole: new THREE.MeshStandardMaterial({ color: 0x2a2d31, metalness: 0.5, roughness: 0.6 }),
    signalLamp: new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
    station: new THREE.MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.7, metalness: 0.05 }),
    stationRoof: new THREE.MeshStandardMaterial({ color: 0x8b98a3, roughness: 0.4, metalness: 0.5 }),
    shelter: new THREE.MeshStandardMaterial({ color: 0x2f6a3e, roughness: 0.6 }),
    metroSign: new THREE.MeshStandardMaterial({ color: 0xd32f2f, emissive: 0xd32f2f, emissiveIntensity: 0.4 }),
  };
  return cache;
}

/** day/night: windows, lamps and light pools */
export function setNight(night) {
  const m = materials();
  m.building.emissiveIntensity = night * 0.9;
  m.lampHead.emissiveIntensity = night * 3;
  m.pool.opacity = night * 0.85;
  m.metroSign.emissiveIntensity = 0.4 + night * 2;
}

export const AREA_COLORS = {
  park: 0x7c9a4e,
  forest: 0x55753a,
  scrub: 0x8a9156,
  sand: 0xd8c9a0,
  pitch: 0x6fa04e,
  golf: 0x86ad5c,
  cemetery: 0x8a9a6a,
  farmland: 0xb6b06e,
  water: 0x3c6a7c,
};

/** typical Delhi wall colours (plaster, brick, sandstone, whitewash) */
export const WALLS = [0xe3d6bf, 0xd9c7a8, 0xeae4d8, 0xcdb594, 0xc89f78, 0xb88b66, 0xe2cfb3, 0xf1ece2, 0xb9b2a6, 0xd7c09f, 0xe6c6a6, 0xcfa98a, 0xdcd3c6, 0xa8806a];
