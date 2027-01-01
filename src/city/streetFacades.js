/**
 * Detail fasad yang menghadap jalan (murni): kanopi belang, papan toko TANPA tulisan (tidak mengarang nama),
 * pot tanaman, unit AC, dan list lantai. Jalan besar = deret ruko; jalan lingkungan = kanopi teras saja.
 */
import { cleanRing, orientRing } from '../geo/polygon.js';
import { hash01 } from './tileDetail.js';
import { MAIN } from './streetKinds.js';

export const FACADE = Object.freeze({ unit: 5, depth: 1.15, maxUnits: 320, minEdge: 3.5, reach: 11 });
const AWNING = ['#d7263d', '#1b7f5c', '#1f6fb2', '#f08a24', '#7a3b9a', '#0f8b8d', '#b5482f'];
const HOUSE_AWNING = ['#a9573c', '#5d7a8c', '#6f8f5a', '#8c6f52'];
const SIGNS = [['#f4c430', '#23304a'], ['#e8472f', '#fff4e0'], ['#2563a8', '#fff4e0'], ['#2f8f4e', '#fff4e0'], ['#f6f1e4', '#c2372b'], ['#25304a', '#f4c430']];

/** Sisi gedung yang menghadap jalan: {ax, az, ux, uz, ox, oz, len, height, main}. Jalan besar didahulukan. */
export function frontEdges(tile, index) {
  const out = [];
  for (const b of tile.buildings) {
    if (b.height < 2.6) continue;
    const ring = orientRing(cleanRing(b.ring), true);
    for (let i = 0; i < ring.length; i += 1) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[(i + 1) % ring.length];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < FACADE.minEdge) continue;
      const ux = (bx - ax) / len;
      const uz = (bz - az) / len;
      const ox = uz; // normal keluar untuk ring berluas positif
      const oz = -ux;
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      const road = index.nearestRoad(mx, mz);
      if (!road) continue;
      const gap = road.d - road.road.width / 2;
      if (gap < FACADE.depth + 0.3 || gap > FACADE.reach) continue;
      if (((road.x - mx) * ox + (road.z - mz) * oz) / road.d < 0.75) continue;
      if (index.blocked(mx + ox * 1.25, mz + oz * 1.25)) continue;
      out.push({ ax, az, ux, uz, ox, oz, len, height: b.height, main: MAIN.has(road.road.cls) });
    }
  }
  return out.sort((a, b) => Number(b.main) - Number(a.main));
}

/** Satu petak toko/teras selebar `w` berpusat `s` meter dari awal sisi. */
function shopUnit(mesh, e, s, w, seed) {
  const h = (k) => hash01(seed, k, 31);
  const at = (a, out, y) => [e.ax + e.ux * (s + a) + e.ox * out, y, e.az + e.uz * (s + a) + e.oz * out];
  const box = (a, out, hu, hv, y0, y1, hex) => { const p = at(a, out, 0); mesh.box(p[0], p[2], e.ux, e.uz, hu, hv, y0, y1, hex); };
  const top = Math.min(3.02, e.height - 0.15);
  const low = top - 0.42;
  const half = w / 2 - 0.12;
  const palette = e.main ? AWNING : HOUSE_AWNING;
  const color = palette[Math.floor(h(1) * palette.length)];
  const striped = e.main && h(2) < 0.6;
  const stripes = striped ? Math.max(3, Math.round((half * 2) / 0.7)) : 1;
  const slope = [e.ox * (top - low), FACADE.depth, e.oz * (top - low)];
  for (let i = 0; i < stripes; i += 1) {
    const a0 = -half + (2 * half * i) / stripes;
    const a1 = -half + (2 * half * (i + 1)) / stripes;
    const hex = i % 2 ? '#f4efe4' : color;
    mesh.quad(at(a0, 0.03, top), at(a1, 0.03, top), at(a1, FACADE.depth, low), at(a0, FACADE.depth, low), slope, hex);
    mesh.quad(at(a0, FACADE.depth, low - 0.2), at(a1, FACADE.depth, low - 0.2), at(a1, FACADE.depth, low), at(a0, FACADE.depth, low), [e.ox, 0, e.oz], hex);
  }
  if (e.main && e.height >= 4.3) { // papan toko: bidang berwarna + dua bilah "huruf"
    const [bg, ink] = SIGNS[Math.floor(h(3) * SIGNS.length)];
    box(0, 0.09, half, 0.07, 3.16, 3.92, bg);
    const len = half * (0.35 + h(4) * 0.4);
    mesh.quad(at(-len, 0.17, 3.54), at(len, 0.17, 3.54), at(len, 0.17, 3.74), at(-len, 0.17, 3.74), [e.ox, 0, e.oz], ink);
    mesh.quad(at(-len * 0.6, 0.17, 3.3), at(len * 0.6, 0.17, 3.3), at(len * 0.6, 0.17, 3.42), at(-len * 0.6, 0.17, 3.42), [e.ox, 0, e.oz], ink);
  }
  if (h(5) < (e.main ? 0.5 : 0.35)) { // pot di satu atau dua ujung teras
    for (const a of h(8) < 0.5 ? [-half + 0.25] : [-half + 0.25, half - 0.25]) {
      const p = at(a, 0.32, 0);
      mesh.box(p[0], p[2], e.ux, e.uz, 0.15, 0.15, 0, 0.34, '#b5653b');
      mesh.box(p[0], p[2], e.ux, e.uz, 0.2, 0.2, 0.34, 0.62, '#3f9b45');
      const c = Math.SQRT1_2; // tajuk kedua diputar 45° agar tidak terlihat kotak
      mesh.box(p[0], p[2], (e.ux - e.uz) * c, (e.uz + e.ux) * c, 0.17, 0.17, 0.46, 0.8, '#4fae4a');
    }
  }
  if (e.height >= 6.4 && h(6) < 0.4) box(half * (h(7) - 0.5), 0.17, 0.4, 0.15, 4.35, 4.8, '#e6e8ea'); // unit AC
}

/**
 * Pasang detail pada sisi-sisi depan (dibatasi FACADE.maxUnits petak). Yield berkala agar bisa dicicil.
 * @returns {Generator<void, number>} jumlah petak terpasang
 */
export function* facadeSteps(tile, index, mesh, seed) {
  const edges = frontEdges(tile, index);
  yield;
  let units = 0;
  for (const [ei, e] of edges.entries()) {
    if (units >= FACADE.maxUnits) break;
    const chance = hash01(seed, ei, 17);
    if (!e.main && chance > 0.45) continue;
    const usable = e.main ? e.len - 0.3 : Math.min(e.len - 0.6, 4.5);
    const count = e.main ? Math.max(1, Math.round(usable / FACADE.unit)) : 1;
    const w = usable / count;
    const start = (e.len - usable) / 2;
    for (let k = 0; k < count; k += 1) shopUnit(mesh, e, start + w * (k + 0.5), w, (seed ^ Math.imul(ei * 64 + k + 1, 2654435761)) | 0);
    units += count;
    if (e.main) {
      for (let y = 6.4; y < e.height - 0.6; y += 3.2) { // list lantai: garis bayangan antar-tingkat
        const p = [e.ax + e.ux * (e.len / 2) + e.ox * 0.08, e.az + e.uz * (e.len / 2) + e.oz * 0.08];
        mesh.box(p[0], p[1], e.ux, e.uz, e.len / 2, 0.09, y - 0.08, y + 0.08, '#ece5d4');
      }
    }
    if (ei % 12 === 11) yield;
  }
  return units;
}
