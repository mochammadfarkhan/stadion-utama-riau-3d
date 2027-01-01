/**
 * Rincian jalan VERSI IDEAL per petak kota (murni, deterministik dari key petak; bukan survei kondisi asli):
 * trotoar menerus + kerb hitam-putih + jalur pemandu kuning, pagar tanaman di sisi median, zebra cross + patok,
 * perabot jalan (bangku, tempat sampah, pot bunga, umbul-umbul) dan halte. Fasad toko: streetFacades.js.
 * Dua kelompok geometri: `datar` (lantai jalan) dan `tegak` (boleh ditembus pandang bila menutupi pemain).
 */
import { pointInPolygon } from '../geo/polygon.js';
import { dualRoads, nodeKey } from './trafficLanes.js';
import { hash01 } from './tileDetail.js';
import { createMesher } from './streetMesher.js';
import { facadeSteps } from './streetFacades.js';
import { MAIN, MINOR } from './streetKinds.js';

export const STREET = Object.freeze({ step: 2, y: 0.07, kerbY: 0.16, kerbW: 0.22, mainW: 2.4, minorW: 1.3, furnitureGap: 17, halteGap: 230 });
const HALTE_CLASSES = new Set(['trunk', 'primary', 'secondary']);
/** Jalan kendaraan: trotoar terputus saat memotongnya. */
const VEHICLE = new Set([...MAIN, ...MINOR, 'service', 'motorway', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']);
const CELL = 24;
const REACH = 14; // jangkauan pencarian jalan dari fasad (di luar setengah lebar jalan)

const keyHash = (key) => [...String(key)].reduce((s, ch) => (Math.imul(s, 31) + ch.charCodeAt(0)) | 0, 7);

/** Indeks spasial petak: halangan (gedung, air, badan jalan, `reserved`) dan jalan terdekat. */
export function createStreetIndex(tile, reserved = () => false) {
  const grid = new Map();
  const put = (minX, minZ, maxX, maxZ, item) => {
    for (let gx = Math.floor(minX / CELL); gx <= Math.floor(maxX / CELL); gx += 1) {
      for (let gz = Math.floor(minZ / CELL); gz <= Math.floor(maxZ / CELL); gz += 1) {
        const k = `${gx},${gz}`;
        const list = grid.get(k);
        if (list) list.push(item); else grid.set(k, [item]);
      }
    }
  };
  const putRing = (ring, kind) => {
    let minX = Infinity; let minZ = Infinity; let maxX = -Infinity; let maxZ = -Infinity;
    for (const [x, z] of ring) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    put(minX, minZ, maxX, maxZ, { kind, ring });
  };
  for (const b of tile.buildings) putRing(b.ring, 'b');
  for (const w of tile.water ?? []) putRing(w.outer, 'w');
  for (const r of tile.roads) {
    if (!VEHICLE.has(r.cls)) continue;
    const pad = r.width / 2 + REACH;
    for (let i = 0; i + 1 < r.pts.length; i += 1) {
      const [ax, az] = r.pts[i];
      const [bx, bz] = r.pts[i + 1];
      put(Math.min(ax, bx) - pad, Math.min(az, bz) - pad, Math.max(ax, bx) + pad, Math.max(az, bz) + pad, { kind: 'r', road: r, ax, az, bx, bz });
    }
  }
  const near = (x, z) => grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? [];
  const closest = (x, z, it) => {
    const dx = it.bx - it.ax;
    const dz = it.bz - it.az;
    const t = Math.max(0, Math.min(1, ((x - it.ax) * dx + (z - it.az) * dz) / (dx * dx + dz * dz || 1)));
    const px = it.ax + dx * t;
    const pz = it.az + dz * t;
    return { x: px, z: pz, d: Math.hypot(x - px, z - pz) };
  };
  return {
    inBuilding: (x, z) => near(x, z).some((it) => it.kind === 'b' && pointInPolygon(x, z, it.ring)),
    blocked(x, z) {
      if (reserved(x, z)) return true;
      for (const it of near(x, z)) {
        if (it.kind === 'r') { if (closest(x, z, it).d < it.road.width / 2 + 0.1) return true; } else if (pointInPolygon(x, z, it.ring)) return true;
      }
      return false;
    },
    /** Jalan utama/lingkungan terdekat: {road, x, z, d} atau null. */
    nearestRoad(x, z) {
      let best = null;
      for (const it of near(x, z)) {
        if (it.kind !== 'r' || !(MAIN.has(it.road.cls) || MINOR.has(it.road.cls))) continue;
        const c = closest(x, z, it);
        if (!best || c.d - it.road.width / 2 < best.d - best.road.width / 2) best = { road: it.road, ...c };
      }
      return best;
    },
  };
}

/** Panggil fn tiap `gap` meter sepanjang jalan, mulai dari `start`. */
function along(road, start, gap, fn) {
  let s = 0;
  let next = start;
  let k = 0;
  for (let i = 0; i + 1 < road.pts.length; i += 1) {
    const [ax, az] = road.pts[i];
    const [bx, bz] = road.pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-3) continue;
    const ux = (bx - ax) / len;
    const uz = (bz - az) / len;
    for (; next < s + len; next += gap, k += 1) fn(ax + ux * (next - s), az + uz * (next - s), ux, uz, k);
    s += len;
  }
}

/**
 * Halte di jalan besar, berselang kiri/kanan. Dipakai juga oleh pohon (tileDetail.js) agar tidak menembus atapnya.
 * @returns {Array<{x:number, z:number, ux:number, uz:number, side:number}>} (x, z) = pusat halte; side = arah menjauhi jalan
 */
export function halteSlots(tile, index = createStreetIndex(tile)) {
  const out = [];
  const seed = keyHash(tile.key);
  for (const [ri, r] of tile.roads.entries()) {
    if (!HALTE_CLASSES.has(r.cls)) continue;
    along(r, 20 + hash01(seed, ri, 41) * STREET.halteGap, STREET.halteGap, (px, pz, ux, uz, k) => {
      const side = (k + ri) % 2 === 0 ? 1 : -1;
      const off = side * (r.width / 2 + 1.8);
      const x = px - uz * off;
      const z = pz + ux * off;
      const free = [[-2.2, -0.7], [2.2, -0.7], [-2.2, 0.7], [2.2, 0.7], [0, 0]].every(([a, b]) => !index.blocked(x + ux * a - uz * b, z + uz * a + ux * b));
      if (free && !out.some((h) => Math.hypot(h.x - x, h.z - z) < 40)) out.push({ x, z, ux, uz, side });
    });
  }
  return out;
}

/** Vektor miter per titik (arah kiri-normal, panjang = faktor sambungan ≤ 2): pita trotoar menyambung tanpa tumpang-tindih. */
function miters(pts) {
  const normals = [];
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dz = pts[i + 1][1] - pts[i][1];
    const l = Math.hypot(dx, dz) || 1;
    normals.push([-dz / l, dx / l]);
  }
  return pts.map((_, i) => {
    const a = normals[i - 1] ?? normals[i];
    const b = normals[i] ?? normals[i - 1];
    const mx = a[0] + b[0];
    const mz = a[1] + b[1];
    const l = Math.hypot(mx, mz);
    if (l < 1e-6) return b;
    const scale = Math.min(2, 1 / Math.max(0.01, (mx * b[0] + mz * b[1]) / l));
    return [(mx / l) * scale, (mz / l) * scale];
  });
}

