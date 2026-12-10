// Animated hero: a stylised view through TALOS's front camera — perspective road,
// moving lane markings and tracked objects with range labels. Pure 2D canvas.
const cv = document.getElementById('hero-canvas');
const ctx = cv.getContext('2d');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
let W = 0;
let H = 0;
let dpr = 1;
function resize() {
  dpr = Math.min(2, devicePixelRatio || 1);
  W = cv.clientWidth;
  H = cv.clientHeight;
  cv.width = W * dpr;
  cv.height = H * dpr;
}
addEventListener('resize', resize);
resize();

const objects = [
  { lane: -1, z: 34, v: -2, cls: 'car', w: 1.8, h: 1.5 },
  { lane: 1, z: 60, v: 3, cls: 'car', w: 1.9, h: 1.6 },
  { lane: 0, z: 85, v: 1, cls: 'truck', w: 2.4, h: 3.0 },
  { lane: 2.6, z: 22, v: -9, cls: 'person', w: 0.6, h: 1.75 },
  { lane: -2.7, z: 48, v: -9, cls: 'person', w: 0.6, h: 1.75 },
];
const COLORS = { car: '#2ee6d6', truck: '#4aa3ff', person: '#ffcc33' };

function project(x, y, z) {
  // camera at height 1.3 m, focal length scaled to the canvas
  const f = H * 0.9;
  const cx = W * 0.62;
  const cy = H * 0.5;
  return [cx + (x / z) * f, cy + ((1.3 - y) / z) * f];
}

let t0 = performance.now();
function draw(now) {
  const dt = Math.min(0.05, (now - t0) / 1000);
  t0 = now;
  const t = now / 1000;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  // road surface
  const near = 2.2;
  const far = 160;
  const [lx0, y0] = project(-5.5, 0, near);
  const [lx1, y1] = project(-5.5, 0, far);
  const [rx0] = project(5.5, 0, near);
  const [rx1] = project(5.5, 0, far);
  const g = ctx.createLinearGradient(0, y1, 0, y0);
  g.addColorStop(0, 'rgba(46,230,214,0.02)');
  g.addColorStop(1, 'rgba(46,230,214,0.10)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(lx0, y0);
  ctx.lineTo(lx1, y1);
  ctx.lineTo(rx1, y1);
  ctx.lineTo(rx0, y0);
  ctx.fill();

  // ground grid
  ctx.strokeStyle = 'rgba(120,200,220,0.07)';
  ctx.lineWidth = 1;
  const scroll = (t * 12) % 6;
  for (let z = 6 - scroll; z < far; z += 6) {
    const [a, y] = project(-60, 0, z + near);
    const [b] = project(60, 0, z + near);
    ctx.beginPath();
    ctx.moveTo(a, y);
    ctx.lineTo(b, y);
    ctx.stroke();
  }
  for (let x = -60; x <= 60; x += 6) {
    const [a, ya] = project(x, 0, near);
    const [b, yb] = project(x, 0, far);
    ctx.beginPath();
    ctx.moveTo(a, ya);
    ctx.lineTo(b, yb);
    ctx.stroke();
  }

  // lane markings
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  for (const x of [-5.2, 5.2]) {
    const [a, ya] = project(x, 0, near);
    const [b, yb] = project(x, 0, far);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(a, ya);
    ctx.lineTo(b, yb);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(241,194,50,0.75)';
  for (let z = 3 - ((t * 12) % 9); z < far; z += 9) {
    if (z + near < near) continue;
    const [a, ya] = project(0, 0, z + near);
    const [b, yb] = project(0, 0, z + near + 3.5);
    ctx.lineWidth = Math.max(1, 30 / (z + near));
    ctx.beginPath();
    ctx.moveTo(a, ya);
    ctx.lineTo(b, yb);
    ctx.stroke();
  }

  // planned path
  ctx.strokeStyle = 'rgba(46,230,214,0.55)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let z = near; z < 70; z += 2) {
    const x = 1.75 + Math.sin(z * 0.03 + t * 0.4) * 0.15;
    const [px, py] = project(x, 0, z);
    z === near ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.stroke();

  // tracked objects
  ctx.font = `${11}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  for (const o of objects) {
    if (!reduce) o.z += (o.v - 0) * dt * (o.cls === 'person' ? 0.2 : 1) - 10 * dt * 0.25;
    if (o.z < 8) o.z = 120;
    if (o.z > 130) o.z = 12;
    const x = o.lane * 3.5 + (o.cls === 'person' ? Math.sin(t + o.lane) * 0.2 : 0);
    const [ax, ay] = project(x - o.w / 2, 0, o.z);
    const [bx, by] = project(x + o.w / 2, o.h, o.z);
    const col = COLORS[o.cls];
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.5;
    ctx.fillStyle = col + '14';
    ctx.fillRect(ax, by, bx - ax, ay - by);
    ctx.strokeRect(ax, by, bx - ax, ay - by);
    // corner ticks
    ctx.lineWidth = 2.5;
    const k = Math.min(10, (bx - ax) / 3);
    for (const [cx, cy, sx, sy] of [[ax, by, 1, 1], [bx, by, -1, 1], [ax, ay, 1, -1], [bx, ay, -1, -1]]) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * k, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * k);
      ctx.stroke();
    }
    const label = `${o.cls} ${o.z.toFixed(0)}m`;
    const tw = ctx.measureText(label).width + 8;
    ctx.fillStyle = 'rgba(4,10,14,0.8)';
    ctx.fillRect(ax, by - 16, tw, 15);
    ctx.fillStyle = col;
    ctx.fillText(label, ax + 4, by - 5);
  }

  // scanline
  const sy = (t * 0.35 % 1) * H;
  const sg = ctx.createLinearGradient(0, sy - 40, 0, sy);
  sg.addColorStop(0, 'rgba(46,230,214,0)');
  sg.addColorStop(1, 'rgba(46,230,214,0.06)');
  ctx.fillStyle = sg;
  ctx.fillRect(0, sy - 40, W, 40);

  if (!reduce) requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
