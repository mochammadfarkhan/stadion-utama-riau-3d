/**
 * Klien kota (Fase 2): manifest → ChunkStreamer (aksi) → TileLoader (I/O) → TileCollider, layer
 * minimap, dan tanah dasar kota yang mengikuti fokus. Satu sistem `city.stream` (fase world).
 * Kendaraan mangkal (parkedVehicles.js) dipasang di grup kota dan dilepas bersama kota.
 * Manifest gagal/tak valid → null + toast: pemanggil tetap mode hanya-region (spec §5).
 */
import * as THREE from 'three';
import { createChunkStreamer, STREAM } from './ChunkStreamer.js';
import { createTileLoader, createGltfLoader, fetchJson as defaultFetchJson } from './TileLoader.js';
import { createTileCollider } from './TileCollider.js';
import { createCityMaterials, CITY_LAYERS } from './cityMaterials.js';
import { createTileMinimapCache } from './tileMinimap.js';
import { validateManifest } from './tileData.js';
import { mountParkedVehicles } from './parkedVehicles.js';
import { applyGroundHole } from './groundHole.js';
import { FACADE_UNIFORMS, nightFactor, loadFacadeTextures } from './facade.js';
import { tileDetailSteps } from './tileDetail.js';
import { createFarCity } from './farCity.js';
import { createLandmarks, LANDMARKS } from './landmarks.js';
import { siteReserved } from './parts.js';
import { clearSiteBuildings, withoutSiteBuildings } from './siteClear.js';
import { createTransitLines } from './transitLines.js';
import { compactAfter, createTileMerge, createTreeLod, isTileRoot } from './tileMerge.js';
import { createTraffic } from './traffic.js';
import { createStreetscape } from './streetscape.js';
import { halteSlots } from './streetGeom.js';

/** Nama grup detail kecil di dalam tile (tileDetail.js) yang tak terlihat dari kamera pratinjau jauh. */
const TILE_FINE_DETAIL = new Set(['pohon', 'marka', 'tiangLampu', 'kepalaLampu']);
/** Jarak kamera → fokus (m): sembunyikan di atas hideAt, tampil lagi di bawah showAt (histeresis). */
export const TILE_DETAIL_FAR = Object.freeze({ hideAt: 6000, showAt: 5000 });

/** Murni: status sembunyi detail tile berikutnya. */
export function nextTileDetailHidden(hidden, distance, { hideAt, showAt } = TILE_DETAIL_FAR) {
  if (!Number.isFinite(distance)) return hidden;
  return hidden ? distance > showAt : distance > hideAt;
}
import { GROUND_UNIFORMS, loadGroundTextures } from './groundDetail.js';
import { SWAY_UNIFORMS } from './treeSway.js';

/** Tanah dasar kota: persegi besar di bawah landuse (y −0,05), dipindah per 50 m mengikuti fokus. */
export const CITY_GROUND = Object.freeze({ size: 2 * STREAM.unloadRadius + 400, y: -0.05, snap: 50 });
export const SETTLE_TIMEOUT_MS = 20000;
const PREVIEW_GROUND_SCALE = 12; // tanah dasar 3 km → 36 km: menutupi pusat kota (±8 km) + kampus saat pratinjau

function createCityGround(material) {
  const geo = new THREE.PlaneGeometry(CITY_GROUND.size, CITY_GROUND.size).rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'tanahKota';
  mesh.position.y = CITY_GROUND.y;
  mesh.renderOrder = CITY_LAYERS.ground.renderOrder;
  mesh.receiveShadow = true;
  return mesh;
}

/** Posisi tanah dasar (snap grid) untuk fokus; murni. */
export function groundAnchor(focus, snap = CITY_GROUND.snap) {
  return { x: Math.round(focus.x / snap) * snap, z: Math.round(focus.z / snap) * snap };
}

