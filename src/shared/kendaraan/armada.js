/**
 * Armada mobil dari GasPol Bareng (model CC BY 4.0, lihat public/models/kendaraan/CREDITS.md).
 * Satu berkas armada.glb: simpul `<id>_<tingkat>` (0 jauh, 1 sedang, 2 dekat). Aslinya menghadap -Z; di sini
 * diputar jadi maju = +Z, alas y = 0, pusat di (0, 0). Satu bahan untuk semua mobil, cat per instance.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createBahanKendaraan, kilapDari } from './bahan.js';

export const MOBIL_IDS = Object.freeze(['hatch', 'sedan', 'mpv', 'suv', 'angkot', 'truk', 'boks', 'bus']);
export const ARMADA_PATH = 'models/kendaraan/armada.glb';
const TINGKAT = [0, 1, 2];

// warna cat kalem seperti di jalan sungguhan (bus: hanya garis livery yang ikut warna)
const CAT_MOBIL = ['#e8eaed', '#aeb4bd', '#1b1d22', '#223a66', '#97201f', '#5c626b', '#b9a888', '#2f4f45'];
const CAT_ANGKOT = ['#1f74b5', '#b8322b', '#2f8556', '#d99a1c', '#5c3f8f', '#1c8c95'];
const CAT_TRUK = ['#c9a227', '#9e3326', '#e4e6e8', '#2d5c94', '#3f6b4a'];
const CAT_BUS = ['#b3231c', '#1f4f9a', '#1d7a52', '#d9661a', '#6a2f86'];
const PALET = Object.freeze({
  hatch: CAT_MOBIL, sedan: CAT_MOBIL, mpv: CAT_MOBIL, suv: CAT_MOBIL,
  angkot: CAT_ANGKOT, truk: CAT_TRUK, boks: CAT_TRUK, bus: CAT_BUS,
});

/** Geometri satu simpul GLB → Float32, maju +Z, dengan aSurf (kilap, pijar, ikutCat) dari tabel `surf`. */
function konversi(node, table, id) {
  node.updateMatrix();
  const src = node.geometry;
  const { position: p, normal: nr, color: c, uv } = src.attributes;
  const n = p.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), surf = new Float32Array(n * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i += 1) {
    v.fromBufferAttribute(p, i).applyMatrix4(node.matrix); // skala dekuantisasi ada di simpul
    // angkot: segitiga hitam sebidang dengan atap depan berkelip (bawaan penyederhanaan model) → diturunkan 1,5 cm
    if (id === 'angkot' && v.y > 1.9 && nr.getY(i) > 0.8 && c.getX(i) < 0.02) v.y -= 0.015;
    pos.set([-v.x, v.y, -v.z], i * 3); // putar π: maju -Z → +Z
    nor.set([-nr.getX(i), nr.getY(i), -nr.getZ(i)], i * 3);
    col.set([c.getX(i), c.getY(i), c.getZ(i)], i * 3);
    const [kasar, logam, pijar, cat] = table[Math.round(c.getW(i) * 255)]; // A warna = nomor sifat permukaan
    surf.set([kilapDari(kasar, logam, cat), pijar, cat], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSurf', new THREE.BufferAttribute(surf, 3));
  if (uv) g.setAttribute('uv', uv);
  g.setIndex(src.index);
  g.computeBoundingBox();
  return g;
}

function rakit(gltf) {
  const table = gltf.scene.userData.surf;
  const nodes = new Map();
  let map = null;
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    nodes.set(o.name, o);
    map ||= o.material?.map ?? null;
  });
  if (map) map.anisotropy = 4;
  const geos = {}, sizes = {};
  for (const id of MOBIL_IDS) {
    geos[id] = TINGKAT.map((level) => {
      const node = nodes.get(`${id}_${level}`);
      if (!node || !table) throw new Error(`armada.glb: simpul ${id}_${level} atau tabel surf tidak ada`);
      return konversi(node, table, id);
    });
    // pusat diambil dari tingkat paling rinci supaya ganti LOD tidak melompat
    const center = geos[id][2].boundingBox.getCenter(new THREE.Vector3());
    for (const g of geos[id]) {
      g.translate(-center.x, -g.boundingBox.min.y, -center.z);
      g.computeBoundingSphere();
    }
    const s = geos[id][2].boundingBox.getSize(new THREE.Vector3());
    sizes[id] = Object.freeze({ width: s.x, height: s.y, length: s.z });
  }
  const material = createBahanKendaraan({ map, name: 'armada' });

  const cek = (id) => {
    if (!geos[id]) throw new RangeError(`armada: id mobil tidak dikenal "${id}"`);
    return id;
  };
  return Object.freeze({
    /** @returns {{width:number, height:number, length:number}} meter (termasuk spion) */
    size: (id) => sizes[cek(id)],
    /** @returns {string[]} palet cat */
    colors: (id) => [...PALET[cek(id)]],
    /**
     * InstancedMesh baru (geometri & bahan bersama). Cat lewat setColorAt(i, warna); matriks diisi pemanggil.
     * frustumCulled mati karena instance berpindah-pindah.
     */
    createInstances(id, level, capacity) {
      const g = geos[cek(id)][level];
      if (!g) throw new RangeError(`armada: tingkat tidak dikenal ${level}`);
      const mesh = new THREE.InstancedMesh(g, material, capacity);
      mesh.name = `armada:${id}_${level}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      const awal = new THREE.Color(PALET[id][0]);
      for (let i = 0; i < capacity; i += 1) mesh.setColorAt(i, awal); // shader dikompilasi dengan instanceColor
      return mesh;
    },
  });
}

/** @param {string} url */
function muatGltf(url) {
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
}

let janji = null;

/**
 * Muat armada sekali (Promise bersama). Gagal → reject dan cache dibuang agar bisa dicoba lagi.
 * @param {{baseUrl?: string, loadGltf?: (url:string) => Promise<object>}} [opts] loadGltf hanya untuk tes
 */
export function loadArmada({ baseUrl = '/', loadGltf = muatGltf } = {}) {
  janji ??= loadGltf(`${baseUrl}${ARMADA_PATH}`).then(rakit).catch((err) => {
    janji = null;
    throw err;
  });
  return janji;
}
