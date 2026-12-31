/**
 * Geometri pohon berdaun mode realistis (murni): tajuk = gerombol kartu daun (atlas textures/daun/atlas.webp, 2×2 sel) dengan
 * normal dibengkokkan dari pusat tajuk + AO di vertex color; batang + dahan ber-UV meter untuk kulit kayu PBR; pelepah
 * sawit/palem = anak daun geometri memakai tambalan putih atlas. Origin di tanah (palem: di pangkal tajuk).
 */
import { BufferAttribute, BufferGeometry, CylinderGeometry, IcosahedronGeometry, OctahedronGeometry, Quaternion, Vector3 } from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRandom } from '../siteutil/rng.js';

/** UV pusat tambalan putih buram di pojok atlas (dilukis pohonDaun.atlas.js). */
export const PATCH_UV = 16 / 1024;
/** Sel atlas [u0, v0] (v ke bawah gambar): majemuk, daun panjang melingkar, daun lebar, daun kecil. */
const CELL = { majemuk: [0, 0], panjang: [0.5, 0], lebar: [0, 0.5], kecil: [0.5, 0.5] };

/** height/half = ukuran satuan (m) untuk penskalaan instans; card = lebar kartu; per = kartu per gerombol. */
export const BENTUK = Object.freeze({
  trembesi: { height: 10.6, half: 7, trunkTop: 3.6, trunkR: 0.4, card: 1.75, per: 8, cells: ['kecil', 'majemuk', 'kecil'], tint: [0.62, 0.74, 0.62], seed: 11 },
  mahoni: { height: 12, half: 4.3, trunkTop: 4.6, trunkR: 0.29, card: 1.55, per: 8, cells: ['majemuk', 'kecil', 'majemuk', 'lebar'], tint: [0.5, 0.64, 0.56], seed: 12 },
  pulai: { height: 12.4, half: 4.1, trunkTop: 6.2, trunkR: 0.27, card: 1.5, per: 8, cells: ['panjang', 'panjang', 'majemuk'], tint: [0.66, 0.76, 0.6], seed: 13 },
  muda: { height: 3.7, half: 1.45, trunkTop: 1.9, trunkR: 0.08, card: 0.62, per: 11, cells: ['lebar', 'majemuk', 'kecil'], tint: [0.76, 0.86, 0.62], seed: 14 },
  muda2: { height: 3.9, half: 1.25, trunkTop: 1.7, trunkR: 0.07, card: 0.58, per: 10, cells: ['majemuk', 'kecil'], tint: [0.58, 0.74, 0.58], seed: 24 },
  muda3: { height: 3.5, half: 1.6, trunkTop: 2, trunkR: 0.08, card: 0.6, per: 10, cells: ['panjang', 'majemuk', 'lebar'], tint: [0.7, 0.78, 0.55], seed: 34 },
  hutan: { height: 14, half: 3.8, trunkTop: 8.2, trunkR: 0.22, card: 1.5, per: 8, cells: ['majemuk', 'kecil', 'lebar'], tint: [0.42, 0.56, 0.48], seed: 16 },
  semak: { height: 1.35, half: 1.45, trunkTop: 0, trunkR: 0, card: 0.6, per: 11, cells: ['kecil', 'lebar', 'majemuk'], tint: [0.62, 0.74, 0.6], seed: 15 },
});