/**
 * @param {{app: {scene: THREE.Scene, addSystem(s:object):object, removeSystem(id:string):boolean},
 *   baseUrl?: string, weather?: object|null, time?: {registerEmissive(root: THREE.Object3D): () => boolean}|null, toast?: (text:string, ok:boolean) => void,
 *   fetchJson?: (url:string) => Promise<unknown>, loadGltf?: (url:string) => Promise<{scene: THREE.Object3D}>,
 *   reserved?: (x:number, z:number) => boolean (dunia; kawasan region hero tanpa pohon/marka kota),
 *   createCanvas?: (w:number, h:number) => object, logger?: {error: (...a: unknown[]) => void}, config?: typeof STREAM,
 *   setTimer?: (fn: () => void, ms: number) => unknown, clearTimer?: (handle: unknown) => void}} opts
 */
export async function createCity({
  app, baseUrl = '/', weather = null, time = null, toast = () => {}, fetchJson = defaultFetchJson, loadGltf = null,
  createCanvas = null, logger = console, config = STREAM, setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (handle) => clearTimeout(handle), reserved = () => false,
}) {
  let manifest;
  try {
    manifest = await fetchJson(`${baseUrl}tiles/manifest.json`);
    const check = validateManifest(manifest);
    if (!check.ok) throw new Error(check.error);
  } catch (err) {
    logger.error('Manifest tile kota gagal dimuat; mode hanya-region:', err);
    toast('Peta kota gagal dimuat — hanya kawasan stadion', false);
    return null;
  }
  const siteHit = siteReserved(LANDMARKS); // tapak landmark berpotongan: tanpa pohon acak tile
  const reservedAll = (x, z) => reserved(x, z) || siteHit(x, z);
  const group = new THREE.Group();
  group.name = 'kota';
  app.scene.add(group);
  const materials = createCityMaterials();
  loadFacadeTextures({ baseUrl, logger }).catch((err) => logger.error('Tekstur fasad gagal:', err)); // tanpa await: netral dulu, rincian menyusul
  loadGroundTextures({ baseUrl, logger }).catch((err) => logger.error('Tekstur tanah gagal:', err));
  const groundHole = applyGroundHole(materials.ground); // lubang untuk terrain distrik (M1)
  const ground = createCityGround(materials.ground);
  group.add(ground);
  const collider = createTileCollider();
  const minimap = createTileMinimapCache(createCanvas ? { createCanvas } : {});
  const streamer = createChunkStreamer({ tiles: manifest.tiles, config });
  let warned = false;
  const gltf = loadGltf ?? createGltfLoader();
  const loader = createTileLoader({
    manifest, baseUrl, parent: group, materials, collider, minimap, weather, fetchJson, logger,
    loadGltf: gltf,
    sliceMs: () => (app.holdRender ? 40 : previewOn ? 12 : 3), // layar muat: secepatnya; mode peta: 157 petak sedang ditunggu pemain
    decorate: (root, tile, lod) => {
      clearSiteBuildings(root, tile, siteHit); // gedung tile di tapak landmark ditenggelamkan (semua LOD)
      if (lod !== 0) return null;
      const clean = withoutSiteBuildings(tile, siteHit);
      const stops = halteSlots(clean); // pohon tidak ditaruh di halte
      const noTree = (x, z) => stops.some((h) => Math.hypot(h.x - x, h.z - z) < 4.5);
      return compactAfter(root, tileDetailSteps(root, clean, materials, { reserved: reservedAll, noTree })); // marka jalan + pohon instans, lalu dipadatkan
    },
    colliderTile: (tile) => withoutSiteBuildings(tile, siteHit),
    onFail: () => {
      if (warned) return;
      warned = true;
      toast('Sebagian peta gagal dimuat', false);
    },
  });
  // Angkot & bus kota mangkal (statis): lampu ke registry malam, collider lingkaran di TileCollider kota.
  const vehicles = mountParkedVehicles({
    parent: group, manifest, baseUrl, loadTileData: loader.loadTileData, loadGltf: gltf, collider, time, logger,
  });
  // Lalu lintas & parkir di sekitar pemain (traffic.js): kendaraan berjalan jadi rintangan bergerak di collider.
  const traffic = createTraffic({
    parent: group, manifest, baseUrl, loadTileData: loader.loadTileData, collider, time, reserved: reservedAll, logger,
    warmup: app.warmup ? (root) => app.warmup(root) : null,
  });
  // Trotoar, perabot, halte, dan kanopi toko di sekitar pemain (streetscape.js).
  const street = createStreetscape({
    parent: group, manifest, loadTileData: loader.loadTileData, reserved: reservedAll, logger,
    busy: () => Boolean(app.holdRender), warmup: app.warmup ? (root) => app.warmup(root) : null,
  });
  const waiters = new Set();
  let disposed = false;
  let previewOn = false;
  let far = null; // objek kota jauh setelah dimuat (update per frame)
  let farPromise = null; // lapisan kota jauh (farCity.js), dimuat malas saat pratinjau pertama
  let tileDetailHidden = false;
  let tileDetailCheck = 0;
  const treeLod = createTreeLod(); // pratinjau jarak menengah: tajuk pohon petak 8 segitiga
  /** Detail kecil tile (pohon, marka, tiang & kepala lampu) disembunyikan saat pratinjau di-zoom jauh: < 1 px, ±470 draw call. */
  const setTileDetail = (hidden) => {
    for (const tile of group.children) {
      for (const c of tile.children) if (TILE_FINE_DETAIL.has(c.name)) c.visible = !hidden;
    }
  };
  // landmark hero berLOD (landmarks.js): dimuat malas per landmark menurut jarak, tampil juga saat berjalan/bersepeda
  const landmarks = createLandmarks({ parent: group, baseUrl, loadGltf: gltf, logger, collider });
  let transit = null; // jaringan MRT & LRT Pekanbaru (transitLines.js), dibuat saat pratinjau pertama
  let tileMerge = null; // tile digabung per material saat pratinjau di-zoom jauh (tileMerge.js); dibuang saat pratinjau ditutup
  const tileRoots = () => group.children.filter(isTileRoot);
  /** Selesaikan penunggu sekali dan bersihkan timer habis-waktunya. */
  const settle = (w, value) => {
    if (!waiters.delete(w)) return;
    clearTimer(w.timer);
    w.resolve(value);
  };
  const system = {
    id: 'city.stream',
    phase: 'world',
    update(dt, ctx) {
      if (time && Number.isFinite(time.hour)) {
        FACADE_UNIFORMS.uNight.value = nightFactor(time.hour); // jendela menyala malam
        GROUND_UNIFORMS.uCloudT.value = ctx.time ?? 0; // bayangan awan bergerak
        SWAY_UNIFORMS.uSwayT.value = ctx.time ?? 0;
        GROUND_UNIFORMS.uCloudAmt.value = 1 - FACADE_UNIFORMS.uNight.value; // tak ada bayangan awan malam
      }
      const focus = ctx.focus ?? ctx.bikePos;
      if (!focus) return;
      const camDist = app.camera?.position.distanceTo(focus) ?? 1000;
      if (previewOn && far && time) far.update({ time: ctx.time ?? 0, focus, distance: camDist, hour: time.hour, camera: app.camera ?? null });
      const wantHidden = previewOn && nextTileDetailHidden(tileDetailHidden, camDist);
      tileDetailCheck = (tileDetailCheck + 1) % 30;
      if (wantHidden !== tileDetailHidden || (wantHidden && tileDetailCheck === 0)) { // ulang berkala: tile baru termuat
        tileDetailHidden = wantHidden;
        setTileDetail(wantHidden);
        if (previewOn) {
          tileMerge ??= createTileMerge({ parent: group, logger });
          tileMerge.update(wantHidden, tileRoots());
        }
      }
      treeLod.update(previewOn, camDist, tileRoots, tileDetailCheck === 0);
      landmarks.update({ focus, distance: camDist });
      if (previewOn && transit) transit.update(ctx.time ?? 0);
      traffic.update(dt, focus, ctx.bikePos ?? null, app.camera ?? null);
      street.update(focus);
      const a = groundAnchor(focus);
      ground.position.set(a.x, CITY_GROUND.y, a.z);
      for (const action of streamer.update(focus)) {
        loader.execute(action, streamer).catch((err) => logger.error(`Aksi tile ${action.key} gagal:`, err));
      }
      for (const w of waiters) {
        if (streamer.settled(w.x, w.z, w.r)) settle(w, true);
      }
    },
    dispose() {},
  };
  app.addSystem(system);
  return {
    manifest, group, collider, minimap, streamer, loader, vehicles, traffic, street,
    /** Selesai bila semua tile dalam radius r dari (x, z) tampil/gagal; false bila habis waktu. */
    whenSettled(x, z, r = config.lod0Radius, timeoutMs = SETTLE_TIMEOUT_MS) {
      if (disposed) return Promise.resolve(false);
      if (streamer.settled(x, z, r)) return Promise.resolve(true);
      return new Promise((resolve) => {
        const w = { x, z, r, resolve, timer: null };
        waiters.add(w);
        w.timer = setTimer(() => { if (waiters.delete(w)) resolve(false); }, timeoutMs);
      });
    },
    landmarksReady: (x, z) => (disposed ? Promise.resolve(0) : landmarks.readyNear(x, z)),
    stats: () => ({ ...streamer.stats(), ...loader.stats(), tileGabung: tileMerge?.ready ?? false, tileGabungMaksMs: tileMerge?.lastBuildMs ?? 0 }),
    /** Pratinjau kota: muat semua tile (LOD0) dan perluas tanah dasar agar menutupi seluruh peta; false = normal. */
    setPreview(value) {
      streamer.setPreview(value);
      ground.scale.setScalar(value ? PREVIEW_GROUND_SCALE : 1);
      previewOn = Boolean(value);
      landmarks.setPreview(previewOn);
      transit ??= createTransitLines({ parent: group });
      transit.setActive(previewOn);
      traffic.setEnabled(!previewOn);
      street.setEnabled(!previewOn);
      if (previewOn) {
        farPromise ??= createFarCity({ scene: group, baseUrl, logger }).catch((err) => { logger.error('Kota jauh gagal:', err); return null; });
        farPromise.then(async (f) => {
          if (!f || disposed) return;
          far = f;
          await f.setActive(previewOn);
          ground.visible = !previewOn; // peta tanah jauh menggantikan tanah dasar polos selama pratinjau
        });
      } else {
        ground.visible = true;
        farPromise?.then((f) => f?.setActive(false));
        tileMerge?.update(false, tileRoots());
        tileMerge?.dispose();
        tileMerge = null;
      }
    },
    /**
     * Lubang tanah dasar kota di sel yang ditutup terrain distrik (null = tanpa lubang).
     * @param {{texture: THREE.Texture, rect: {minX:number, minZ:number, maxX:number, maxZ:number}}|null} hole
     */
    setGroundHole: (hole) => groundHole.set(hole),
    dispose() {
      if (disposed) return;
      disposed = true;
      app.removeSystem(system.id);
      for (const w of [...waiters]) settle(w, false);
      farPromise?.then((f) => f?.dispose());
      landmarks.dispose();
      transit?.dispose();
      tileMerge?.dispose();
      traffic.dispose();
      street.dispose();
      vehicles.dispose(); // muatan kendaraan yang telat dibuang (tidak dipasang/didaftarkan)
      loader.dispose(); // muatan yang masih berjalan dibuang saat selesai (tidak dipasang/didaftarkan)
      group.removeFromParent();
      ground.geometry.dispose();
      materials.dispose();
    },
  };
}