/** Trotoar + kerb (atau pagar tanaman di sisi median) satu jalan. */
function sidewalk(road, dual, index, datar) {
  const main = MAIN.has(road.cls);
  const half = road.width / 2;
  const width = main ? STREET.mainW : STREET.minorW;
  const m = miters(road.pts);
  let s = 0;
  for (let i = 0; i + 1 < road.pts.length; i += 1) {
    const [ax, az] = road.pts[i];
    const [bx, bz] = road.pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-3) continue;
    const n = Math.max(1, Math.ceil(len / STREET.step));
    for (let j = 0; j < n; j += 1) {
      const t0 = j / n;
      const t1 = (j + 1) / n;
      const shade = Math.floor((s + len * t0) / 2) % 2;
      for (const side of [1, -1]) {
        const at = (t, off, y) => [
          ax + (bx - ax) * t + side * off * (m[i][0] + (m[i + 1][0] - m[i][0]) * t), y,
          az + (bz - az) * t + side * off * (m[i][1] + (m[i + 1][1] - m[i][1]) * t),
        ];
        const tm = (t0 + t1) / 2;
        if ([0.3, width * 0.55, width].some((o) => { const p = at(tm, half + o, 0); return index.blocked(p[0], p[2]); })) continue;
        const strip = (o0, o1, y, hex, from = t0, to = t1) => datar.quad(at(from, o0, y), at(to, o0, y), at(to, o1, y), at(from, o1, y), [0, 1, 0], hex);
        const toRoad = [(side * (bz - az)) / len, 0, (-side * (bx - ax)) / len];
        const kerb = (from, to, hex) => {
          strip(half - 0.02, half + STREET.kerbW, STREET.kerbY, hex, from, to);
          datar.quad(at(from, half - 0.02, 0), at(to, half - 0.02, 0), at(to, half - 0.02, STREET.kerbY), at(from, half - 0.02, STREET.kerbY), toRoad, hex);
        };
        if (main) { // kerb belang hitam-putih per 1 m
          const parts = Math.max(1, Math.round((len / n) / 1));
          for (let p = 0; p < parts; p += 1) {
            const from = t0 + ((t1 - t0) * p) / parts;
            const to = t0 + ((t1 - t0) * (p + 1)) / parts;
            kerb(from, to, Math.floor(s + len * from + 0.01) % 2 ? '#2d2d31' : '#f1eee6');
          }
        } else kerb(t0, t1, '#a8a398');
        if (dual && side === 1) { // sisi median: pagar tanaman pendek, bukan trotoar
          strip(half + STREET.kerbW, half + 0.9, 0.5, shade ? '#3f8f3a' : '#4a9c42');
          datar.quad(at(t0, half + STREET.kerbW, 0), at(t1, half + STREET.kerbW, 0), at(t1, half + STREET.kerbW, 0.5), at(t0, half + STREET.kerbW, 0.5), toRoad, '#2f7430');
          continue;
        }
        const paving = main ? (shade ? '#c79f7e' : '#d2ad8a') : (shade ? '#b7b0a2' : '#c2bbae');
        strip(half + STREET.kerbW, half + width, STREET.y, paving);
        if (main) strip(half + width * 0.55, half + width * 0.55 + 0.3, STREET.y + 0.008, '#efbb1c'); // jalur pemandu
      }
    }
    s += len;
  }
}

