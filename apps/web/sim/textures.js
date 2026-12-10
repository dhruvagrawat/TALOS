import * as THREE from 'three';

/**
 * Procedural textures — the whole world is generated at load time, so the
 * simulator ships with zero binary assets and loads instantly from any static host.
 */

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function toTexture(c, { repeat = 1, srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function speckle(ctx, w, h, n, colors, r, size = [0.5, 2]) {
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = colors[Math.floor(r() * colors.length)];
    const s = size[0] + r() * (size[1] - size[0]);
    ctx.fillRect(r() * w, r() * h, s, s);
  }
}

export function asphalt() {
  const [c, ctx] = canvas(512);
  const r = rng(7);
  ctx.fillStyle = '#3a3c40';
  ctx.fillRect(0, 0, 512, 512);
  speckle(ctx, 512, 512, 26000, ['#2e3034', '#45484d', '#34363a', '#505357', '#2a2b2e'], r, [0.6, 2.2]);
  // patches & cracks
  for (let i = 0; i < 9; i++) {
    ctx.fillStyle = `rgba(${r() < 0.5 ? '20,20,22' : '70,72,76'},${0.06 + r() * 0.08})`;
    ctx.beginPath();
    ctx.ellipse(r() * 512, r() * 512, 20 + r() * 80, 10 + r() * 50, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(15,15,16,0.5)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    let x = r() * 512;
    let y = r() * 512;
    ctx.moveTo(x, y);
    for (let k = 0; k < 8; k++) {
      x += (r() - 0.5) * 40;
      y += (r() - 0.5) * 40;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return toTexture(c);
}

export function concrete(tile = true) {
  const [c, ctx] = canvas(256);
  const r = rng(11);
  ctx.fillStyle = '#a7a49d';
  ctx.fillRect(0, 0, 256, 256);
  speckle(ctx, 256, 256, 9000, ['#9c9992', '#b1aea7', '#a19e97', '#8f8c86'], r, [0.5, 1.6]);
  if (tile) {
    ctx.strokeStyle = 'rgba(80,78,74,0.55)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 256; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 256);
      ctx.moveTo(0, i);
      ctx.lineTo(256, i);
      ctx.stroke();
    }
  }
  return toTexture(c);
}

export function grass() {
  const [c, ctx] = canvas(512);
  const r = rng(5);
  ctx.fillStyle = '#4d6b31';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 14; i++) {
    ctx.fillStyle = `rgba(${r() < 0.5 ? '70,95,40' : '58,82,34'},0.35)`;
    ctx.beginPath();
    ctx.ellipse(r() * 512, r() * 512, 40 + r() * 90, 30 + r() * 70, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  speckle(ctx, 512, 512, 30000, ['#46632c', '#5a7a38', '#3f5a27', '#68873f', '#526f30'], r, [0.6, 2]);
  return toTexture(c);
}

/**
 * Facade texture: one tile = 4 window bays × 4 floors (12 m × 12 m).
 * Returns {map, emissive} — the emissive map lights random windows at night.
 */
export function facade(style, seed = 1) {
  const S = 512;
  const [c, ctx] = canvas(S);
  const [e, ectx] = canvas(S);
  const r = rng(seed * 97 + 3);
  const st = FACADES[style];
  ctx.fillStyle = st.wall;
  ctx.fillRect(0, 0, S, S);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, S, S);
  if (st.brick) {
    for (let y = 0; y < S; y += 8) {
      for (let x = (y / 8) % 2 ? -8 : 0; x < S; x += 16) {
        const v = 0.85 + r() * 0.3;
        ctx.fillStyle = shade(st.wall, v);
        ctx.fillRect(x + 1, y + 1, 14, 6);
      }
    }
  } else speckle(ctx, S, S, 4000, [shade(st.wall, 0.94), shade(st.wall, 1.06)], r, [1, 2]);

  const bays = 4;
  const floors = 4;
  const bw = S / bays;
  const fh = S / floors;
  for (let f = 0; f < floors; f++) {
    // floor slab line
    if (st.slab) {
      ctx.fillStyle = st.slab;
      ctx.fillRect(0, f * fh, S, fh * 0.08);
    }
    for (let b = 0; b < bays; b++) {
      const x = b * bw + bw * st.margin;
      const y = f * fh + fh * 0.22;
      const w = bw * (1 - 2 * st.margin);
      const h = fh * st.winH;
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, st.glassA);
      g.addColorStop(1, st.glassB);
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
      // reflections
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.moveTo(x, y + h);
      ctx.lineTo(x + w * 0.5, y);
      ctx.lineTo(x + w * 0.75, y);
      ctx.lineTo(x + w * 0.25, y + h);
      ctx.fill();
      if (st.mullion) {
        ctx.fillStyle = st.mullion;
        ctx.fillRect(x + w / 2 - 2, y, 4, h);
        ctx.fillRect(x, y + h * 0.45, w, 3);
      }
      ctx.strokeStyle = st.frame;
      ctx.lineWidth = 4;
      ctx.strokeRect(x, y, w, h);
      // night lights: ~35% of windows lit, warm or cool
      if (r() < 0.38) {
        const warm = r() < 0.75;
        ectx.fillStyle = warm ? `hsl(${38 + r() * 10}, 90%, ${55 + r() * 20}%)` : `hsl(200, 60%, ${60 + r() * 20}%)`;
        ectx.fillRect(x + 3, y + 3, w - 6, h - 6);
        if (r() < 0.4) {
          ectx.fillStyle = 'rgba(0,0,0,0.55)';
          ectx.fillRect(x + 3 + r() * w * 0.5, y + 3, w * 0.25, h - 6); // curtain
        }
      }
    }
  }
  return { map: toTexture(c, { aniso: 8 }), emissive: toTexture(e, { aniso: 4 }), metal: st.metal ?? 0, rough: st.rough ?? 0.85 };
}

const FACADES = {
  glass: { wall: '#3d5568', glassA: '#7fa7c4', glassB: '#2c4458', frame: '#26323c', margin: 0.02, winH: 0.74, mullion: '#2a3640', slab: '#33424f', metal: 0.55, rough: 0.28 },
  office: { wall: '#c9c6bf', glassA: '#5f7f97', glassB: '#24384a', frame: '#8d8a84', margin: 0.12, winH: 0.58, slab: '#b2afa8', rough: 0.8 },
  brick: { wall: '#8a4a36', brick: true, glassA: '#4f5d68', glassB: '#1d252c', frame: '#e8e2d6', margin: 0.22, winH: 0.55, rough: 0.92 },
  modern: { wall: '#e7e5e0', glassA: '#38434c', glassB: '#151b20', frame: '#20262b', margin: 0.06, winH: 0.66, mullion: '#20262b', rough: 0.6 },
  sandstone: { wall: '#c8a77c', glassA: '#5a6e7c', glassB: '#1f2a33', frame: '#7a6549', margin: 0.18, winH: 0.56, slab: '#b8966c', rough: 0.9 },
  teal: { wall: '#2f5e63', glassA: '#8fc3c9', glassB: '#26474b', frame: '#1c3336', margin: 0.04, winH: 0.7, mullion: '#1c3336', metal: 0.4, rough: 0.35 },
};
export const FACADE_STYLES = Object.keys(FACADES);

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

export { rng };
