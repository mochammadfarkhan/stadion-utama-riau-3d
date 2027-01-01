/**
 * Kendaraan parkir di bahu jalan (murni, deterministik per tile): gerombolan motor tegak lurus tepi jalan, mobil
 * sejajar (menghadap arah lajur kiri), sesekali angkot/truk. Ditolak bila kena bangunan, badan jalan lain,
 * persimpangan, `blocked`, atau dekat kendaraan mangkal (parkedVehicles.js).
 */
import { pointInPolygon } from '../geo/polygon.js';
import { ROADS, HALF } from './trafficConfig.js';
import { nodeKey, dualRoads } from './trafficLanes.js';
import { clearOfBuildings, parkedTargets } from './parkedVehicles.js';
import { hash01 } from './tileDetail.js';

const STEP = 9;
/** Peluang ada yang parkir per sisi per STEP m menurut kelas jalan. */
const CHANCE = Object.freeze({
  primary: 0.05, secondary: 0.08, tertiary: 0.14, unclassified: 0.15, residential: 0.16, living_street: 0.18,
});
const CARS = Object.freeze(['hatch', 'mpv', 'mpv', 'suv', 'sedan']);
const MOTORS = Object.freeze(['matik', 'matik', 'bebek']);
const HEAVY = Object.freeze(['truk', 'boks']);

const keyHash = (key) => [...key].reduce((s, ch) => (Math.imul(s, 31) + ch.charCodeAt(0)) | 0, 7);

const segDist = (x, z, a, b) => {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
};

/** Simpul tempat ≥ 2 jalan bertemu (tak boleh parkir di dekatnya). */
function junctions(roads) {
  const seen = new Map();
  const out = [];
  roads.forEach((r, ri) => {
    for (const [x, z] of r.pts) {
      const k = nodeKey(x, z);
      const first = seen.get(k);
      if (first === undefined) seen.set(k, ri);
      else if (first !== ri) out.push([x, z]);
    }
  });
  return out;
}

const bboxOf = (ring) => {
  let minX = Infinity; let minZ = Infinity; let maxX = -Infinity; let maxZ = -Infinity;
  for (const [x, z] of ring) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  return { ring, minX, minZ, maxX, maxZ };
};

/**
 * @param {{key:string, buildings:Array<{ring:Array<[number,number]>}>, water?:Array<{outer:Array<[number,number]>}>,
 *   roads:Array<{cls:string, width:number, pts:Array<[number,number]>}>}} tile koordinat dunia
 * @param {{blocked?:(x:number,z:number)=>boolean, avoid?:Array<{x:number,z:number}>}} [opts]
 * @returns {Array<{x:number, z:number, yaw:number, model:string, motor:boolean, tint:number}>}
 */
export function parkedSlots(tile, { blocked = () => false, avoid = parkedTargets() } = {}) {
  const roads = tile.roads.filter((r) => ROADS[r.cls]);
  const boxes = tile.buildings.map((b) => bboxOf(b.ring));
  const nodes = junctions(roads);
  const oneway = dualRoads(roads);
  const seed = keyHash(tile.key);
  const out = [];
  const near = [];

  const free = (slot, road) => {
    const [hl, hw] = HALF[slot.model];
    const { x, z } = slot;
    if (blocked(x, z) || tile.water?.some((w) => pointInPolygon(x, z, w.outer))) return false;
    if (avoid.some((a) => Math.hypot(a.x - x, a.z - z) < 14)) return false;
    if (nodes.some(([nx, nz]) => Math.hypot(nx - x, nz - z) < 9)) return false;
    for (const o of roads) { // badan jalan LAIN (persimpangan, jalan sejajar)
      if (o === road) continue;
      for (let i = 0; i + 1 < o.pts.length; i += 1) if (segDist(x, z, o.pts[i], o.pts[i + 1]) < o.width / 2 + hl * 0.6) return false;
    }
    if (out.some((s) => Math.hypot(s.x - x, s.z - z) < (slot.motor && s.motor ? hw * 2 : hl + HALF[s.model][0]))) return false;
    near.length = 0;
    const reach = hl + 1;
    for (const b of boxes) if (x >= b.minX - reach && x <= b.maxX + reach && z >= b.minZ - reach && z <= b.maxZ + reach) near.push(b);
    return clearOfBuildings(slot, { width: hw * 2, length: hl * 2 }, near);
  };

  roads.forEach((road, ri) => {
    const chance = CHANCE[road.cls];
    if (!chance) return;
    const info = ROADS[road.cls];
    const wide = road.width >= 8;
    let s = 0;
    let k = 0;
    let next = 2 + hash01(seed, ri, 1) * STEP;
    for (let i = 0; i + 1 < road.pts.length; i += 1) {
      const [ax, az] = road.pts[i];
      const [bx, bz] = road.pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1e-3) continue;
      const ux = (bx - ax) / len;
      const uz = (bz - az) / len;
      for (; next < s + len; next += STEP, k += 1) {
        for (const side of [1, -1]) {
          if (side < 0 && oneway.has(road)) continue; // lajur terpisah: parkir hanya di sisi kiri (bukan median)
          const id = ri * 4096 + k * 2 + (side > 0 ? 1 : 0);
          if (hash01(seed, id, 2) > chance) continue;
          // sisi `side` = kiri arah side×u, jadi kendaraan sejajar menghadap side×u
          const hx = ux * side;
          const hz = uz * side;
          const px = ax + ux * (next - s);
          const pz = az + uz * (next - s);
          const at = (off, along) => ({ x: px + hz * off + hx * along, z: pz - hx * off + hz * along });
          const pick = hash01(seed, id, 3);
          const tint = hash01(seed, id, 4);
          if (pick < 0.66) {
            const n = 2 + Math.floor(hash01(seed, id, 5) * 4);
            for (let m = 0; m < n; m += 1) {
              const model = MOTORS[Math.floor(hash01(seed, id, 10 + m) * MOTORS.length)];
              // tegak lurus tepi jalan, moncong menghadap ke jalan
              const slot = { ...at(road.width / 2 + (wide ? -0.5 : 0.6), (m - (n - 1) / 2) * 0.85), yaw: Math.atan2(-hz, hx) + (hash01(seed, id, 20 + m) - 0.5) * 0.18, model, motor: true, tint: hash01(seed, id, 30 + m) };
              if (free(slot, road)) out.push(slot);
            }
            continue;
          }
          const heavy = pick > 0.97 && info.grade !== 'kecil';
          const angkot = !heavy && pick > 0.93 && info.grade !== 'kecil';
          const model = heavy ? HEAVY[Math.floor(tint * HEAVY.length)] : angkot ? 'angkot' : CARS[Math.floor(hash01(seed, id, 6) * CARS.length)];
          const off = road.width / 2 + (heavy ? -0.3 : wide ? -0.55 : 0.45);
          const slot = { ...at(off, 0), yaw: Math.atan2(hx, hz), model, motor: false, tint };
          if (free(slot, road)) out.push(slot);
        }
      }
      s += len;
    }
  });
  return out;
}