/** Titik sejauh `dist` dari simpul i sepanjang jalan ke arah `dir`; null bila jalan habis. */
function walkFrom(pts, i, dir, dist) {
  let left = dist;
  for (let j = i; j + dir >= 0 && j + dir < pts.length; j += dir) {
    const [ax, az] = pts[j];
    const [bx, bz] = pts[j + dir];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-3) continue;
    if (left <= len) {
      const ux = (bx - ax) / len;
      const uz = (bz - az) / len;
      return { x: ax + ux * left, z: az + uz * left, ux, uz };
    }
    left -= len;
  }
  return null;
}

/** Zebra cross di dekat persimpangan jalan besar, plus patok di kedua ujungnya. @returns {Array<{x,z,ux,uz,width}>} */
export function crossings(tile, index) {
  const nodes = new Map();
  for (const road of tile.roads) {
    if (!MAIN.has(road.cls) && !MINOR.has(road.cls)) continue;
    road.pts.forEach(([x, z], i) => {
      const k = nodeKey(x, z);
      const list = nodes.get(k);
      if (list) list.push({ road, i }); else nodes.set(k, [{ road, i }]);
    });
  }
  const dirs = (road, i) => [-1, 1].filter((d) => road.pts[i + d]).map((d) => {
    const dx = road.pts[i + d][0] - road.pts[i][0];
    const dz = road.pts[i + d][1] - road.pts[i][1];
    const l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  });
  const out = [];
  for (const road of tile.roads) {
    if (!MAIN.has(road.cls)) continue;
    road.pts.forEach(([x, z], i) => {
      const mine = dirs(road, i);
      // hanya simpang sungguhan: ada jalan lain yang memotong (sambungan lurus bukan persimpangan)
      const cross = (nodes.get(nodeKey(x, z)) ?? []).filter((o) => o.road !== road
        && dirs(o.road, o.i).some(([ox, oz]) => mine.every(([mx, mz]) => Math.abs(mx * ox + mz * oz) < 0.9)));
      if (!cross.length) return;
      const gap = Math.max(...cross.map((o) => o.road.width)) / 2 + 2.4;
      for (const dir of [-1, 1]) {
        const p = walkFrom(road.pts, i, dir, gap);
        if (!p || out.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < 9)) continue;
        const edge = road.width / 2 + 1.2;
        if (index.inBuilding(p.x - p.uz * edge, p.z + p.ux * edge) || index.inBuilding(p.x + p.uz * edge, p.z - p.ux * edge)) continue;
        out.push({ ...p, width: road.width });
      }
    });
  }
  return out;
}

