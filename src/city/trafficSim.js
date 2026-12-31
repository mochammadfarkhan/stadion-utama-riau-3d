/**
 * Simulasi lalu lintas (murni, tanpa three): kumpulan kendaraan tetap (tanpa alokasi per frame), muncul/hilang di
 * sekitar fokus, jalan di lajur KIRI, jaga jarak, mengerem untuk pemain/pejalan di depan, mengalah di persimpangan.
 * Posisi logis (lx, lz) dipakai untuk jarak; posisi gambar (x, z, yaw) = logis + sisa belokan yang meluruh.
 */
import { ROADS, TRAFFIC, MIX, KINDS, HALF, allows, laneOffset } from './trafficConfig.js';

export const FOLLOW = Object.freeze({
  decel: 4,        // perlambatan nyaman untuk kecepatan aman (m/s²)
  hard: 12,        // rem mendadak
  minGap: 1.2,     // jarak bumper saat berhenti
  look: 30,        // jarak pandang ke depan
  stuck: 6, ghost: 2.5, // macet silang > stuck dtk → menyelinap ghost dtk
});

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Posisi logis & arah dari (seg, dir, s, offset): kiri arah gerak = (hz, −hx). */
export function locate(v) {
  const { seg, dir } = v;
  const t = dir > 0 ? v.s : seg.len - v.s;
  const hx = seg.ux * dir;
  const hz = seg.uz * dir;
  v.lx = seg.ax + seg.ux * t + hz * v.offset;
  v.lz = seg.az + seg.uz * t - hx * v.offset;
  v.hx = hx;
  v.hz = hz;
  return v;
}

/** Jarak bebas (bumper) kendaraan `v` ke titik (px, pz) yang berada di koridornya; Infinity bila tidak. */
function gapToPoint(v, px, pz) {
  const dx = px - v.lx;
  const dz = pz - v.lz;
  const along = dx * v.hx + dz * v.hz;
  if (along <= 0 || along > FOLLOW.look || Math.abs(dx * v.hz - dz * v.hx) > v.halfWid + 0.7) return Infinity;
  return along - v.halfLen - 0.5;
}

/** Jarak bebas ke kendaraan `o` (searah: ikuti; menyilang: yang bernomor kecil didahulukan). */
export function gapToVehicle(v, o) {
  const dx = o.lx - v.lx;
  const dz = o.lz - v.lz;
  const along = dx * v.hx + dz * v.hz;
  if (along <= 0 || along > FOLLOW.look) return Infinity;
  const lat = Math.abs(dx * v.hz - dz * v.hx);
  const dot = v.hx * o.hx + v.hz * o.hz;
  const free = along - v.halfLen - o.halfLen;
  if (dot > 0.5) return lat < (v.halfWid + o.halfWid) * 0.9 ? free : Infinity;
  if (dot > -0.5 && o.id < v.id && lat < 2.4 && free < 5) return free;
  return Infinity; // lawan arah punya lajur sendiri
}

/** Kecepatan baru & jarak tempuh frame ini; tak pernah melewati penghalang. */
export function stepSpeed(v, gap, dt) {
  const safe = gap === Infinity ? v.cruise : Math.min(v.cruise, Math.sqrt(2 * FOLLOW.decel * Math.max(0, gap - FOLLOW.minGap)));
  v.v = safe < v.v ? Math.max(safe, v.v - FOLLOW.hard * dt) : Math.min(safe, v.v + v.accel * dt);
  const ds = Math.min(v.v * dt, Math.max(0, gap - 0.3));
  if (ds < v.v * dt && dt > 0) v.v = ds / dt;
  return ds;
}

/**
 * @param {{graph: ReturnType<import('./trafficLanes.js').createRoadGraph>, random?: () => number, capacity?: number}} opts
 */
