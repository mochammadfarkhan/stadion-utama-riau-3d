/**
 * Pembaca sumber pohon untuk pohonDaun: InstancedMesh lanskap stadion / kampus / tile kota dan BatchedMesh pohon sekre
 * → daftar {bentuk, kaki, ukuran, slot instans lama}. Murni membaca; penyembunyian dilakukan pohonDaun.js.
 */
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { BENTUK } from './pohonDaun.geo.js';
import { hash01 } from './campusVegetation.js';

const _m = new Matrix4();
const _p = new Vector3();
const _s = new Vector3();
const _q = new Quaternion();

/** Bacaan instans ke-i sebagai posisi/rotasi/skala dunia (ke _p, _q, _s). */
function readInstance(mesh, i) {
  mesh.getMatrixAt(i, _m);
  _m.premultiply(mesh.matrixWorld).decompose(_p, _q, _s);
}

const twist = () => 2 * Math.atan2(_q.y, _q.w);
const sibling = (mesh, name) => mesh.parent?.children.find((o) => o.isInstancedMesh && o.name === name) ?? null;

/** Satu pohon: kaki (x,y,z), tinggi h & setengah lebar w (m), slot instans lama yang disembunyikan. */
function tree(shape, x, y, z, h, w, rot, slots, { trunk = true, reach = 1 } = {}) {
  const k = 0.76 + 0.44 * hash01(x, z, 71); // variasi terang antar pohon
  const warm = hash01(x, z, 72) - 0.5;
  // pohon muda: tiga bentuk + proporsi tak seragam
  if (shape === 'muda') {
    shape = ['muda', 'muda2', 'muda3'][Math.floor(hash01(x, z, 74) * 3)];
    w *= 0.85 + 0.3 * hash01(x, z, 75);
    h *= 0.86 + 0.26 * hash01(x, z, 76);
  }
  const t = BENTUK[shape];
  return {
    shape, x, y, z, rot, slots, reach,
    sx: t ? w / t.half : w / 4.6, sy: t ? h / t.height : h / 4.6, trunk: trunk && shape !== 'semak',
    r: k * (1 + 0.28 * warm), g: k, b: k * (1 - 0.3 * warm),
  };
}

const pickTall = (x, z) => (hash01(x, z, 73) < 0.62 ? 'mahoni' : 'pulai');

/**
 * Pohon GLB sekre (region unri-lembaga, BatchedMesh): urutan geometri = v11, v12, v13, v14 yang dipakai. Ambil matriks
 * dan kotak batas geometri → bentuk pengganti (tajuk tinggi; batang termasuk).
 */
function collectSekre(mesh) {
  const out = [];
  const ids = [];
  for (let i = 0; i < mesh.instanceCount; i += 1) ids.push(mesh.getGeometryIdAt(i));
  const box = new Box3();
  for (let i = 0; i < ids.length; i += 1) {
    mesh.getMatrixAt(i, _m);
    _m.premultiply(mesh.matrixWorld).decompose(_p, _q, _s);
    mesh.getBoundingBoxAt(ids[i], box);
    const h = box.max.y * _s.y;
    const w = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 0.5 * _s.x;
    if (h < 2.4) out.push(tree('semak', _p.x, _p.y, _p.z, h, w, twist(), [], { reach: 2.2 }));
    else if (h < 6) out.push(tree('muda', _p.x, _p.y, _p.z, h, w * 1.1, twist(), []));
    else out.push(tree('hutan', _p.x, _p.y, _p.z, h * 1.04, Math.max(w * 1.1, h * 0.22), twist(), []));
  }
  return out;
}

/** Ukuran tajuk lanskap stadion (lihat TREE_TYPES di Landscape.trees.js): [tinggi pusat, tinggi total, setengah lebar]. */
export const STADION = {
  'tajuk-trembesi': ['trembesi', 7.4, 10.4, 7],
  'tajuk-mahoni': ['mahoni', 8.6, 12, 4.4],
  'tajuk-pulai': ['pulai', 9.5, 12.4, 4.1],
  tajukMuda: ['muda', 2.45, 3.6, 1.35],
};
const TRUNK_OF = { 'tajuk-trembesi': 'batang-trembesi', 'tajuk-mahoni': 'batang-mahoni', 'tajuk-pulai': 'batang-pulai', tajukMuda: 'batangMuda' };

