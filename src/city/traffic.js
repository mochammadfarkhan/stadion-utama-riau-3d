/**
 * Lalu lintas & kendaraan parkir di jalan sekitar pemain (mode TPP/FPP): menggabungkan data jalan per tile
 * (trafficLanes), simulasi (trafficSim), slot parkir (trafficParked), dan dua BatchedMesh (trafficRender).
 * Dipasang createCity; dimatikan di pratinjau kota (K); di interior sistem kota memang dijeda.
 */
import * as THREE from 'three';
import { tilesInRect, tileBounds } from '../geo/tiles.js';
import { TRAFFIC, KINDS, HALF } from './trafficConfig.js';
import { createRoadGraph } from './trafficLanes.js';
import { createTrafficSim } from './trafficSim.js';
import { parkedSlots } from './trafficParked.js';
import { loadTrafficModels, MOTOR_NEAR, PARKED_NEAR, PROXY } from './trafficModels.js';
import { createTrafficRender } from './trafficRender.js';
import { trafficDensity } from './farLife.js';

export const TRAFFIC_GROUP = 'lalulintas';
const MOVING_KEY = 'lalulintas';
const PARKED_KEY = 'lalulintasParkir';
const CAR_NEAR_SHAPE = Object.freeze(Object.fromEntries(Object.keys(HALF).map((id) => [id, `${id}:d`])));
const PARKED_NEAR_SHAPE = Object.freeze(Object.fromEntries(PARKED_NEAR.map((id) => [id, `${id}:p`])));
const MOTOR_CAPACITY = KINDS.motor.cap + TRAFFIC.maxParkedMotor;
const CAR_CAPACITY = KINDS.mobil.cap + KINDS.angkot.cap + KINDS.berat.cap + TRAFFIC.maxParkedCar;
const flat = () => 0;
const never = () => false;

/** Lingkaran sepanjang badan (untuk collider): [geser sepanjang sumbu, …] dan jari-jari. */
export function bodyCircles(halfLen, halfWid) {
  const n = Math.max(2, Math.ceil(halfLen / halfWid) + 1);
  const span = Math.max(0, halfLen - halfWid);
  return Array.from({ length: n }, (_, i) => -span + (2 * span * i) / (n - 1));
}
const CIRCLES = Object.freeze(Object.fromEntries(Object.entries(HALF).map(([id, [l, w]]) => [id, bodyCircles(l, w)])));

/**
 * @param {{parent: THREE.Object3D, manifest: {tiles: Array<{key:string, ix:number, iz:number}>}, baseUrl?: string,
 *   loadTileData: (key:string) => Promise<object>, collider?: ReturnType<import('./TileCollider.js').createTileCollider>|null,
 *   time?: {hour:number, registerEmissive(root:object): () => boolean}|null, reserved?: (x:number, z:number) => boolean,
 *   warmup?: ((root:object) => Promise<unknown>)|null, loadModels?: typeof loadTrafficModels,
 *   random?: () => number, logger?: {error: (...a: unknown[]) => void}}} opts
 */