export function createTrafficSim({ graph, random = Math.random, capacity = TRAFFIC.maxMoving }) {
  const vehicles = Array.from({ length: capacity }, (_, id) => ({
    id, active: false, serial: 0, kind: 'motor', model: 'matik', tint: 0, variant: 0, halfLen: 1, halfWid: 0.4,
    cruise: 0, accel: 2, pace: 1, v: 0, seg: null, dir: 1, s: 0, offset: 0, lx: 0, lz: 0, hx: 0, hz: 1,
    ex: 0, ez: 0, eyaw: 0, x: 0, z: 0, yaw: 0, stuck: 0, ghost: 0,
  }));
  const perKind = { motor: 0, mobil: 0, angkot: 0, berat: 0 };
  const nextOut = { seg: null, dir: 1 };
  let pool = [];              // segmen dekat fokus (dibangun ulang hanya saat bergeser/graf berubah)
  let cumulative = new Float64Array(0);
  let weight = 0;             // jumlah kendaraan diharapkan pada kepadatan 1
  let poolVersion = -1;
  let poolX = Infinity;
  let poolZ = Infinity;
  let count = 0;
  let fill = TRAFFIC.fillSeconds;

  const okAll = () => true;
  const okHeavy = (info) => allows('berat', info);
  const okAngkot = (info) => allows('angkot', info);

  const rebuildPool = (x, z) => {
    pool = [];
    const reach = TRAFFIC.spawnRadius;
    graph.forEachSegment((s) => {
      const mx = s.ax + (s.ux * s.len) / 2 - x;
      const mz = s.az + (s.uz * s.len) / 2 - z;
      if (mx * mx + mz * mz <= reach * reach) pool.push(s);
    });
    cumulative = new Float64Array(pool.length);
    weight = 0;
    for (let i = 0; i < pool.length; i += 1) {
      weight += (pool[i].len * pool[i].info.per100) / 100;
      cumulative[i] = weight;
    }
    poolVersion = graph.version;
    poolX = x;
    poolZ = z;
  };

  const remove = (v) => {
    if (!v.active) return;
    v.active = false;
    perKind[v.kind] -= 1;
    count -= 1;
  };

  const pickSegment = () => {
    const r = random() * weight;
    let lo = 0;
    let hi = cumulative.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumulative[mid] < r) lo = mid + 1; else hi = mid;
    }
    return pool[lo];
  };

  const pickKind = (grade) => {
    let r = random();
    const mix = MIX[grade];
    for (const k in mix) {
      r -= mix[k];
      if (r <= 0) return k;
    }
    return 'motor';
  };

  const trySpawn = (env) => {
    let v = null;
    for (let i = 0; i < vehicles.length; i += 1) if (!vehicles[i].active) { v = vehicles[i]; break; }
    if (!v) return;
    const seg = pickSegment();
    const kind = pickKind(seg.info.grade);
    if (perKind[kind] >= KINDS[kind].cap || !allows(kind, seg.info)) return;
    const K = KINDS[kind];
    v.kind = kind;
    v.model = K.models[Math.floor(random() * K.models.length)];
    v.variant = random();
    v.tint = random();
    [v.halfLen, v.halfWid] = HALF[v.model];
    v.seg = seg;
    v.dir = seg.oneway || random() < 0.5 ? 1 : -1;
    v.s = random() * seg.len;
    v.offset = laneOffset(seg.width, kind, v.variant, seg.oneway);
    locate(v);
    const fx = v.lx - env.focus.x;
    const fz = v.lz - env.focus.z;
    if (fx * fx + fz * fz > TRAFFIC.spawnRadius ** 2) return;
    if (env.player && (v.lx - env.player.x) ** 2 + (v.lz - env.player.z) ** 2 < TRAFFIC.playerClear ** 2) return;
    if (fill <= 0 && env.camera) { // sesudah dunia terisi: jangan muncul tiba-tiba di depan mata
      const dx = v.lx - env.camera.x;
      const dz = v.lz - env.camera.z;
      const d = Math.hypot(dx, dz);
      const ahead = dx * env.camera.fx + dz * env.camera.fz > d * 0.4;
      if (d < (ahead ? TRAFFIC.farSpawn : TRAFFIC.behindSpawn)) return;
    }
    for (let i = 0; i < vehicles.length; i += 1) {
      const o = vehicles[i];
      if (o.active && (o.lx - v.lx) ** 2 + (o.lz - v.lz) ** 2 < (v.halfLen + o.halfLen + 4) ** 2) return;
    }
    v.pace = 0.85 + random() * 0.3;
    v.cruise = seg.info.speed * K.speed * v.pace;
    v.accel = K.accel;
    v.v = v.cruise * 0.8;
    v.ex = 0;
    v.ez = 0;
    v.eyaw = 0;
    v.stuck = 0;
    v.ghost = 0;
    v.x = v.lx;
    v.z = v.lz;
    v.yaw = Math.atan2(v.hx, v.hz);
    v.active = true;
    v.serial += 1;
    perKind[kind] += 1;
    count += 1;
  };

  /** Ke segmen berikut; buntu → putar balik bila dekat pemain, selain itu dihilangkan. */
  const turn = (v, env) => {
    const carry = v.s - v.seg.len;
    if (graph.next(v.seg, v.dir, v.kind === 'berat' ? okHeavy : v.kind === 'angkot' ? okAngkot : okAll, random, nextOut)) {
      v.seg = nextOut.seg;
      v.dir = nextOut.dir;
    } else if (!v.seg.oneway && env.player && (v.lx - env.player.x) ** 2 + (v.lz - env.player.z) ** 2 < 90 * 90) {
      v.dir = -v.dir;
    } else {
      remove(v);
      return;
    }
    v.s = Math.min(carry, v.seg.len);
    v.offset = laneOffset(v.seg.width, v.kind, v.variant, v.seg.oneway);
    v.cruise = (v.seg.info.speed ?? ROADS.residential.speed) * KINDS[v.kind].speed * v.pace;
  };

  const move = (v, dt, env) => {
    let gap = Infinity;
    let byVehicle = false;
    if (env.player) gap = gapToPoint(v, env.player.x, env.player.z);
    const walkers = env.blockers;
    if (walkers) for (let i = 0; i < walkers.length; i += 1) gap = Math.min(gap, gapToPoint(v, walkers[i].x, walkers[i].z));
    if (v.ghost > 0) v.ghost -= dt;
    else {
      for (let i = 0; i < vehicles.length; i += 1) {
        const o = vehicles[i];
        if (!o.active || o === v) continue;
        const g = gapToVehicle(v, o);
        if (g < gap) {
          gap = g;
          byVehicle = true;
        }
      }
    }
    const ds = stepSpeed(v, gap, dt);
    v.stuck = byVehicle && v.v < 0.3 ? v.stuck + dt : 0;
    if (v.stuck > FOLLOW.stuck) {
      v.ghost = FOLLOW.ghost;
      v.stuck = 0;
    }
    const px = v.lx + v.hx * ds; // posisi bila terus lurus; selisih setelah belok jadi sisa yang meluruh
    const pz = v.lz + v.hz * ds;
    const before = Math.atan2(v.hx, v.hz);
    v.s += ds;
    let hops = 4;
    let turned = false;
    while (v.active && v.s > v.seg.len && hops > 0) {
      turn(v, env);
      turned = true;
      hops -= 1;
    }
    if (!v.active) return;
    locate(v);
    const yaw = Math.atan2(v.hx, v.hz);
    if (turned) {
      v.ex += px - v.lx;
      v.ez += pz - v.lz;
      v.eyaw = wrap(v.eyaw + before - yaw);
    }
    const keep = Math.exp(-dt * (2 + v.v * 0.5));
    v.ex *= keep;
    v.ez *= keep;
    v.eyaw *= Math.exp(-dt * 6);
    v.x = v.lx + v.ex;
    v.z = v.lz + v.ez;
    v.yaw = yaw + v.eyaw;
  };

  return {
    vehicles,
    get count() { return count; },
    /** Kosongkan (teleport, pratinjau): isi ulang termasuk di dekat pemain. */
    clear() {
      for (let i = 0; i < vehicles.length; i += 1) remove(vehicles[i]);
      fill = TRAFFIC.fillSeconds;
      poolVersion = -1;
    },
    /**
     * @param {number} dt
     * @param {{focus:{x:number,z:number}, density:number, player?:{x:number,z:number}|null,
     *   camera?:{x:number,z:number,fx:number,fz:number}|null, blockers?:Array<{x:number,z:number}>|null}} env
     */
    update(dt, env) {
      const { focus } = env;
      if (poolVersion !== graph.version || (focus.x - poolX) ** 2 + (focus.z - poolZ) ** 2 > 25 * 25) rebuildPool(focus.x, focus.z);
      for (let i = 0; i < vehicles.length; i += 1) {
        const v = vehicles[i];
        if (!v.active) continue;
        if (!v.seg.alive || (v.lx - focus.x) ** 2 + (v.lz - focus.z) ** 2 > TRAFFIC.despawnRadius ** 2) remove(v);
      }
      const target = Math.min(capacity, Math.round(weight * env.density));
      if (pool.length) {
        let tries = fill > 0 ? 40 : 3;
        while (count < target && tries > 0) {
          trySpawn(env);
          tries -= 1;
        }
        fill -= dt;
      }
      if (count > target + 6) { // jam sepi: kurangi yang jauh satu per satu
        for (let i = 0; i < vehicles.length; i += 1) {
          const v = vehicles[i];
          if (v.active && (v.lx - focus.x) ** 2 + (v.lz - focus.z) ** 2 > TRAFFIC.farSpawn ** 2) {
            remove(v);
            break;
          }
        }
      }
      for (let i = 0; i < vehicles.length; i += 1) if (vehicles[i].active) move(vehicles[i], dt, env);
    },
  };
}