/** Pusat + jari-jari gerombol daun per bentuk (deterministik). */
export function clustersFor(name) {
  const rnd = createRandom(BENTUK[name].seed);
  const out = [];
  const add = (x, y, z, r) => out.push({ x, y, z, r });
  const ring = (n, rad, y, r, jit) => {
    const off = rnd.range(0, 6.28);
    for (let i = 0; i < n; i += 1) {
      const a = off + (i / n) * Math.PI * 2 + rnd.range(-0.25, 0.25);
      const d = rad * rnd.range(0.86, 1.1);
      add(Math.cos(a) * d, y + rnd.range(-jit, jit), Math.sin(a) * d, r * rnd.range(0.82, 1.15));
    }
  };
  if (name === 'trembesi') { // payung lebar, alas rata
    ring(11, 5.4, 7.1, 1.35, 0.55);
    ring(8, 3.7, 8.4, 1.55, 0.45);
    ring(4, 1.7, 9.2, 1.55, 0.3);
    ring(5, 2.3, 7, 1.3, 0.4);
    add(0, 9.6, 0, 1.4);
  } else if (name === 'mahoni') { // bulat meninggi
    ring(6, 2.2, 5.9, 1.25, 0.4);
    ring(8, 3, 7.5, 1.3, 0.5);
    ring(8, 2.8, 9, 1.3, 0.45);
    ring(5, 1.7, 10.4, 1.2, 0.3);
    ring(3, 0.9, 8, 1.4, 0.5);
    add(0, 11.1, 0, 1.15);
  } else if (name === 'pulai') { // bertingkat dengan jeda udara
    ring(9, 2.8, 6.4, 0.95, 0.15);
    ring(8, 2.3, 8.5, 0.92, 0.15);
    ring(6, 1.6, 10.4, 0.85, 0.12);
    ring(3, 0.6, 11.8, 0.7, 0.1);
    for (const y of [6.4, 8.5, 10.4]) add(0, y, 0, 0.95);
  } else if (name === 'hutan') { // tajuk tinggi di atas batang panjang (hutan sekre)
    ring(6, 2.3, 9.4, 1.15, 0.6);
    ring(7, 2.5, 11, 1.2, 0.5);
    ring(4, 1.4, 12.4, 1.15, 0.3);
    add(0, 13, 0, 1);
    add(0, 10.4, 0, 1.4);
  } else if (name === 'muda2') { // ramping meruncing, gerombol berselang
    add(0.35, 2.05, 0.1, 0.42);
    add(-0.4, 2.35, -0.15, 0.45);
    ring(3, 0.42, 2.8, 0.44, 0.15);
    add(-0.15, 3.25, 0.2, 0.4);
    add(0.1, 3.6, 0, 0.3);
  } else if (name === 'muda3') { // melebar tak simetris, dua lengan
    ring(3, 0.4, 2.5, 0.5, 0.2);
    ring(3, 0.3, 2.75, 0.4, 0.15);
    add(1.05, 2.55, 0.25, 0.45);
    add(-0.9, 2.95, -0.35, 0.5);
    add(0.25, 3.15, -0.3, 0.36);
  } else if (name === 'muda') {
    ring(5, 0.75, 2.3, 0.46, 0.2);
    ring(4, 0.65, 2.95, 0.46, 0.15);
    add(0, 3.35, 0, 0.42);
    add(0, 2.55, 0, 0.55);
  } else {
    ring(7, 0.85, 0.42, 0.45, 0.1);
    ring(3, 0.4, 0.82, 0.45, 0.08);
    add(0, 0.55, 0, 0.55);
  }
  return out;
}

/** Penampung geometri berindeks: position, normal, uv, color. */
function builder() {
  const pos = [];
  const nrm = [];
  const uv = [];
  const col = [];
  const idx = [];
  return {
    vert(p, n, u, v, c) {
      pos.push(p.x, p.y, p.z);
      nrm.push(n.x, n.y, n.z);
      uv.push(u, v);
      col.push(c[0], c[1], c[2]);
      return pos.length / 3 - 1;
    },
    tri(a, b, c) { idx.push(a, b, c); },
    build() {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
      g.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
      g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
      g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
      g.setIndex(idx);
      g.computeBoundingSphere();
      return g;
    },
  };
}

const _d = new Vector3();
const _a = new Vector3();
const _b = new Vector3();
const _p = new Vector3();
const _n = new Vector3();
const _z = new Vector3(0, 0, 1);
const _q = new Quaternion();

/** Arah acak merata di bola. */
function randomDir(rnd, out) {
  const y = rnd.range(-1, 1);
  const a = rnd.range(0, Math.PI * 2);
  const s = Math.sqrt(1 - y * y);
  return out.set(Math.cos(a) * s, y, Math.sin(a) * s);
}

/**
 * Tajuk berkartu. lod 0 = penuh (kartu melengkung), 1 = ±1/5 kartu lebih besar, 2 = beberapa kartu besar.
 * Normal mengarah dari pusat tajuk (+ sedikit dari pusat gerombol) supaya pencahayaan membulat, bukan per kartu.
 */