export function createTraffic({
  parent, manifest, baseUrl = '/', loadTileData, collider = null, time = null, reserved = never,
  warmup = null, loadModels = loadTrafficModels, random = Math.random, logger = console,
}) {
  const group = new THREE.Group();
  group.name = TRAFFIC_GROUP;
  parent.add(group);
  const infos = new Map(manifest.tiles.map((t) => [t.key, t]));
  const graph = createRoadGraph();
  const sim = createTrafficSim({ graph, random });
  const active = new Map(); // kunci tile → {slots}
  const handles = sim.vehicles.map(() => ({ handle: null, serial: 0 }));
  let parked = [];          // {slot, handle}
  let render = null;
  let loading = false;
  let ready = false;        // shader sudah hangat
  let enabled = true;
  let disposed = false;
  let dirty = true;         // pilihan kendaraan parkir perlu dihitung ulang
  let tileClock = 0;
  let unregister = null;
  let heightAt = flat;
  let exclude = never;
  let blockers = null;
  let playerBody = null;
  let canLoad = () => true; // main.js: baru unduh model sesudah permainan dimulai
  const bodyPoints = [];    // titik sepanjang badan kendaraan pemain (dipakai ulang)
  const spare = Array.from({ length: 9 }, () => ({ x: 0, z: 0 }));
  const obstacles = (player) => {
    const body = playerBody?.();
    const extra = blockers?.() ?? null;
    const length = body?.length ?? 2 * (HALF[body?.id]?.[0] ?? 0);
    if (!(length > 2.5)) return extra; // jalan kaki, sepeda, motor: cukup titik pusat
    bodyPoints.length = 0;
    const half = Math.min(6, length / 2);
    const n = Math.min(spare.length, Math.ceil((half * 2) / 1.5) + 1);
    for (let i = 0; i < n; i += 1) {
      const s = -half + (2 * half * i) / (n - 1);
      spare[i].x = player.x + Math.sin(body.yaw) * s;
      spare[i].z = player.z + Math.cos(body.yaw) * s;
      bodyPoints.push(spare[i]);
    }
    if (extra) for (const p of extra) bodyPoints.push(p);
    return bodyPoints;
  };
  const last = { x: Infinity, z: Infinity };
  const chosenAt = { x: Infinity, z: Infinity };
  const blocked = (x, z) => reserved(x, z) || exclude(x, z);

  const dyn = { n: 0, x: new Float32Array(256), z: new Float32Array(256), r: new Float32Array(256) };
  collider?.setDynamic?.(MOVING_KEY, dyn);
  const camDir = new THREE.Vector3();
  const view = { x: 0, z: 0, fx: 0, fz: 1 };
  const env = { focus: null, player: null, density: 0, camera: null, blockers: null };

  const refreshTiles = (focus) => {
    const r = TRAFFIC.tileRadius;
    for (const { key } of tilesInRect({ minX: focus.x - r, minZ: focus.z - r, maxX: focus.x + r, maxZ: focus.z + r })) {
      if (!infos.has(key) || active.has(key)) continue;
      const entry = { slots: [] };
      active.set(key, entry);
      loadTileData(key).then((tile) => {
        if (disposed || active.get(key) !== entry) return;
        graph.addTile(key, tile.roads, blocked);
        entry.slots = parkedSlots(tile, { blocked });
        dirty = true;
      }).catch((err) => logger.error(`Lalu lintas: data tile ${key} gagal dimuat:`, err));
    }
    for (const key of active.keys()) {
      const { ix, iz } = infos.get(key);
      const b = tileBounds(ix, iz);
      const d = Math.hypot(Math.max(b.minX - focus.x, 0, focus.x - b.maxX), Math.max(b.minZ - focus.z, 0, focus.z - b.maxZ));
      if (d <= TRAFFIC.tileDrop) continue;
      graph.removeTile(key);
      active.delete(key);
      dirty = true;
    }
  };

  const releaseParked = () => {
    for (const p of parked) render?.release(p.handle);
    parked = [];
    collider?.removeObstacles(PARKED_KEY);
  };
  const releaseMoving = () => {
    for (const h of handles) {
      if (h.handle) render.release(h.handle);
      h.handle = null;
    }
    dyn.n = 0;
  };

  /** Slot parkir terdekat (dipilih ulang saat fokus bergeser atau tile berubah). */
  const chooseParked = (focus, player) => {
    releaseParked();
    const near = [];
    for (const entry of active.values()) {
      for (const slot of entry.slots) {
        const d = (slot.x - focus.x) ** 2 + (slot.z - focus.z) ** 2;
        if (d > TRAFFIC.parkedRadius ** 2 || (slot.x - player.x) ** 2 + (slot.z - player.z) ** 2 < 6) continue;
        near.push({ slot, d });
      }
    }
    near.sort((a, b) => a.d - b.d);
    let motors = TRAFFIC.maxParkedMotor;
    let cars = TRAFFIC.maxParkedCar;
    const circles = [];
    for (const { slot } of near) {
      if (slot.motor ? motors <= 0 : cars <= 0) continue;
      const handle = render.acquire(slot.motor, slot.model, slot.tint);
      if (!handle) continue;
      if (slot.motor) motors -= 1; else cars -= 1;
      parked.push({ slot, handle });
      const r = HALF[slot.model][1];
      for (const s of CIRCLES[slot.model]) circles.push({ x: slot.x + Math.sin(slot.yaw) * s, z: slot.z + Math.cos(slot.yaw) * s, r });
    }
    collider?.addObstacles(PARKED_KEY, circles, { camera: false }); // rendah: tidak menghalangi kamera
    chosenAt.x = focus.x;
    chosenAt.z = focus.z;
    dirty = false;
  };

  const draw = (camera, player) => {
    const cx = camera?.position.x ?? player.x;
    const cz = camera?.position.z ?? player.z;
    let nearMotor = 0;
    let nearCar = 0;
    dyn.n = 0;
    for (const v of sim.vehicles) {
      const h = handles[v.id];
      if (h.handle && (!v.active || h.serial !== v.serial)) {
        render.release(h.handle);
        h.handle = null;
      }
      if (!v.active) continue;
      const motor = v.kind === 'motor';
      if (!h.handle) {
        h.handle = render.acquire(motor, v.model, v.tint);
        h.serial = v.serial;
        if (!h.handle) continue;
      }
      const d2 = (v.x - cx) ** 2 + (v.z - cz) ** 2;
      let shape;
      if (motor) {
        const near = d2 < TRAFFIC.nearMotor ** 2 && nearMotor < TRAFFIC.maxNearMotor && MOTOR_NEAR.includes(v.model);
        if (near) nearMotor += 1;
        shape = near ? v.model : PROXY.rider;
      } else {
        const near = d2 < TRAFFIC.nearCar ** 2 && nearCar < TRAFFIC.maxNearCar;
        if (near) nearCar += 1;
        shape = near ? CAR_NEAR_SHAPE[v.model] : v.model;
      }
      render.place(h.handle, shape, v.x, heightAt(v.x, v.z), v.z, v.yaw);
      if ((v.x - player.x) ** 2 + (v.z - player.z) ** 2 < TRAFFIC.dynamicRadius ** 2) {
        const circles = CIRCLES[v.model];
        const fx = Math.sin(v.yaw);
        const fz = Math.cos(v.yaw);
        for (let k = 0; k < circles.length && dyn.n < dyn.x.length; k += 1) {
          dyn.x[dyn.n] = v.x + fx * circles[k];
          dyn.z[dyn.n] = v.z + fz * circles[k];
          dyn.r[dyn.n] = v.halfWid;
          dyn.n += 1;
        }
      }
    }
    for (let i = 0; i < parked.length; i += 1) {
      const { slot, handle } = parked[i];
      const d2 = (slot.x - cx) ** 2 + (slot.z - cz) ** 2;
      let shape;
      if (slot.motor) {
        const near = d2 < TRAFFIC.nearMotor ** 2 && nearMotor < TRAFFIC.maxNearMotor;
        if (near) nearMotor += 1;
        shape = near ? PARKED_NEAR_SHAPE[slot.model] : PROXY.parked;
      } else {
        const near = d2 < TRAFFIC.nearCar ** 2 && nearCar < TRAFFIC.maxNearCar;
        if (near) nearCar += 1;
        shape = near ? CAR_NEAR_SHAPE[slot.model] : slot.model;
      }
      render.place(handle, shape, slot.x, heightAt(slot.x, slot.z), slot.z, slot.yaw);
    }
  };

  const load = () => {
    loading = true;
    loadModels({ baseUrl }).then(async (models) => {
      if (disposed) return;
      render = createTrafficRender({ models, parent: group, motorCapacity: MOTOR_CAPACITY, carCapacity: CAR_CAPACITY });
      unregister = time?.registerEmissive(group) ?? null;
      await warmup?.(group); // shader disiapkan dulu agar frame pertama tidak tersendat
      ready = true;
      dirty = true;
    }).catch((err) => logger.error('Kendaraan lalu lintas gagal dimuat:', err));
  };

  return {
    group,
    sim,
    /**
     * @param {number} dt @param {{x:number, z:number}} focus titik pandang
     * @param {{x:number, z:number}|null} player pemain (diberi jalan; tanpa pemain lalu lintas tidak berjalan)
     * @param {THREE.Camera|null} camera
     */
    update(dt, focus, player = null, camera = null) {
      if (disposed || !enabled || !focus || !player) return;
      if (!loading) {
        if (!canLoad()) return;
        load();
      }
      if ((focus.x - last.x) ** 2 + (focus.z - last.z) ** 2 > 80 * 80) { // teleport
        sim.clear();
        dirty = true;
        tileClock = 0;
      }
      last.x = focus.x;
      last.z = focus.z;
      tileClock -= dt;
      if (tileClock <= 0) {
        tileClock = 0.5;
        refreshTiles(focus);
      }
      if (!ready) return;
      env.focus = focus;
      env.player = player;
      env.density = trafficDensity(time?.hour ?? 12);
      env.blockers = obstacles(player);
      if (camera) {
        camera.getWorldDirection(camDir);
        const len = Math.hypot(camDir.x, camDir.z) || 1;
        view.x = camera.position.x;
        view.z = camera.position.z;
        view.fx = camDir.x / len;
        view.fz = camDir.z / len;
        env.camera = view;
      }
      sim.update(dt, env);
      if (dirty || (focus.x - chosenAt.x) ** 2 + (focus.z - chosenAt.z) ** 2 > 20 * 20) chooseParked(focus, player);
      draw(camera, player);
    },
    /** false = pratinjau kota: semua kendaraan dan rintangannya dilepas. */
    setEnabled(on) {
      if (disposed || enabled === Boolean(on)) return;
      enabled = Boolean(on);
      group.visible = enabled;
      if (enabled) return;
      sim.clear();
      if (render) releaseMoving();
      releaseParked();
      dirty = true;
    },
    /** Gerbang unduhan model (±1,2 MB): selama fn() false tidak ada yang diunduh, agar muat menu tidak bertambah berat. */
    setLoadGate(fn) { if (typeof fn === 'function') canLoad = fn; },
    /** Tinggi tanah (distrik berelevasi); default datar y = 0. */
    setHeightAt(fn) { heightAt = typeof fn === 'function' ? fn : flat; },
    /** Kawasan tambahan tanpa kendaraan; jalan & slot parkir dihitung ulang. */
    setExclude(fn) {
      exclude = typeof fn === 'function' ? fn : never;
      graph.clear();
      active.clear();
      tileClock = 0;
      dirty = true;
    },
    /** Pejalan lain yang harus diberi jalan: fungsi yang mengembalikan [{x, z}] (dipanggil tiap frame). */
    setBlockers(fn) { blockers = typeof fn === 'function' ? fn : null; },
    /** Badan kendaraan pemain: fungsi → {yaw, id (model armada)} atau {yaw, length}; tanpa ini pemain = satu titik. */
    setPlayerBody(fn) { playerBody = typeof fn === 'function' ? fn : null; },
    stats() {
      const moving = { motor: 0, mobil: 0, angkot: 0, berat: 0 };
      for (const v of sim.vehicles) if (v.active) moving[v.kind] += 1;
      return { ready, moving, parked: parked.length, parkedMotor: parked.filter((p) => p.slot.motor).length, tiles: active.size };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (render) releaseMoving();
      releaseParked();
      collider?.removeDynamic?.(MOVING_KEY);
      unregister?.();
      render?.dispose();
      group.removeFromParent();
    },
  };
}