function paintCrossing(c, index, datar, tegak) {
  const { x, z, ux, uz, width } = c;
  const at = (a, o, y) => [x + ux * a - uz * o, y, z + uz * a + ux * o];
  for (let o = -width / 2 + 0.8; o <= width / 2 - 0.8; o += 1.15) {
    datar.quad(at(-1.5, o - 0.3, 0.152), at(1.5, o - 0.3, 0.152), at(1.5, o + 0.3, 0.152), at(-1.5, o + 0.3, 0.152), [0, 1, 0], '#f6f4ec');
  }
  for (const side of [-1, 1]) {
    for (const a of [-2, 2]) {
      const [px, , pz] = at(a, side * (width / 2 + 0.55), 0);
      if (index.blocked(px, pz)) continue;
      tegak.box(px, pz, ux, uz, 0.08, 0.08, 0, 0.72, '#e4e6ea');
      tegak.box(px, pz, ux, uz, 0.1, 0.1, 0.72, 0.86, '#d6343c');
    }
  }
}

const FLOWERS = ['#ef4f86', '#ffd23f', '#ff7a2f', '#f7f3ff'];
const BINS = ['#2e9e4f', '#f2c11d', '#2b6fd1'];

/** Satu perabot di (x, z); u = arah jalan, (ox, oz) = arah menjauhi jalan. */
function furniture(mesh, x, z, ux, uz, ox, oz, pick, tint) {
  if (pick < 0.38) { // pot bunga
    mesh.box(x, z, ux, uz, 0.75, 0.28, 0, 0.45, '#b9603a');
    for (const a of [-0.45, 0, 0.45]) {
      mesh.box(x + ux * a, z + uz * a, ux, uz, 0.2, 0.2, 0.45, 0.72, '#3f9b45');
      mesh.box(x + ux * a, z + uz * a, uz, -ux, 0.1, 0.1, 0.72, 0.86, FLOWERS[Math.floor(tint * 97 + a * 7 + 4) % FLOWERS.length]);
    }
    return;
  }
  if (pick < 0.62) { // bangku menghadap jalan
    for (const a of [-0.75, 0.75]) mesh.box(x + ux * a, z + uz * a, ux, uz, 0.05, 0.22, 0, 0.42, '#3a3f47');
    mesh.box(x, z, ux, uz, 0.95, 0.25, 0.42, 0.5, '#a8692f');
    mesh.box(x + ox * 0.25, z + oz * 0.25, ux, uz, 0.95, 0.04, 0.62, 0.98, '#a8692f');
    return;
  }
  if (pick < 0.82) { // tempat sampah terpilah
    BINS.forEach((hex, i) => {
      const a = (i - 1) * 0.48;
      mesh.box(x + ux * a, z + uz * a, ux, uz, 0.19, 0.19, 0, 0.75, hex);
      mesh.box(x + ux * a, z + uz * a, ux, uz, 0.22, 0.22, 0.75, 0.86, '#2f343b');
    });
    return;
  }
  mesh.box(x, z, ux, uz, 0.05, 0.05, 0, 3.5, '#d9dde2'); // umbul-umbul merah putih
  mesh.box(x + ux * 0.32, z + uz * 0.32, ux, uz, 0.26, 0.02, 2.65, 3.3, '#d6343c');
  mesh.box(x + ux * 0.32, z + uz * 0.32, ux, uz, 0.26, 0.02, 2.0, 2.65, '#f6f4ec');
}