export function crownCards(name, lod = 0) {
  const t = BENTUK[name];
  const all = clustersFor(name);
  const rnd = createRandom(t.seed * 97 + lod);
  const clusters = lod === 2 ? all.filter((_, i) => i % 2 === 0) : all;
  const per = [t.per, 2, 1][lod];
  const size = t.card * [1.14, 2, 2.9][lod];
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const c of all) { yMin = Math.min(yMin, c.y - c.r); yMax = Math.max(yMax, c.y + c.r); }
  const centre = new Vector3(0, yMin + (yMax - yMin) * 0.38, 0);
  const b = builder();
  clusters.forEach((c, ci) => {
    const cell = CELL[t.cells[ci % t.cells.length]];
    const hue = rnd.range(-0.07, 0.07);
    for (let k = 0; k < per; k += 1) {
      randomDir(rnd, _d);
      const reach = lod === 2 ? 0.15 : rnd.range(0.62, 1); // hanya kulit luar; bagian dalam diisi inti buram
      _p.set(c.x + _d.x * c.r * reach, c.y + _d.y * c.r * reach * 0.75, c.z + _d.z * c.r * reach);
      // bidang kartu: menghadap keluar gerombol dengan goyangan besar (ada yang tegak, ada yang rebah)
      randomDir(rnd, _n).multiplyScalar(0.8).add(_d).normalize();
      _q.setFromUnitVectors(_z, _n);
      const spin = rnd.range(0, Math.PI * 2);
      const half = (size * rnd.range(0.82, 1.15)) / 2;
      _a.set(Math.cos(spin), Math.sin(spin), 0).applyQuaternion(_q).multiplyScalar(half);
      _b.set(-Math.sin(spin), Math.cos(spin), 0).applyQuaternion(_q).multiplyScalar(half);
      const cols = lod === 0 ? [-1, 0, 1] : [-1, 1];
      const base = [];
      for (const u of cols) {
        for (const v of [-1, 1]) {
          const bend = u === 0 ? half * 0.28 : 0;
          const vx = _p.x + _a.x * u + _b.x * v + _n.x * bend;
          const vy = _p.y + _a.y * u + _b.y * v + _n.y * bend;
          const vz = _p.z + _a.z * u + _b.z * v + _n.z * bend;
          const out = new Vector3(vx, vy, vz).sub(centre);
          const radial = Math.min(1, Math.hypot(out.x / t.half, out.y / ((yMax - yMin) * 0.6), out.z / t.half));
          const height = Math.min(1, Math.max(0, (vy - yMin) / (yMax - yMin)));
          out.normalize();
          out.x += (vx - c.x) / c.r * 0.35;
          out.y += (vy - c.y) / c.r * 0.35 + 0.3;
          out.z += (vz - c.z) / c.r * 0.35;
          out.normalize();
          const ao = 0.34 + 0.42 * radial + 0.5 * height ** 1.3;
          const color = [t.tint[0] * ao * (1 + hue + 0.08 * height), t.tint[1] * ao, t.tint[2] * ao * (1 - hue)];
          base.push(b.vert({ x: vx, y: vy, z: vz }, out,
            cell[0] + 0.01 + ((u + 1) / 2) * 0.48, cell[1] + 0.01 + ((v + 1) / 2) * 0.48, color));
        }
      }
      for (let s = 0; s + 2 < base.length; s += 2) {
        b.tri(base[s], base[s + 2], base[s + 3]);
        b.tri(base[s], base[s + 3], base[s + 1]);
      }
    }
  });
  return b.build();
}

/**
 * Inti tajuk buram (tanpa alpha test): digambar sebelum kartu agar early-z membuang kartu di belakangnya. lod 0 = satu
 * ikosahedron kecil bergerigi per gerombol; lod 1 = oktahedron tiap gerombol kedua. Bertekstur atlas tanpa alpha (texel
 * tembus sudah diresapi warna daun) dan digelapkan, jadi terbaca sebagai daun dalam, bukan gumpalan polos.
 */
