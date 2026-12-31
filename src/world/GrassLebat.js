import * as THREE from 'three';
import { GRASS } from '../config/constants.js';
import { onStyleState } from '../engine/styleState.js';
import { createRandom } from './siteutil/rng.js';
import { createMaskGrid, resetGrid, bakeMask, packMask } from './GrassLebat.mask.js';
import { createBladeMaterial } from './GrassLebat.shader.js';

/**
 * Padang rumput lebat mode realistis: 2 draw call (ring dekat rapat + ring menengah) di sekitar kamera.
 * Semua sumber daya dibuat malas saat `realistis` pertama menyala; masker di-bake bertahap dari geometri
 * statis akar yang diberikan (lihat GrassLebat.mask.js) saat pemain pindah jauh atau isinya berubah.
 */
const L = GRASS.lebat;

/** Geometri petak: satu rumpun `blades` bilah × `segments`, di-instance pada kisi berjitter. */
function createPatchGeometry({ patch, spacing, blades, segments }, seed) {
  const pos = [];
  const idx = [];
  for (let b = 0; b < blades; b += 1) {
    const base = pos.length / 3;
    for (let s = 0; s < segments; s += 1) pos.push(-0.5, s / segments, b, 0.5, s / segments, b);
    pos.push(0, 1, b);
    for (let s = 0; s < segments - 1; s += 1) {
      const a = base + s * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const a = base + (segments - 1) * 2;
    idx.push(a, a + 1, a + 2);
  }
  const side = Math.round(patch / spacing);
  const step = patch / side;
  const cell = new Float32Array(side * side * 2);
  const rand = new Float32Array(side * side * 4);
  const rng = createRandom(seed);
  for (let i = 0; i < side * side; i += 1) {
    cell[i * 2] = ((i % side) + rng.next()) * step;
    cell[i * 2 + 1] = (Math.floor(i / side) + rng.next()) * step;
    for (let k = 0; k < 4; k += 1) rand[i * 4 + k] = rng.next();
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 2));
  geo.setAttribute('aRand', new THREE.InstancedBufferAttribute(rand, 4));
  geo.setIndex(idx);
  geo.instanceCount = side * side;
  return geo;
}

const _fwd = new THREE.Vector3();

function createRing(cfg, shared, seed, name) {
  const geo = createPatchGeometry(cfg, seed);
  const material = createBladeMaterial(shared, cfg, name);
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.matrixWorldAutoUpdate = false; // objek = dunia, walau induk ber-placement
  const total = geo.instanceCount;
  mesh.onBeforeRender = (renderer, scene, camera, geometry, used) => {
    // pass lain (normal/kedalaman dengan overrideMaterial) tidak boleh menggambar geometri yang belum digeser
    geometry.instanceCount = used === material ? total : 0;
    camera.getWorldDirection(_fwd);
    const len = Math.hypot(_fwd.x, _fwd.z) || 1;
    const e = camera.matrixWorld.elements;
    material.userData.centre.set(e[12] + (_fwd.x / len) * cfg.ahead, e[14] + (_fwd.z / len) * cfg.ahead);
  };
  return mesh;
}

/** Jenis mesh bagi masker; null = tidak dipakai. */
function classify(mesh) {
  const m = mesh.material;
  if (Array.isArray(m) || !m || m.transparent || m.alphaTest > 0 || m.visible === false) return null;
  if (!mesh.geometry?.attributes?.position) return null;
  const label = `${mesh.name} ${m.name}`;
  if (/^kota:(?!road|water)/.test(m.name)) return null; // tile kota: hanya jalan & air yang menutup
  if (mesh.geometry.attributes.splat) return { kind: 'splat', factor: 1 };
  if (/(^|[ :+])(unri:)?(air|parit)\b|water/i.test(label)) return { kind: 'air', factor: 0 };
  if (/stadionMini/i.test(label)) return { kind: 'rumput', factor: 0.45 };
  if (/rumput\+/.test(mesh.name)) return { kind: 'rumput', factor: 0.55 };
  if (/(^|[ :])(rumput|grass)\b/i.test(label) && !/bilah|lebat|stripe/i.test(label)) return { kind: 'rumput', factor: 1 };
  return { kind: 'tutup', factor: 0 };
}

const _box = new THREE.Box3();

/** Kumpulkan mesh statis terlihat di bawah `roots` yang beririsan jendela; kembalikan tanda perubahan isi. */
function collectMeshes(roots, skip, grid, out) {
  out.length = 0;
  let signature = 0;
  const visit = (o) => {
    if (o === skip || !o.visible || o.userData.skipGrass) return;
    if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && (o.layers.mask & 1)) {
      const c = classify(o);
      if (c) {
        const g = o.geometry;
        if (!g.boundingBox) g.computeBoundingBox();
        _box.copy(g.boundingBox).applyMatrix4(o.matrixWorld);
        if (_box.max.x >= grid.x0 && _box.min.x <= grid.x0 + grid.size && _box.max.z >= grid.z0 && _box.min.z <= grid.z0 + grid.size) {
          out.push({ mesh: o, kind: c.kind, factor: c.factor });
          signature += g.attributes.position.count + (c.kind === 'splat' ? 7 : 1);
        }
      }
    }
    for (let i = 0; i < o.children.length; i += 1) visit(o.children[i]);
  };
  for (const r of roots) visit(r);
  return signature;
}

