/**
 * Model Blender R29 Jalur A untuk SEMUA preset (skrip assets-src/blender/unri/sekre_r29.py, kartu R29 bagian 2).
 * GLB berwarna verteks dengan material KELAS bersama `r29:<kelas>`. Semua penempatan statis digabung per kelas setelah
 * termuat → satu draw call per kelas untuk SELURUH barang R29 (pintu, jendela, sofa, …), berapa pun jumlahnya.
 * Kelas kain/kulit/kayu/plastik/besi/kaca memakai bahan bertekstur sekre (createSekreMaterials di furniture.js, yang
 * disetel Jalur B); kelas lain memakai material GLB-nya. `?sekrelama` di URL → model R29 tidak dimuat (bidikan A/B).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadModel } from '../../../world/assets/models.js';
import { metricUv, propRy } from './bentuk.js';

/** Nama material GLB → kunci bahan sekre (createSekreMaterials). Kelas lain memakai material GLB apa adanya. */
export const KELAS_BAHAN = Object.freeze({
  'r29:kain': 'kain', 'r29:kulit': 'kulit', 'r29:kayu': 'kayuHalus', 'r29:plastik': 'plastik', 'r29:besi': 'catBesi', 'r29:kaca': 'glass',
  'r29:tl': 'tl', // tabung TL: bahan emisif yang dinyalakan lighting.js
});
/** Kelas yang tidak melempar bayangan: kaca (transparan), krom (engsel/gagang kecil), tabung TL (sumber cahaya). */
const TANPA_BAYANGAN = new Set(['r29:krom', 'r29:tl']);

/** false bila URL memuat ?sekrelama (perabot prosedural lama, untuk bidikan sebelum/sesudah). */
export function r29Aktif(search = typeof location === 'undefined' ? '' : location.search) {
  return !new URLSearchParams(search).has('sekrelama');
}

const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const P = new THREE.Vector3();
const S = new THREE.Vector3();

/**
 * Matriks penempatan (konvensi placed(): rotasi y = hadap + π; `miring` = putar X lokal; `guling` = putar Z lokal;
 * `skala`; `cermin` = cermin X lokal).
 */
export function itemMatrix(it, out = new THREE.Matrix4()) {
  const s = it.skala ?? 1;
  Q.setFromEuler(E.set(it.miring ?? 0, propRy(it.hadap), it.guling ?? 0, 'YXZ'));
  return out.compose(P.set(it.x, it.y, it.z), Q, S.set(it.cermin ? -s : s, s, s));
}

/** Balik urutan sudut segitiga (transform bercermin membalik arah muka). */
function flipWinding(g) {
  if (g.index) {
    const idx = g.index;
    for (let i = 0; i + 2 < idx.count; i += 3) {
      const b = idx.getX(i + 1);
      idx.setX(i + 1, idx.getX(i + 2));
      idx.setX(i + 2, b);
    }
    idx.needsUpdate = true;
    return;
  }
  for (const attr of Object.values(g.attributes)) {
    for (let i = 0; i + 2 < attr.count; i += 3) {
      for (let k = 0; k < attr.itemSize; k += 1) {
        const b = attr.getComponent(i + 1, k);
        attr.setComponent(i + 1, k, attr.getComponent(i + 2, k));
        attr.setComponent(i + 2, k, b);
      }
    }
  }
}

/**
 * Salinan geometri dengan atribut seragam (position, normal, color 3 float, uv) dan transform `mat` diterapkan, agar
 * semua barang bisa digabung satu mergeGeometries. UV diisi nol (bahan bertekstur memakai metricUv setelah gabung).
 * `tint` (THREE.Color linear) mengalikan warna verteks: warna per barang (map ordner, sepatu, bantal) tanpa GLB baru.
 */
export function bakeGeometry(src, mat, tint = null) {
  const g = new THREE.BufferGeometry();
  const n = src.attributes.position.count;
  g.setAttribute('position', src.attributes.position.clone());
  if (src.attributes.normal) g.setAttribute('normal', src.attributes.normal.clone());
  const color = new Float32Array(n * 3).fill(1);
  const c = src.attributes.color;
  const [tr, tg, tb] = tint ? [tint.r, tint.g, tint.b] : [1, 1, 1];
  for (let i = 0; i < n; i += 1) {
    color[i * 3] = (c ? c.getX(i) : 1) * tr;
    color[i * 3 + 1] = (c ? c.getY(i) : 1) * tg;
    color[i * 3 + 2] = (c ? c.getZ(i) : 1) * tb;
  }
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  if (src.index) g.setIndex(Array.from(src.index.array));
  g.applyMatrix4(mat);
  if (mat.determinant() < 0) flipWinding(g);
  if (!src.attributes.normal) g.computeVertexNormals();
  return g;
}

/**
 * Gabung model yang sudah termuat per kelas material.
 * @param {{key:string, root:THREE.Object3D, items:object[], tint?:string|null}[]} sources `tint` = nama material kelas
 *   yang diwarnai `it.warna` tiap barang (bagian lain model tetap warna aslinya)
 * @param {Record<string, THREE.Material>} materials bahan sekre (createSekreMaterials)
 * @returns {THREE.Group} satu Mesh per kelas (nama `r29:<kelas>`)
 */
export function mergeR29(sources, materials) {
  const buckets = new Map(); // nama material → { material, geos }
  const place = new THREE.Matrix4();
  const full = new THREE.Matrix4();
  const tc = new THREE.Color();
  for (const { root, items, tint = null } of sources) {
    root.updateMatrixWorld(true);
    for (const it of items) {
      itemMatrix(it, place);
      const warna = tint && it.warna ? tc.set(it.warna) : null;
      root.traverse((o) => {
        if (!o.isMesh || Array.isArray(o.material)) return;
        const name = o.material.name;
        let b = buckets.get(name);
        if (!b) {
          b = { material: materials[KELAS_BAHAN[name]] ?? o.material, geos: [] };
          buckets.set(name, b);
        }
        b.geos.push(bakeGeometry(o.geometry, full.multiplyMatrices(place, o.matrixWorld), name === tint ? warna : null));
      });
    }
  }
  const group = new THREE.Group();
  group.name = 'sekre-r29';
  for (const [name, { material, geos }] of buckets) {
    const geo = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!geo) continue;
    if (material.userData?.metricUv) metricUv(geo);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = name;
    mesh.castShadow = !material.transparent && !TANPA_BAYANGAN.has(name);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  return group;
}

/**
 * Muat semua spesifikasi BLENDER_ASET ({ kunci, glb, items }) lalu gabung per kelas. `kunci` yang dikembalikan hanya
 * yang SEMUA GLB-nya termuat (barang prosedural berkunci itu aman disembunyikan). Panggil di dalam withScope interior.
 * @returns {Promise<{group: THREE.Group, kunci: string[], failed: unknown[]}>}
 */
export async function loadBlenderStatis(specs, materials) {
  const list = Object.values(specs);
  const results = await Promise.allSettled(list.map((s) => loadModel(s.glb)));
  const sources = [];
  const failed = [];
  const bad = new Set();
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') sources.push({ key: list[i].kunci, root: r.value, items: list[i].items, tint: list[i].tint ?? null });
    else {
      failed.push(r.reason);
      bad.add(list[i].kunci);
    }
  });
  const kunci = [...new Set(list.map((s) => s.kunci))].filter((k) => !bad.has(k));
  return { group: mergeR29(sources.filter((s) => !bad.has(s.key)), materials), kunci, failed };
}
