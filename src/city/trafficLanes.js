/**
 * Graf jalan lalu lintas (murni): tiap ruas polyline jalan tile = satu segmen; simpul = vertex yang dikuantisasi
 * 1 m (sambungan antar-jalan dan antar-tile memakai vertex yang sama). Tile ditambah/dilepas tanpa bangun ulang.
 */
import { ROADS } from './trafficConfig.js';

export const nodeKey = (x, z) => `${Math.round(x)},${Math.round(z)}`;

/** Polyline jadi daftar ruas berarah {road, mx, mz, ax, az, ux, uz, len}. */
function pieces(road) {
  const out = [];
  for (let i = 0; i + 1 < road.pts.length; i += 1) {
    const [ax, az] = road.pts[i];
    const [bx, bz] = road.pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len > 0.5) out.push({ road, ax, az, len, ux: (bx - ax) / len, uz: (bz - az) / len, mx: (ax + bx) / 2, mz: (az + bz) / 2 });
  }
  return out;
}

/**
 * Lajur terpisah (bermedian) = satu arah. Data tile tak membawa `oneway`, jadi dikenali dari geometri: ada ruas
 * senama berarah berlawanan 4–40 m di KANAN arah polyline (lajur kiri: median selalu di kanan). Berlaku untuk
 * seluruh polyline bila ≥ 40 % panjangnya berpasangan.
 * @returns {Set<object>} jalan yang hanya boleh dilalui searah urutan titiknya
 */
export function dualRoads(roads) {
  const named = roads.filter((r) => r.name && ROADS[r.cls]).flatMap(pieces);
  const paired = new Map();
  const total = new Map();
  for (const s of named) {
    total.set(s.road, (total.get(s.road) ?? 0) + s.len);
    const found = named.some((o) => {
      if (o.road === s.road || o.road.name !== s.road.name || s.ux * o.ux + s.uz * o.uz > -0.9) return false;
      const t = (s.mx - o.ax) * o.ux + (s.mz - o.az) * o.uz;
      if (t < -2 || t > o.len + 2) return false;
      const right = (o.ax + o.ux * t - s.mx) * -s.uz + (o.az + o.uz * t - s.mz) * s.ux;
      return right > 4 && right < 40;
    });
    if (found) paired.set(s.road, (paired.get(s.road) ?? 0) + s.len);
  }
  return new Set([...paired].filter(([road, len]) => len >= total.get(road) * 0.4).map(([road]) => road));
}

export function createRoadGraph() {
  const nodes = new Map(); // simpul → segmen[]
  const tiles = new Map(); // kunci tile → segmen[]
  let version = 0;

  const link = (k, s) => {
    const list = nodes.get(k);
    if (list) list.push(s);
    else nodes.set(k, [s]);
  };
  const unlink = (k, s) => {
    const list = nodes.get(k);
    if (!list) return;
    const i = list.indexOf(s);
    if (i >= 0) list.splice(i, 1);
    if (!list.length) nodes.delete(k);
  };

  /** Bobot belok dari (seg, dir) ke segmen s di simpul `node`: lurus diutamakan, putar balik ditolak. */
  const weigh = (seg, dir, s, node, ok) => {
    if (s === seg || !ok(s.info)) return 0;
    const d = s.na === node ? 1 : -1;
    if (s.oneway && d < 0) return 0;
    const dot = (s.ux * seg.ux + s.uz * seg.uz) * d * dir;
    if (dot < -0.7) return 0;
    const straight = (1 + dot) / 2;
    return (straight ** 4 + 0.03) * (0.3 + s.info.per100 / 5);
  };

  return {
    get version() { return version; },
    /** @param {Array<{cls:string, width:number, pts:Array<[number,number]>}>} roads dunia; `blocked(x,z)` = ruas dibuang */
    addTile(key, roads, blocked = () => false) {
      if (tiles.has(key)) return;
      const list = [];
      const oneway = dualRoads(roads);
      for (const road of roads) {
        const info = ROADS[road.cls];
        if (!info) continue; // trotoar, tangga, setapak
        for (let i = 0; i + 1 < road.pts.length; i += 1) {
          const [ax, az] = road.pts[i];
          const [bx, bz] = road.pts[i + 1];
          const len = Math.hypot(bx - ax, bz - az);
          if (len < 0.05 || blocked(ax, az) || blocked(bx, bz) || blocked((ax + bx) / 2, (az + bz) / 2)) continue;
          const seg = {
            ax, az, len, ux: (bx - ax) / len, uz: (bz - az) / len, width: road.width, info,
            na: nodeKey(ax, az), nb: nodeKey(bx, bz), alive: true, oneway: oneway.has(road),
          };
          list.push(seg);
          link(seg.na, seg);
          link(seg.nb, seg);
        }
      }
      tiles.set(key, list);
      version += 1;
    },
    removeTile(key) {
      const list = tiles.get(key);
      if (!list) return;
      for (const s of list) {
        s.alive = false;
        unlink(s.na, s);
        unlink(s.nb, s);
      }
      tiles.delete(key);
      version += 1;
    },
    clear() {
      for (const key of [...tiles.keys()]) this.removeTile(key);
    },
    has: (key) => tiles.has(key),
    keys: () => tiles.keys(),
    forEachSegment(fn) {
      for (const list of tiles.values()) for (const s of list) fn(s);
    },
    /**
     * Segmen lanjutan di ujung (seg, dir); ditulis ke `out` {seg, dir}. false = jalan buntu / tak ada yang boleh.
     * @param {(info:object) => boolean} ok @param {() => number} random
     */
    next(seg, dir, ok, random, out) {
      const node = dir > 0 ? seg.nb : seg.na;
      const list = nodes.get(node);
      if (!list) return false;
      let total = 0;
      for (let i = 0; i < list.length; i += 1) total += weigh(seg, dir, list[i], node, ok);
      if (total <= 0) return false;
      let r = random() * total;
      for (let i = 0; i < list.length; i += 1) {
        const w = weigh(seg, dir, list[i], node, ok);
        if (w <= 0) continue;
        out.seg = list[i];
        out.dir = list[i].na === node ? 1 : -1;
        r -= w;
        if (r <= 0) break;
      }
      return true;
    },
  };
}