/**
 * @param {{roots: () => import('three').Object3D[], domain: (x:number, z:number) => boolean, ground: number,
 *   allow?: (x:number, z:number) => boolean, rings?: () => Array<Array<[number,number]>>}} opts
 *   roots: akar geometri statis; domain: fokus di dalam wilayah ini; ground: warna albedo tanah (hex sRGB);
 *   allow: saringan mesh rumput (dunia); rings: footprint yang selalu tertutup (dunia).
 */
export function createGrassLebat({ roots, domain, ground, allow = null, rings = () => [], name = 'rumputLebat' }) {
  const group = new THREE.Group();
  group.name = name;
  group.userData.skipGrass = true;
  group.visible = false;
  let on = false;
  let res = null;
  const off = onStyleState((s) => {
    on = Boolean(s.realistisBerat);
    if (!on) group.visible = false;
    else if (res) group.visible = res.used > 0 && res.inDomain;
  });

  function create() {
    const half = new Uint16Array(L.maskSize * L.maskSize * 2);
    const texture = new THREE.DataTexture(half, L.maskSize, L.maskSize, THREE.RGFormat, THREE.HalfFloatType);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    const shared = {
      uMask: { value: texture },
      uMaskRect: { value: new THREE.Vector3(0, 0, 1 / L.windowSize) },
      uBaseY: { value: 0 },
      uPlayer: { value: new THREE.Vector3() },
      uGround: { value: new THREE.Color(ground) },
    };
    const meshes = [createRing(L.near, shared, 1201, `${name}:dekat`), createRing(L.mid, shared, 5407, `${name}:sedang`)];
    group.add(...meshes);
    return {
      shared, texture, half, meshes, grid: createMaskGrid(L.maskSize, L.windowSize), items: [], task: null,
      cx: Number.NaN, cz: Number.NaN, signature: -1, check: 0, used: 0, inDomain: false,
    };
  }

  function* bake(x, z) {
    const { grid, items, shared, texture, half } = res;
    resetGrid(grid, x, z);
    res.signature = collectMeshes(roots(), group, grid, items);
    yield* bakeMask(grid, items, { allow, rings: rings() });
    const baseY = shared.uPlayer.value.y;
    const used = yield* packMask(grid, half, baseY, THREE.DataUtils.toHalfFloat);
    res.used = used;
    shared.uMaskRect.value.set(grid.x0, grid.z0, 1 / grid.size);
    shared.uBaseY.value = baseY;
    texture.needsUpdate = true;
    items.length = 0;
  }

  /** Panggil tiap frame dengan titik fokus (dunia). */
  function update(dt, focus) {
    if (!on || !focus) return;
    if (!domain(focus.x, focus.z)) {
      if (res) {
        res.inDomain = false;
        res.task = null;
        res.cx = Number.NaN;
      }
      group.visible = false;
      return;
    }
    res ??= create();
    res.inDomain = true;
    res.shared.uPlayer.value.copy(focus);
    // teleport saat bake berjalan: jendela lama tak berguna, mulai ulang
    if (res.task && Math.hypot(focus.x - res.cx, focus.z - res.cz) > L.windowSize / 4) res.task = null;
    if (!res.task) {
      res.check -= dt;
      let stale = !(Math.hypot(focus.x - res.cx, focus.z - res.cz) <= L.rebakeDistance);
      if (!stale && res.check <= 0) {
        res.check = L.checkInterval;
        stale = collectMeshes(roots(), group, res.grid, res.items) !== res.signature;
      }
      if (stale) {
        const first = !(Math.hypot(focus.x - res.cx, focus.z - res.cz) < L.windowSize / 4); // awal/teleport: isi cepat
        res.cx = focus.x;
        res.cz = focus.z;
        res.budget = first ? L.firstBudgetMs : L.budgetMs;
        res.task = bake(focus.x, focus.z);
      }
    }
    if (res.task) {
      const end = performance.now() + res.budget;
      let done = false;
      while (!done && performance.now() < end) done = res.task.next().done;
      if (done) res.task = null;
    }
    group.visible = res.used > 0;
  }

  function dispose() {
    off();
    if (res) {
      for (const m of res.meshes) {
        m.geometry.dispose();
        m.material.dispose();
      }
      res.texture.dispose();
      res = null;
    }
    group.clear();
    group.removeFromParent();
  }

  return { group, update, dispose };
}