function collectStadion(mesh) {
  const [shape, cy, h, w] = STADION[mesh.name];
  const trunk = sibling(mesh, TRUNK_OF[mesh.name]);
  const out = [];
  for (let i = 0; i < mesh.count; i += 1) {
    readInstance(mesh, i);
    const s = _s.x;
    const slots = trunk ? [[mesh, i], [trunk, i]] : [[mesh, i]];
    out.push(tree(shape, _p.x, _p.y - cy * s, _p.z, h * s, w * s, twist(), slots));
  }
  return out;
}

function collectCampus(mesh) {
  const trunk = sibling(mesh, 'batangPohonKampus');
  const at = new Map();
  for (let i = 0; trunk && i < trunk.count; i += 1) {
    readInstance(trunk, i);
    at.set(`${Math.round(_p.x * 10)},${Math.round(_p.z * 10)}`, [i, _p.y]);
  }
  const out = [];
  for (let i = 0; i < mesh.count; i += 1) {
    readInstance(mesh, i);
    const found = at.get(`${Math.round(_p.x * 10)},${Math.round(_p.z * 10)}`);
    if (!found) {
      out.push(tree('semak', _p.x, _p.y - 0.55 * _s.y, _p.z, 1.7 * _s.y, 1.2 * _s.x, twist(), [[mesh, i]], { reach: 2.2 }));
      continue;
    }
    const [ti, ground] = found;
    const shape = _s.y / _s.x < 0.6 ? 'trembesi' : pickTall(_p.x, _p.z);
    out.push(tree(shape, _p.x, ground, _p.z, _p.y + 0.8 * _s.y - ground, 1.12 * _s.x, twist(), [[mesh, i], [trunk, ti]]));
  }
  return out;
}

/** Pohon tile kota: skala instans (w, h, w) atas geometri satuan; dibuat lebih rimbun daripada gumpalannya. */
function collectKota(mesh) {
  const out = [];
  for (let i = 0; i < mesh.count; i += 1) {
    readInstance(mesh, i);
    const h = _s.y;
    const w = _s.x * 0.66;
    let shape = 'muda';
    if (h > 4.5) shape = w / h > 0.5 ? 'trembesi' : pickTall(_p.x, _p.z);
    out.push(tree(shape, _p.x, _p.y, _p.z, h * 1.05, w * 1.08, twist(), [[mesh, i]]));
  }
  return out;
}

/** Pelepah: batang lama tetap dipakai. */
function collectPelepah(mesh, k) {
  const out = [];
  for (let i = 0; i < mesh.count; i += 1) {
    readInstance(mesh, i);
    const s = _s.x * k;
    out.push(tree('pelepah', _p.x, _p.y, _p.z, 4.6 * s, 4.6 * s, twist(), [[mesh, i]], { trunk: false }));
  }
  return out;
}

function collectSemak(mesh) {
  const out = [];
  for (let i = 0; i < mesh.count; i += 1) {
    readInstance(mesh, i);
    out.push(tree('semak', _p.x, _p.y, _p.z, 1.45 * _s.y, 1.45 * _s.x, twist(), [[mesh, i]], { reach: 2.2 }));
  }
  return out;
}

export const SOURCES = {
  ...Object.fromEntries(Object.keys(STADION).map((k) => [k, collectStadion])),
  'tajuk-sawit': (m) => collectPelepah(m, 1),
  'tajuk-palem': (m) => collectPelepah(m, 0.78),
  pelepahSawitKampus: (m) => collectPelepah(m, 1),
  tajukPohonKampus: collectCampus,
  'ukm-pohon:lod1': collectSekre,
  pohon: collectKota,
  semak: collectSemak,
};
