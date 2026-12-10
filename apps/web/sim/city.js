import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoadGraph } from '../../../packages/autopilot/src/index.js';
import * as TX from './textures.js';

/**
 * Procedural city: an N×N signalised street grid with lane markings, crosswalks,
 * sidewalks, BSP-subdivided blocks of buildings, parks, trees and street lights.
 * Also produces the RoadGraph used for routing by the ego vehicle and NPC traffic.
 */
export const CITY = {
  N: 6,
  SPACING: 110,
  ROAD_HALF: 5, // two 3.5 m lanes + 1.5 m shoulders
  WALK: 4, // sidewalk width
  CURB: 0.15,
};
CITY.ORIGIN = (-(CITY.N - 1) * CITY.SPACING) / 2;
CITY.coord = (i) => CITY.ORIGIN + i * CITY.SPACING;
CITY.EDGE = CITY.ROAD_HALF + CITY.WALK; // 9 m from road centre to lot

export function buildCity(scene, { seed = 42 } = {}) {
  const r = TX.rng(seed);
  const { N, ROAD_HALF, WALK, CURB, EDGE } = CITY;
  const c = CITY.coord;
  const min = c(0);
  const max = c(N - 1);

  // ------------------------------------------------------------------ graph
  const graph = new RoadGraph();
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      const corner = (i === 0 || i === N - 1) && (j === 0 || j === N - 1);
      graph.addNode(`${i},${j}`, c(i), c(j), { signal: !corner, i, j });
    }
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      const ring = (a) => a === 0 || a === N - 1;
      if (i + 1 < N) graph.addEdge(`${i},${j}`, `${i + 1},${j}`, { speedLimit: ring(j) ? 16.7 : 13.9 });
      if (j + 1 < N) graph.addEdge(`${i},${j}`, `${i},${j + 1}`, { speedLimit: ring(i) ? 16.7 : 13.9 });
    }

  const group = new THREE.Group();
  group.name = 'city';
  scene.add(group);

  // ------------------------------------------------------------------ ground & roads
  const grassTex = TX.grass();
  grassTex.repeat.set(220, 220);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.35; // well below the road: no depth fighting at long range
  ground.receiveShadow = true;
  group.add(ground);

  const asphaltTex = TX.asphalt();
  const span = max - min + 2 * EDGE;
  asphaltTex.repeat.set(span / 14, span / 14);
  const asphaltMat = new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.93, metalness: 0.0, color: 0xe6e6e6 });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(span, span), asphaltMat);
  road.rotation.x = -Math.PI / 2;
  road.receiveShadow = true;
  group.add(road);

  // sidewalks (raised slabs) per block + outer ring
  const walkTex = TX.concrete(true);
  walkTex.repeat.set(1 / 3, 1 / 3);
  const walkMat = new THREE.MeshStandardMaterial({ map: walkTex, roughness: 0.95 });
  const lotGrass = TX.grass();
  lotGrass.repeat.set(1 / 9, 1 / 9);
  const parkMat = new THREE.MeshStandardMaterial({ map: lotGrass, roughness: 1 });
  const plazaTex = TX.concrete(true);
  plazaTex.repeat.set(1 / 6, 1 / 6);
  const plazaMat = new THREE.MeshStandardMaterial({ map: plazaTex, roughness: 0.9, color: 0xd8d2c6 });

  const walkGeoms = [];
  const blocks = [];
  const parks = new Set(['1,3', '3,1', '4,4']);
  for (let i = 0; i < N - 1; i++)
    for (let j = 0; j < N - 1; j++) {
      const x0 = c(i) + ROAD_HALF;
      const x1 = c(i + 1) - ROAD_HALF;
      const y0 = c(j) + ROAD_HALF;
      const y1 = c(j + 1) - ROAD_HALF;
      walkGeoms.push(worldUVBox(x1 - x0, CURB, y1 - y0, (x0 + x1) / 2, CURB / 2, (y0 + y1) / 2));
      blocks.push({ i, j, x0: c(i) + EDGE, x1: c(i + 1) - EDGE, y0: c(j) + EDGE, y1: c(j + 1) - EDGE, park: parks.has(`${i},${j}`), buildings: [] });
    }
  // outer sidewalk ring
  const o0 = min - ROAD_HALF - WALK;
  const o1 = max + ROAD_HALF + WALK;
  for (const [w, d, x, z] of [
    [o1 - o0, WALK, (o0 + o1) / 2, o0 + WALK / 2],
    [o1 - o0, WALK, (o0 + o1) / 2, o1 - WALK / 2],
    [WALK, o1 - o0 - 2 * WALK, o0 + WALK / 2, (o0 + o1) / 2],
    [WALK, o1 - o0 - 2 * WALK, o1 - WALK / 2, (o0 + o1) / 2],
  ])
    walkGeoms.push(worldUVBox(w, CURB + 0.35, d, x, (CURB - 0.35) / 2, z)); // outer ring doubles as the skirt down to the ground
  const walks = new THREE.Mesh(mergeGeometries(walkGeoms), walkMat);
  walks.receiveShadow = true;
  group.add(walks);

  // lots: park grass or plaza paving
  const parkGeoms = [];
  const plazaGeoms = [];
  for (const b of blocks) {
    const g = worldUVBox(b.x1 - b.x0, 0.04, b.y1 - b.y0, (b.x0 + b.x1) / 2, CURB + 0.02, (b.y0 + b.y1) / 2);
    (b.park ? parkGeoms : plazaGeoms).push(g);
  }
  const parkMesh = new THREE.Mesh(mergeGeometries(parkGeoms), parkMat);
  parkMesh.receiveShadow = true;
  const plazaMesh = new THREE.Mesh(mergeGeometries(plazaGeoms), plazaMat);
  plazaMesh.receiveShadow = true;
  group.add(parkMesh, plazaMesh);

  // ------------------------------------------------------------------ markings
  const white = [];
  const yellow = [];
  const STOP = 10.5;
  for (const [id, edges] of graph.adj) {
    const a = graph.nodes.get(id);
    for (const e of edges) {
      const b = graph.nodes.get(e.to);
      const dx = (b.x - a.x) / CITY.SPACING;
      const dy = (b.y - a.y) / CITY.SPACING;
      const yaw = Math.atan2(dy, dx);
      // each undirected edge once for centre & edge lines
      if (id < e.to) {
        for (let s = EDGE + 2; s < CITY.SPACING - EDGE - 2; s += 6) yellow.push([a.x + dx * (s + 1.5), a.y + dy * (s + 1.5), 3, 0.16, yaw]);
        const len = CITY.SPACING - 2 * EDGE;
        for (const side of [-1, 1]) {
          const off = side * (ROAD_HALF - 0.45);
          white.push([a.x + dx * CITY.SPACING / 2 - dy * off, a.y + dy * CITY.SPACING / 2 + dx * off, len, 0.14, yaw]);
        }
      }
      // stop line + crosswalk on the approach into node b (if signalised)
      if (b.signal) {
        const sx = b.x - dx * STOP;
        const sy = b.y - dy * STOP;
        // right-hand lane spans lateral 0..ROAD_HALF on the right of travel direction (-dy, dx)
        white.push([sx - dy * ROAD_HALF * 0.5, sy + dx * ROAD_HALF * 0.5, 0.45, ROAD_HALF - 0.4, yaw]);
        const cw = 7.5;
        for (let l = -ROAD_HALF + 0.6; l <= ROAD_HALF - 0.4; l += 1.15) {
          white.push([b.x - dx * cw - dy * l, b.y - dy * cw + dx * l, 3, 0.55, yaw]);
        }
      }
    }
  }
  group.add(instancedStrips(white, new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 })));
  group.add(instancedStrips(yellow, new THREE.MeshStandardMaterial({ color: 0xf1c232, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 })));

  // ------------------------------------------------------------------ buildings
  const styles = TX.FACADE_STYLES;
  const facadeMats = styles.map((st, k) => {
    const f = TX.facade(st, k + 1);
    return new THREE.MeshStandardMaterial({ map: f.map, emissiveMap: f.emissive, emissive: 0xffffff, emissiveIntensity: 0, roughness: f.rough, metalness: f.metal, envMapIntensity: 1.0 });
  });
  const byStyle = styles.map(() => []);
  const roofGeoms = [];
  const center = (min + max) / 2;
  const buildingRects = [];
  for (const b of blocks) {
    if (b.park) continue;
    const lots = bsp({ x0: b.x0 + 1, x1: b.x1 - 1, y0: b.y0 + 1, y1: b.y1 - 1 }, r, 0);
    for (const lot of lots) {
      const w = lot.x1 - lot.x0 - 1.5;
      const d = lot.y1 - lot.y0 - 1.5;
      if (w < 8 || d < 8) continue;
      const touchesStreet = lot.x0 <= b.x0 + 1.5 || lot.x1 >= b.x1 - 1.5 || lot.y0 <= b.y0 + 1.5 || lot.y1 >= b.y1 - 1.5;
      if (!touchesStreet && r() < 0.6) continue; // inner courtyards
      if (r() < 0.07) continue; // small plazas
      const cx = (lot.x0 + lot.x1) / 2;
      const cy = (lot.y0 + lot.y1) / 2;
      const distC = Math.hypot(cx - center, cy - center) / (max - min);
      const downtown = Math.max(0, 1 - distC * 1.6);
      const floors = Math.max(2, Math.round(3 + downtown * downtown * 26 * (0.4 + r() * 0.8) + r() * 4));
      const h = floors * 3 + 1;
      const style = downtown > 0.45 ? pick(r, ['glass', 'glass', 'teal', 'modern', 'office']) : pick(r, ['brick', 'office', 'sandstone', 'modern', 'brick', 'teal']);
      const k = styles.indexOf(style);
      byStyle[k].push(facadeBox(w, h, d, cx, CURB + h / 2, cy, r));
      roofGeoms.push(worldUVBox(w + 0.5, 0.5, d + 0.5, cx, CURB + h + 0.25, cy));
      // rooftop plant
      if (r() < 0.75) roofGeoms.push(worldUVBox(Math.min(6, w * 0.3), 1.8, Math.min(5, d * 0.3), cx + (r() - 0.5) * w * 0.4, CURB + h + 1.4, cy + (r() - 0.5) * d * 0.4));
      // setback tower for tall buildings
      if (floors > 14 && w > 16 && d > 16) {
        const h2 = Math.round(floors * (0.3 + r() * 0.4)) * 3;
        byStyle[k].push(facadeBox(w * 0.6, h2, d * 0.6, cx, CURB + h + h2 / 2, cy, r));
        roofGeoms.push(worldUVBox(w * 0.6 + 0.4, 0.5, d * 0.6 + 0.4, cx, CURB + h + h2 + 0.25, cy));
      }
      const rect = { x0: cx - w / 2, x1: cx + w / 2, y0: cy - d / 2, y1: cy + d / 2, h };
      b.buildings.push(rect);
      buildingRects.push(rect);
    }
  }
  byStyle.forEach((geoms, k) => {
    if (!geoms.length) return;
    const m = new THREE.Mesh(mergeGeometries(geoms), facadeMats[k]);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
  });
  const roofs = new THREE.Mesh(mergeGeometries(roofGeoms), new THREE.MeshStandardMaterial({ color: 0x6d6f72, roughness: 0.95 }));
  roofs.castShadow = roofs.receiveShadow = true;
  group.add(roofs);

  // ------------------------------------------------------------------ trees
  const treeSpots = [];
  for (const b of blocks) {
    // street trees along the sidewalk (kerb side), skipping corners
    const kerb = ROAD_HALF + 1.1;
    for (const side of ['n', 's', 'w', 'e']) {
      const len = side === 'n' || side === 's' ? b.x1 - b.x0 : b.y1 - b.y0;
      for (let s = 14; s < len - 12; s += 13 + r() * 4) {
        if (r() < 0.25) continue;
        let x;
        let y;
        if (side === 'n') [x, y] = [b.x0 + s, c(b.j) + kerb];
        if (side === 's') [x, y] = [b.x0 + s, c(b.j + 1) - kerb];
        if (side === 'w') [x, y] = [c(b.i) + kerb, b.y0 + s];
        if (side === 'e') [x, y] = [c(b.i + 1) - kerb, b.y0 + s];
        treeSpots.push([x, y, 0.8 + r() * 0.4, 'leafy']);
      }
    }
    if (b.park) {
      for (let k = 0; k < 38; k++) treeSpots.push([b.x0 + 4 + r() * (b.x1 - b.x0 - 8), b.y0 + 4 + r() * (b.y1 - b.y0 - 8), 0.9 + r() * 0.9]);
    }
  }
  // countryside forest ring beyond the city
  for (let k = 0; k < 520; k++) {
    const a = r() * Math.PI * 2;
    const d = (max - min) / 2 + 30 + r() * 420;
    const x = Math.cos(a) * d * (1 + r() * 0.2);
    const y = Math.sin(a) * d;
    if (Math.max(Math.abs(x), Math.abs(y)) < max + EDGE + 6) continue;
    treeSpots.push([x, y, 1 + r() * 1.3]);
  }
  group.add(...trees(treeSpots, r));

  // ------------------------------------------------------------------ street lights
  const lampSpots = [];
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        if ((dx && i + 1 >= N) || (dy && j + 1 >= N)) continue;
        for (let s = 30; s < CITY.SPACING - 25; s += 40) {
          const side = (s / 40) % 2 < 1 ? 1 : -1;
          lampSpots.push([c(i) + dx * s - dy * side * (ROAD_HALF + 0.6), c(j) + dy * s + dx * side * (ROAD_HALF + 0.6), Math.atan2(dy, dx) + (side > 0 ? -Math.PI / 2 : Math.PI / 2)]);
        }
      }
    }
  const lamps = streetLights(lampSpots);
  group.add(lamps.group);

  // distant hills
  const hillMat = new THREE.MeshStandardMaterial({ color: 0x4f6a45, roughness: 1, flatShading: true });
  for (let k = 0; k < 26; k++) {
    const a = (k / 26) * Math.PI * 2 + r() * 0.2;
    const d = 1200 + r() * 500;
    const h = 90 + r() * 220;
    const hill = new THREE.Mesh(new THREE.ConeGeometry(220 + r() * 260, h, 7, 1), hillMat);
    hill.position.set(Math.cos(a) * d, h / 2 - 5, Math.sin(a) * d);
    hill.rotation.y = r() * 3;
    group.add(hill);
  }

  return {
    group,
    graph,
    blocks,
    buildingRects,
    facadeMats,
    lampMaterial: lamps.lampMaterial,
    bounds: { min, max },
    /** true if the straight line a->b passes through a building (used for sensor occlusion) */
    occluded(ax, ay, bx, by) {
      const len = Math.hypot(bx - ax, by - ay);
      const steps = Math.ceil(len / 3);
      for (let k = 1; k < steps; k++) {
        const t = k / steps;
        const x = ax + (bx - ax) * t;
        const y = ay + (by - ay) * t;
        const bi = Math.floor((x - min) / CITY.SPACING);
        const bj = Math.floor((y - min) / CITY.SPACING);
        const blk = blocks[bi * (N - 1) + bj];
        if (!blk || bi < 0 || bj < 0 || bi >= N - 1 || bj >= N - 1) continue;
        for (const rc of blk.buildings) if (x > rc.x0 && x < rc.x1 && y > rc.y0 && y < rc.y1) return true;
      }
      return false;
    },
  };
}

