import { detailBangunan } from '../textures/permukaanDetail.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { currentScope } from '../../engine/ResourceScope.js';
import { disposeTree } from '../../engine/disposeTree.js';
import { mergeVertexColors } from '../../engine/mergeVertexColors.js';

/**
 * Pemuat model GLB hasil Blender. Satu loader; cache per URL di ResourceScope aktif: model yang sama
 * dimuat sekali lalu di-clone (geometri & material dibagikan antar salinan).
 * Path relatif terhadap folder public/, sehingga tetap benar di GitHub Pages.
 * GLB dikompres meshopt oleh tools/modelbake/kompres.mjs (`npm run bake:model`); GLB polos tetap terbaca.
 */
const loader = createGlbLoader();

/** GLTFLoader yang membaca GLB terkompresi meshopt (dipakai juga halaman dev). */
export function createGlbLoader() {
  const l = new GLTFLoader();
  l.setMeshoptDecoder?.(MeshoptDecoder);
  return l;
}

/** URL absolut terhadap base Vite ("/" saat dev, "/<repo>/" di Pages). */
export function modelUrl(path) {
  const base = import.meta.env?.BASE_URL ?? '/';
  return `${base}${path.replace(/^\//, '')}`;
}

/** Muat GLB sekali per scope; kembalikan Promise<THREE.Group> sumber (jangan dimodifikasi). */
export function loadModel(path) {
  const url = modelUrl(path);
  const scope = currentScope();
  const key = `models:${url}`;
  return scope.get(key, () => {
    const pending = loader.loadAsync(url).then((gltf) => { gltf.scene.animations = gltf.animations ?? []; return prepare(gltf.scene); });
    // Gagal: lupakan entri agar bisa dicoba lagi. Galatnya tetap sampai ke pemanggil lewat `pending`.
    pending.catch(() => scope.forget(key));
    return pending;
  }, { dispose: disposeModel });
}

/**
 * Lepas sumber model setelah muatannya selesai. Muatan gagal diabaikan di sini (galatnya sudah
 * diteruskan ke pemanggil loadModel); galat saat melepas dicatat, bukan ditelan.
 */
function disposeModel(pending) {
  pending
    .then((root) => disposeTree(root), () => {})
    .catch((err) => console.error('Model GLB gagal dilepas:', err));
}

/** Salinan siap pakai dari model (geometri/material dibagikan). */
export async function instantiateModel(path, { x = 0, y = 0, z = 0, rotY = 0, scale = 1 } = {}) {
  const source = await loadModel(path);
  const obj = source.clone(true);
  obj.position.set(x, y, z);
  obj.rotation.y = rotY;
  obj.scale.setScalar(scale);
  return obj;
}

/**
 * Normal hasil meshopt = int8 ter-interleave; kembalikan ke Float32 biasa agar geometri GLB tetap bisa digabung
 * (mergeGeometries menuntut tipe larik sama) dengan geometri prosedural.
 */
export function floatNormals(geometry) {
  const n = geometry.getAttribute('normal');
  if (!n || (n.array instanceof Float32Array && !n.isInterleavedBufferAttribute)) return;
  const out = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i += 1) {
    const x = n.getX(i);
    const y = n.getY(i);
    const z = n.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    out[i * 3] = x / len;
    out[i * 3 + 1] = y / len;
    out[i * 3 + 2] = z / len;
  }
  geometry.setAttribute('normal', new THREE.BufferAttribute(out, 3));
}

/** Normal Float32 + bayangan untuk semua mesh model. */
export function prepare(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    floatNormals(o.geometry);
    o.castShadow = true;
    o.receiveShadow = true;
  });
  return root;
}

/**
 * Tempatkan daftar model ke group secara asinkron. Kegagalan satu model tidak
 * menghentikan yang lain; dikembalikan ringkasan agar pemanggil bisa melapor.
 * Item dengan `replaces` menyembunyikan objek prosedural bernama itu di `world`
 * HANYA bila model berhasil dimuat (versi prosedural tetap jadi cadangan).
 * `mergeColors`: bagian yang hanya beda warna digabung jadi satu mesh (model statis tanpa tekstur).
 * `isCancelled()` true saat muatan selesai (pemilik sudah dibongkar) → tidak ada yang dipasang
 * maupun dilaporkan gagal; hasil `{cancelled: true}`.
 * @param {THREE.Object3D} group
 * @param {{path:string, x?:number, y?:number, z?:number, rotY?:number, scale?:number, replaces?:string, mergeColors?:boolean}[]} items
 * @param {{world?: THREE.Object3D, isCancelled?: () => boolean}} [opts]
 */
export async function placeModels(group, items, { world = null, isCancelled = () => false } = {}) {
  const results = await Promise.allSettled(items.map((it) => instantiateModel(it.path, it)));
  if (isCancelled()) return { placed: 0, failed: [], replaced: [], cancelled: true };
  const failed = [];
  const replaced = [];
  results.forEach((r, i) => {
    if (r.status !== 'fulfilled') {
      failed.push({ path: items[i].path, error: String(r.reason?.message ?? r.reason) });
      return;
    }
    const obj = items[i].mergeColors ? mergeVertexColors(r.value, { pbr: true }) : r.value;
    obj.name = items[i].path.split('/').pop().replace('.glb', '');
    if (items[i].path.includes('monumen/')) obj.traverse((o) => { if (o.material?.vertexColors) detailBangunan(o.material, 'batu'); });
    group.add(obj);
    const target = items[i].replaces && world?.getObjectByName(items[i].replaces);
    if (target) {
      target.visible = false;
      replaced.push(items[i].replaces);
    }
  });
  return { placed: results.length - failed.length, failed, replaced, cancelled: false };
}

export const MODEL_GROUP_NAME = 'modelBlender';

/** Group kosong bernama untuk semua model Blender. */
export function createModelGroup() {
  const g = new THREE.Group();
  g.name = MODEL_GROUP_NAME;
  return g;
}