export function crownCore(name, lod = 0) {
  const t = BENTUK[name];
  const rnd = createRandom(t.seed * 31 + lod);
  const all = clustersFor(name);
  const b = builder();
  const n = new Vector3();
  const low = Math.min(...all.map((c) => c.y));
  const span = Math.max(1e-3, Math.max(...all.map((c) => c.y)) - low);
  all.forEach((c, ci) => {
    if (lod === 1 && ci % 2) return;
    let g = lod === 0 ? new IcosahedronGeometry(1, 0) : new OctahedronGeometry(1, 0);
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    g = mergeVertices(g);
    const p = g.getAttribute('position');
    const rad = c.r * (lod === 0 ? 0.42 : 0.44);
    const ao = (lod === 0 ? 0.34 : 0.48) + 0.3 * ((c.y - low) / span);
    const cell = CELL[t.cells[ci % t.cells.length]];
    const jit = Array.from({ length: p.count }, () => rnd.range(0.7, 1.3));
    const ids = [];
    for (let i = 0; i < p.count; i += 1) {
      n.fromBufferAttribute(p, i).normalize();
      const k = rad * jit[i];
      const up = 0.75 + 0.35 * Math.max(0, n.y);
      // ditarik ke sumbu pohon agar tidak menyembul di tepi siluet
      ids.push(b.vert({ x: c.x * 0.88 + n.x * k, y: c.y + n.y * k * 0.7 + c.r * 0.08, z: c.z * 0.88 + n.z * k }, n,
        cell[0] + rnd.range(0.08, 0.42), cell[1] + rnd.range(0.08, 0.42), [t.tint[0] * ao * up, t.tint[1] * ao * up, t.tint[2] * ao * up]));
    }
    for (let i = 0; i < g.index.count; i += 3) b.tri(ids[g.index.getX(i)], ids[g.index.getX(i + 1)], ids[g.index.getX(i + 2)]);
    g.dispose();
  });
  return b.build();
}

/** Geometri khusus peta bayangan: sedikit kartu ber-alpha + batang sederhana (satu draw call, tak digambar di layar). */
export function shadowGeometry(name) {
  if (name === 'pelepah') return frondCrown(1);
  const crown = crownCards(name, 1);
  const trunk = trunkGeometry(name, false);
  const count = trunk.getAttribute('position').count;
  trunk.getAttribute('uv').array.fill(PATCH_UV);
  trunk.setAttribute('color', new BufferAttribute(new Float32Array(count * 3), 3));
  const merged = mergeGeometries([crown, trunk], false);
  crown.dispose();
  trunk.dispose();
  merged.computeBoundingSphere();
  return merged;
}

/** Ruas batang/dahan meruncing dari a ke b; UV dalam meter (set kulit kayu 1 m). */
function limb(a, b, r0, r1, sides) {
  _d.subVectors(b, a);
  const len = _d.length();
  const g = new CylinderGeometry(r1, r0, len, sides, 1, true).translate(0, len / 2, 0);
  const uv = g.getAttribute('uv');
  const around = Math.max(1, Math.round(Math.PI * (r0 + r1)));
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) * around, uv.getY(i) * len);
  g.applyQuaternion(_q.setFromUnitVectors(new Vector3(0, 1, 0), _d.normalize()));
  return g.translate(a.x, a.y, a.z);
}