// ---------------------------------------------------------------------- helpers
function pick(r, arr) {
  return arr[Math.floor(r() * arr.length)];
}

function bsp(rect, r, depth) {
  const w = rect.x1 - rect.x0;
  const d = rect.y1 - rect.y0;
  const minSize = 16;
  if ((w < minSize * 2 && d < minSize * 2) || depth > 4 || (depth > 1 && r() < 0.18)) return [rect];
  const splitX = w > d ? true : w < d ? false : r() < 0.5;
  if (splitX && w >= minSize * 2) {
    const s = rect.x0 + minSize + r() * (w - 2 * minSize);
    return [...bsp({ ...rect, x1: s }, r, depth + 1), ...bsp({ ...rect, x0: s }, r, depth + 1)];
  }
  if (!splitX && d >= minSize * 2) {
    const s = rect.y0 + minSize + r() * (d - 2 * minSize);
    return [...bsp({ ...rect, y1: s }, r, depth + 1), ...bsp({ ...rect, y0: s }, r, depth + 1)];
  }
  return [rect];
}

/** Box whose UVs are in metres (texture repeat controls tile size). */
function worldUVBox(w, h, d, x, y, z) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const pos = g.attributes.position;
  const nrm = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(nrm.getX(i));
    const ny = Math.abs(nrm.getY(i));
    const px = pos.getX(i) + x;
    const py = pos.getY(i) + y;
    const pz = pos.getZ(i) + z;
    if (ny > 0.5) uv.setXY(i, px, pz);
    else if (nx > 0.5) uv.setXY(i, pz, py);
    else uv.setXY(i, px, py);
  }
  g.translate(x, y, z);
  return g;
}