function halte(mesh, h) {
  const { x, z, ux, uz, side } = h;
  const ox = -uz * side;
  const oz = ux * side;
  const at = (a, b) => [x + ux * a + ox * b, z + uz * a + oz * b];
  for (const [a, b] of [[-1.9, -0.6], [1.9, -0.6], [-1.9, 0.6], [1.9, 0.6]]) mesh.box(...at(a, b), ux, uz, 0.06, 0.06, 0, 2.55, '#d9dde2');
  mesh.box(x, z, ux, uz, 2.25, 0.9, 2.55, 2.72, '#147d8c');
  mesh.box(...at(0, -0.9), ux, uz, 2.25, 0.03, 2.38, 2.6, '#f4c430'); // lisplang kuning
  mesh.box(...at(0, 0.65), ux, uz, 1.85, 0.03, 0.75, 2.05, '#a9d4e6'); // dinding kaca belakang
  mesh.box(...at(0, 0.3), ux, uz, 1.5, 0.2, 0.42, 0.5, '#a8692f');
  for (const a of [-1.2, 1.2]) mesh.box(...at(a, 0.3), ux, uz, 0.05, 0.16, 0, 0.42, '#3a3f47');
  mesh.box(...at(2.6, -0.5), ux, uz, 0.04, 0.04, 0, 2.5, '#d9dde2');
  mesh.box(...at(2.6, -0.5), ux, uz, 0.3, 0.04, 2.5, 3.0, '#1f5fb8');
}

/**
 * Rincian jalan satu petak, bisa dicicil (yield per jalan / beberapa gedung).
 * @param {ReturnType<import('./tileData.js').decodeTileData>} tile koordinat dunia
 * @returns {Generator<void, {datar: ReturnType<ReturnType<typeof createMesher>['data']>, tegak: object, stats: object}>}
 */
export function* streetSteps(tile, { reserved = () => false } = {}) {
  const { x: cx, z: cz } = tile.center;
  const datar = createMesher(cx, cz);
  const tegak = createMesher(cx, cz);
  const index = createStreetIndex(tile, reserved);
  yield; // indeks dan pasangan lajur dipisah: langkah pertama tidak menyentak
  const duals = dualRoads(tile.roads);
  yield;
  for (const road of tile.roads) {
    if (!MAIN.has(road.cls) && !MINOR.has(road.cls)) continue;
    sidewalk(road, duals.has(road), index, datar);
    yield;
  }
  const zebra = crossings(tile, index);
  for (const c of zebra) paintCrossing(c, index, datar, tegak);
  const stops = halteSlots(tile, index);
  for (const h of stops) halte(tegak, h);
  yield;
  const seed = keyHash(tile.key);
  let items = 0;
  for (const [ri, road] of tile.roads.entries()) {
    if (!MAIN.has(road.cls)) continue;
    for (const side of [1, -1]) {
      if (side === 1 && duals.has(road)) continue;
      along(road, 4 + hash01(seed, ri, side + 5) * STREET.furnitureGap, STREET.furnitureGap, (px, pz, ux, uz, k) => {
        const off = side * (road.width / 2 + 1.9);
        const x = px - uz * off;
        const z = pz + ux * off;
        if ([-0.9, 0, 0.9].some((a) => index.blocked(x + ux * a, z + uz * a))) return;
        if (stops.some((h) => Math.hypot(h.x - x, h.z - z) < 5) || zebra.some((c) => Math.hypot(c.x - x, c.z - z) < c.width / 2 + 3)) return;
        furniture(tegak, x, z, ux, uz, -uz * side, ux * side, hash01(seed, ri * 512 + k, side + 2), hash01(seed, k, ri + 9));
        items += 1;
      });
    }
    yield;
  }
  const facades = yield* facadeSteps(tile, index, tegak, seed);
  return { datar: datar.data(), tegak: tegak.data(), stats: { zebra: zebra.length, halte: stops.length, perabot: items, fasad: facades } };
}
