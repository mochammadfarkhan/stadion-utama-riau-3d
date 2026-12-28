/**
 * Kerumunan: banyak orang pack digambar sebagai SATU SkinnedMesh (1 draw call, 1 lagi di bayangan), bukan satu per orang.
 * Tulang dan animasi tiap orang tetap miliknya sendiri; yang disatukan hanya kulitnya: indeks tulang digeser per orang,
 * palet warna yang dipakai disusun ke satu atlas. Orang yang disembunyikan (`root.visible = false`, jarak) dikempiskan.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const BODY_REACH = 2.6; // m: jangkauan badan dari titik kakinya, untuk bola pembatas
const _v = new THREE.Vector3();
const _inv = new THREE.Matrix4();

/** Skeleton gabungan; matriks tulang orang tersembunyi dinolkan (semua verteksnya jatuh ke satu titik = tidak tergambar). */
class CrowdSkeleton extends THREE.Skeleton {
  constructor(bones, inverses, ranges) {
    super(bones, inverses);
    this.ranges = ranges; // [{ root, start, count }]
  }

  update() {
    super.update();
    for (const r of this.ranges) if (!r.root.visible) this.boneMatrices.fill(0, r.start * 16, (r.start + r.count) * 16);
  }
}

/** UV palet → sel ke-`cell` pada atlas grid×grid (flipY=false: V dihitung dari atas). Murni; diekspor untuk tes. */
export function paletteUv(u, v, cell, grid) {
  const wrap = (x) => (x < 0 || x > 1 ? x - Math.floor(x) : Math.min(x, 1 - 1e-4)); // tepat 1 = teksel terakhir, bukan sel sebelah
  return [(wrap(u) + (cell % grid)) / grid, (wrap(v) + Math.floor(cell / grid)) / grid];
}

function buildAtlas(maps, grid) {
  const { width, height } = maps[0].image;
  const canvas = document.createElement('canvas');
  canvas.width = width * grid;
  canvas.height = height * grid;
  const ctx = canvas.getContext('2d');
  maps.forEach((m, i) => ctx.drawImage(m.image, (i % grid) * width, Math.floor(i / grid) * height, width, height));
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = maps[0].colorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.name = 'orang:atlasPalet';
  return tex;
}

/** Salinan geometri satu orang: indeks tulang + `boneStart` (Uint16: total tulang > 255), UV ke sel atlas. */
export function bakePerson(geometry, boneStart, cell, grid) {
  const g = geometry.clone();
  const si = geometry.attributes.skinIndex;
  const idx = new Uint16Array(si.count * 4);
  for (let i = 0; i < si.count; i += 1) for (let k = 0; k < 4; k += 1) idx[i * 4 + k] = si.getComponent(i, k) + boneStart;
  g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
  const uv = new Float32Array(si.count * 2);
  for (let i = 0; i < si.count; i += 1) uv.set(paletteUv(geometry.attributes.uv.getX(i), geometry.attributes.uv.getY(i), cell, grid), i * 2);
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/**
 * Satukan orang pack di `people` (yang bukan pack dilewati) menjadi satu mesh di bawah `parent`.
 * @param {object[]} people hasil createOrangRandom @param {THREE.Object3D} parent leluhur yang tetap terpasang
 * @returns {THREE.SkinnedMesh|null} null bila < 2 orang pack, tanpa document, atau atribut tak seragam (orang tetap sendiri-sendiri)
 */
export function mergeCrowd(people, parent) {
  const list = people.filter((h) => h?.orang && h.skinned?.material?.map?.image);
  if (list.length < 2 || typeof document === 'undefined') return null;
  const maps = [...new Set(list.map((h) => h.skinned.material.map))];
  const grid = Math.ceil(Math.sqrt(maps.length));
  const bones = [];
  const inverses = [];
  const ranges = [];
  const geos = list.map((h) => {
    const { skeleton, bindMatrix, geometry, material } = h.skinned;
    const start = bones.length;
    bones.push(...skeleton.bones);
    inverses.push(...skeleton.boneInverses.map((m) => m.clone().multiply(bindMatrix)));
    ranges.push({ root: h.root, group: h.group, start, count: skeleton.bones.length });
    return bakePerson(geometry, start, maps.indexOf(material.map), grid);
  });
  const geometry = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  if (!geometry) return null;

  const material = new THREE.MeshLambertMaterial({ map: buildAtlas(maps, grid) });
  material.name = 'orang:kerumunan';
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = 'kerumunan';
  mesh.castShadow = true;
  mesh.bind(new CrowdSkeleton(bones, inverses, ranges), new THREE.Matrix4());
  mesh.boundingSphere = new THREE.Sphere();
  const box = new THREE.Box3();
  // Bola pembatas mengikuti orang yang tampak; `mesh` anak terakhir `parent`, jadi matriks orang sudah mutakhir di sini.
  mesh.updateMatrixWorld = function updateCrowd(force) {
    THREE.SkinnedMesh.prototype.updateMatrixWorld.call(this, force);
    box.makeEmpty();
    for (const r of ranges) if (r.root.visible) box.expandByPoint(_v.setFromMatrixPosition(r.group.matrixWorld));
    this.visible = !box.isEmpty();
    if (!this.visible) return;
    box.getBoundingSphere(this.boundingSphere);
    this.boundingSphere.radius += BODY_REACH;
    this.boundingSphere.applyMatrix4(_inv.copy(this.matrixWorld).invert());
  };
  list.forEach((h) => { h.skinned.removeFromParent(); h.skinned.skeleton.dispose(); });
  parent.add(mesh);
  return mesh;
}