/** Building box with facade UVs: one texture tile = 12 m × 12 m (4 bays × 4 floors). */
function facadeBox(w, h, d, x, y, z, r) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const nrm = g.attributes.normal;
  const off = Math.floor(r() * 4) * 0.25;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(nrm.getX(i));
    const ny = Math.abs(nrm.getY(i));
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (ny > 0.5) uv.setXY(i, 0.02, 0.02); // roof (hidden under the roof slab)
    else {
      const faceW = nx > 0.5 ? d : w;
      // snap to whole bays so windows are not cut at the corners
      uv.setXY(i, off + u * Math.max(1, Math.round(faceW / 3)) / 4, (v * h) / 12);
    }
  }
  g.translate(x, y, z);
  return g;
}

function instancedStrips(list, material) {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geo, material, list.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  list.forEach(([x, y, len, wid, yaw], k) => {
    q.setFromAxisAngle(up, -yaw);
    m.compose(new THREE.Vector3(x, 0.012, y), q, new THREE.Vector3(len, 1, wid));
    mesh.setMatrixAt(k, m);
  });
  mesh.receiveShadow = true;
  return mesh;
}

function trees(spots, r) {
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 3, 6);
  trunkGeo.translate(0, 1.5, 0);
  const crownA = new THREE.IcosahedronGeometry(2.1, 1);
  crownA.translate(0, 4.6, 0);
  const crownB = new THREE.ConeGeometry(2.0, 5.5, 8);
  crownB.translate(0, 5.4, 0);
  const trunk = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x5a4330, roughness: 1 }), spots.length);
  const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true });
  const leafy = spots.filter((s) => s[3] === 'leafy' || r() < 0.6);
  const leafySet = new Set(leafy);
  const conifer = spots.filter((s) => !leafySet.has(s));
  const crowns = new THREE.InstancedMesh(crownA, crownMat, leafy.length);
  const pines = new THREE.InstancedMesh(crownB, crownMat, conifer.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const col = new THREE.Color();
  spots.forEach(([x, y, s], k) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * 6.28);
    m.compose(new THREE.Vector3(x, CITY.CURB, y), q, new THREE.Vector3(s, s, s));
    trunk.setMatrixAt(k, m);
  });
  leafy.forEach(([x, y, s], k) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * 6.28);
    m.compose(new THREE.Vector3(x, CITY.CURB, y), q, new THREE.Vector3(s * (0.9 + r() * 0.3), s * (0.85 + r() * 0.3), s * (0.9 + r() * 0.3)));
    crowns.setMatrixAt(k, m);
    crowns.setColorAt(k, col.setHSL(0.24 + r() * 0.08, 0.45 + r() * 0.2, 0.22 + r() * 0.1));
  });
  conifer.forEach(([x, y, s], k) => {
    m.compose(new THREE.Vector3(x, CITY.CURB, y), q, new THREE.Vector3(s, s * (0.9 + r() * 0.4), s));
    pines.setMatrixAt(k, m);
    pines.setColorAt(k, col.setHSL(0.3 + r() * 0.05, 0.4, 0.17 + r() * 0.06));
  });
  for (const im of [trunk, crowns, pines]) {
    im.castShadow = true;
    im.receiveShadow = true;
  }
  return [trunk, crowns, pines];
}