/** Batang + dahan (full) atau batang sederhana (jauh). Semak: tiga ranting pendek. */
export function trunkGeometry(name, full) {
  const t = BENTUK[name];
  const parts = [];
  const V = (x, y, z) => new Vector3(x, y, z);
  const r = t.trunkR || 0.05;
  const top = V(0, t.trunkTop || 0.3, 0);
  const sides = full ? 9 : 4;
  parts.push(limb(V(0, -0.05, 0), top, r * (full ? 1.15 : 1), r * 0.72, sides));
  const clusters = clustersFor(name);
  if (full) {
    parts.push(limb(V(0, -0.05, 0), V(0, Math.min(0.5, top.y * 0.3), 0), r * 1.4, r * 1.05, sides)); // pangkal melebar
    const step = Math.max(1, Math.floor(clusters.length / 9));
    for (let i = 0; i < clusters.length; i += step) {
      const c = clusters[i];
      const from = V(0, top.y * (name === 'pulai' ? Math.min(1.7, c.y / top.y - 0.1) : 0.82 + 0.18 * ((i * 0.618) % 1)), 0);
      const mid = V(c.x * 0.45, from.y + (c.y - from.y) * 0.62, c.z * 0.45);
      parts.push(limb(from, mid, r * 0.42, r * 0.24, 5), limb(mid, V(c.x, c.y, c.z), r * 0.24, r * 0.07, 4));
    }
  }
  const high = Math.max(...clusters.map((c) => c.y));
  // jauh: batang berhenti di bawah tajuk (tajuk LOD jauh lebih jarang, tiang tinggi tampak seperti garis)
  if (t.trunkTop) parts.push(limb(top, V(0, high - (high - top.y) * (full ? 0.2 : 0.7), 0), r * 0.72, r * 0.2, sides));
  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/** Tajuk pelepah (sawit/palem): tulang melengkung + anak daun rapat. Origin di pangkal tajuk, jangkauan ±4,6 m. */
export function frondCrown(lod = 0) {
  const fronds = [26, 14, 9][lod];
  const segs = [14, 5, 3][lod];
  const rnd = createRandom(105 + lod);
  const b = builder();
  const n = new Vector3();
  for (let f = 0; f < fronds; f += 1) {
    const ring = f % 3;
    const a = f * 2.39996 + rnd.range(-0.15, 0.15);
    const lift = [3.6, 2.8, 1.9][ring];
    const droop = [2.9, 3.6, 3.9][ring];
    const reach = [3.5, 4.4, 4.5][ring] * rnd.range(0.9, 1.05);
    const out = V3(Math.cos(a), 0, Math.sin(a));
    const side = V3(-out.z, 0, out.x);
    const at = (s) => V3(out.x * reach * s, lift * s - droop * s * s, out.z * reach * s);
    const shade = [1.05, 0.88, 0.7][ring] * rnd.range(0.9, 1.08);
    const color = [0.1 * shade, 0.24 * shade, 0.05 * shade];
    const uv = PATCH_UV;
    for (let i = 0; i < segs; i += 1) {
      const s0 = i / segs;
      const s1 = (i + 1) / segs;
      const p0 = at(s0);
      const p1 = at(s1);
      n.set(p0.x * 0.15, 1, p0.z * 0.15).normalize();
      const w = lod === 0 ? 0.045 : (lod === 1 ? 0.28 : 0.42) * (1 - s0 * 0.7);
      const q = [
        b.vert(_a.copy(p0).addScaledVector(side, -w), n, uv, uv, color), b.vert(_a.copy(p0).addScaledVector(side, w), n, uv, uv, color),
        b.vert(_a.copy(p1).addScaledVector(side, -w * 0.6), n, uv, uv, color), b.vert(_a.copy(p1).addScaledVector(side, w * 0.6), n, uv, uv, color),
      ];
      b.tri(q[0], q[1], q[3]);
      b.tri(q[0], q[3], q[2]);
      // anak daun: segitiga panjang ke samping-bawah (lod jauh: gerigi lebar)
      const len = (1.25 - 0.55 * s0) * (lod === 0 ? 1 : 1.05);
      const wide = [0.11, 0.3, 0.45][lod];
      for (const dir of i === 0 ? [] : [-1, 1]) {
        for (let k = 0; k < (lod === 0 ? 2 : 1); k += 1) {
          const root = at(s0 + (k / 2) / segs);
          const tip = V3(root.x, root.y, root.z).addScaledVector(side, dir * len * 0.8).addScaledVector(out, len * 0.45);
          tip.y -= len * rnd.range(0.3, 0.55);
          n.set(root.x * 0.12 + side.x * dir * 0.4, 1, root.z * 0.12 + side.z * dir * 0.4).normalize();
          const v0 = b.vert(_a.copy(root).addScaledVector(out, -wide), n, uv, uv, color);
          const v1 = b.vert(_a.copy(root).addScaledVector(out, wide), n, uv, uv, color);
          const v2 = b.vert(tip, n, uv, uv, [color[0] * 1.3, color[1] * 1.2, color[2]]);
          b.tri(v0, v1, v2);
        }
      }
    }
  }
  return b.build();
}

function V3(x, y, z) {
  return new Vector3(x, y, z);
}
