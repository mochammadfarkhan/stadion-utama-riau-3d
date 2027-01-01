/**
 * Rincian jalan di sekitar pemain (streetGeom.js): dibangun bertahap per frame untuk petak terdekat saja dan
 * dibuang saat menjauh, jadi mode peta (K) dan petak jauh tidak bertambah berat. Maks. 2 draw call per petak.
 */
import * as THREE from 'three';
import { tilesInRect, tileBounds } from '../geo/tiles.js';
import { applyOcclusionFade } from '../engine/occlusionFade.js';
import { streetSteps } from './streetGeom.js';

export const STREETSCAPE = Object.freeze({ radius: 230, drop: 380, sliceMs: 3, loadingSliceMs: 30, checkEvery: 20 });
const never = () => false;

function toGeometry({ position, normal, color, index }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3, true));
  g.setAttribute('color', new THREE.BufferAttribute(color, 3, true));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeBoundingSphere();
  return g;
}

/**
 * @param {{parent: THREE.Object3D, manifest: {tiles: Array<{key:string, ix:number, iz:number}>},
 *   loadTileData: (key:string) => Promise<object>, reserved?: (x:number, z:number) => boolean,
 *   busy?: () => boolean, warmup?: ((root:object) => Promise<unknown>)|null, logger?: {error: Function}}} opts
 *   `busy`: layar muat sedang menutupi (boleh membangun lebih cepat).
 */
export function createStreetscape({ parent, manifest, loadTileData, reserved = never, busy = never, warmup = null, logger = console }) {
  const group = new THREE.Group();
  group.name = 'hiasanJalan';
  parent.add(group);
  const infos = new Map(manifest.tiles.map((t) => [t.key, t]));
  const flat = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  flat.name = 'kota:jalan_datar';
  const upright = applyOcclusionFade(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  upright.name = 'kota:jalan_tegak';
  const tiles = new Map(); // kunci → {state: 'wait'|'loading'|'ready'|'done', steps, meshes, stats}
  let exclude = never;
  let enabled = true;
  let disposed = false;
  let warmed = false;
  let clock = 0;

  const distanceTo = (key, focus) => {
    const { ix, iz } = infos.get(key);
    const b = tileBounds(ix, iz);
    return Math.hypot(Math.max(b.minX - focus.x, 0, focus.x - b.maxX), Math.max(b.minZ - focus.z, 0, focus.z - b.maxZ));
  };
  const remove = (key) => {
    for (const mesh of tiles.get(key)?.meshes ?? []) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    tiles.delete(key);
  };
  const refresh = (focus) => {
    const r = STREETSCAPE.radius;
    for (const { key } of tilesInRect({ minX: focus.x - r, minZ: focus.z - r, maxX: focus.x + r, maxZ: focus.z + r })) {
      if (infos.has(key) && !tiles.has(key)) tiles.set(key, { state: 'wait', steps: null, meshes: [], stats: null });
    }
    for (const key of tiles.keys()) if (distanceTo(key, focus) > STREETSCAPE.drop) remove(key);
  };
  const load = (key, entry) => {
    entry.state = 'loading';
    loadTileData(key).then((tile) => {
      if (disposed || tiles.get(key) !== entry) return;
      entry.steps = streetSteps(tile, { reserved: (x, z) => reserved(x, z) || exclude(x, z) });
      entry.center = tile.center;
      entry.state = 'ready';
    }).catch((err) => logger.error(`Rincian jalan: data tile ${key} gagal dimuat:`, err));
  };
  const finish = (key, entry, data) => {
    for (const [name, material, part] of [['jalanDatar', flat, data.datar], ['jalanTegak', upright, data.tegak]]) {
      if (!part.index.length) continue;
      const mesh = new THREE.Mesh(toGeometry(part), material);
      mesh.name = `${name}:${key}`;
      mesh.position.set(entry.center.x, 0, entry.center.z);
      mesh.receiveShadow = true;
      mesh.castShadow = name === 'jalanTegak';
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
      entry.meshes.push(mesh);
    }
    entry.state = 'done';
    entry.stats = data.stats;
    entry.steps = null;
    if (!warmed && entry.meshes.length) {
      warmed = true;
      warmup?.(group)?.catch?.((err) => logger.error('Rincian jalan: pemanasan shader gagal:', err));
    }
  };

  return {
    group,
    update(focus) {
      if (disposed || !enabled || !focus) return;
      clock -= 1;
      if (clock <= 0) {
        clock = STREETSCAPE.checkEvery;
        refresh(focus);
      }
      let next = null; // petak terdekat yang belum jadi (satu dikerjakan pada satu waktu)
      for (const [key, entry] of tiles) {
        if (entry.state === 'done') continue;
        const d = distanceTo(key, focus);
        if (!next || d < next.d) next = { key, entry, d };
      }
      if (!next) return;
      if (next.entry.state === 'wait') load(next.key, next.entry);
      if (next.entry.state !== 'ready') return;
      const end = performance.now() + (busy() ? STREETSCAPE.loadingSliceMs : STREETSCAPE.sliceMs);
      try {
        do {
          const step = next.entry.steps.next();
          if (step.done) {
            finish(next.key, next.entry, step.value);
            return;
          }
        } while (performance.now() < end);
      } catch (err) {
        logger.error(`Rincian jalan petak ${next.key} gagal (dilewati):`, err);
        next.entry.state = 'done';
      }
    },
    /** false = pratinjau kota: disembunyikan (tidak dibangun). */
    setEnabled(on) {
      enabled = Boolean(on);
      group.visible = enabled;
    },
    /** Kawasan tanpa rincian jalan (distrik dengan tanah sendiri); petak dibangun ulang. */
    setExclude(fn) {
      exclude = typeof fn === 'function' ? fn : never;
      for (const key of [...tiles.keys()]) remove(key);
      clock = 0;
    },
    stats() {
      const done = [...tiles.values()].filter((t) => t.state === 'done');
      const sum = (k) => done.reduce((n, t) => n + (t.stats?.[k] ?? 0), 0);
      const triangles = done.reduce((n, t) => n + t.meshes.reduce((m, mesh) => m + mesh.geometry.index.count / 3, 0), 0);
      return { tiles: tiles.size, done: done.length, triangles, zebra: sum('zebra'), halte: sum('halte'), perabot: sum('perabot'), fasad: sum('fasad') };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const key of [...tiles.keys()]) remove(key);
      flat.dispose();
      upright.dispose();
      group.removeFromParent();
    },
  };
}