function streetLights(spots) {
  const group = new THREE.Group();
  const poleGeo = new THREE.CylinderGeometry(0.09, 0.13, 8, 6);
  poleGeo.translate(0, 4, 0);
  const armGeo = new THREE.BoxGeometry(2.2, 0.12, 0.12);
  armGeo.translate(1.1, 7.9, 0);
  const pole = mergeGeometries([poleGeo, armGeo]);
  const headGeo = new THREE.BoxGeometry(0.9, 0.18, 0.4);
  headGeo.translate(2.0, 7.78, 0);
  const metal = new THREE.MeshStandardMaterial({ color: 0x3b4046, roughness: 0.5, metalness: 0.6 });
  const lampMaterial = new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: 0xffd9a0, emissiveIntensity: 0 });
  const poles = new THREE.InstancedMesh(pole, metal, spots.length);
  const heads = new THREE.InstancedMesh(headGeo, lampMaterial, spots.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  spots.forEach(([x, y, yaw], k) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw);
    m.compose(new THREE.Vector3(x, CITY.CURB, y), q, new THREE.Vector3(1, 1, 1));
    poles.setMatrixAt(k, m);
    heads.setMatrixAt(k, m);
  });
  poles.castShadow = true;
  group.add(poles, heads);
  return { group, lampMaterial };
}
