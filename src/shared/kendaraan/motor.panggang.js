// Potongan motor → BufferGeometry: oklusi sekitar (kolong jok, sela mesin) dipanggang ke warna verteks, lalu
// warna pemain diterapkan per warna (posisi/normal/aSurf dipakai bersama antar warna).
import * as THREE from 'three';
import { kilapDari } from './bahan.js';
import { smooth } from './motor.bentuk.js';

export const flat = (list) => list.flat(Infinity);

/** Salinan potongan yang digeser (untuk roda pada geometri statis). */
export const geser = (chunks, x, y, z) => flat(chunks).map((c) => {
  const p = c.p.slice();
  for (let i = 0; i < p.length; i += 3) { p[i] += x; p[i + 1] += y; p[i + 2] += z; }
  return { ...c, p };
});

// oklusi dari peta voxel, dihitung sekali saat model dibuat
const VOX = 0.026, NX = 48, NY = 96, NZ = 116;
const voxAt = (x, y, z) => {
  const i = Math.floor(x / VOX + NX / 2), j = Math.floor(y / VOX + 4), k = Math.floor(z / VOX + NZ / 2);
  return i >= 0 && i < NX && j >= 0 && j < NY && k >= 0 && k < NZ ? (i * NY + j) * NZ + k : -1;
};
export function voxels(groups) {
  const g = new Uint8Array(NX * NY * NZ);
  for (const [chunks, [ox, oy, oz] = [0, 0, 0]] of groups) for (const c of flat(chunks)) {
    const p = c.p;
    for (let f = 0; f < c.i.length; f += 3) {
      const a = c.i[f] * 3, b = c.i[f + 1] * 3, d = c.i[f + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[d] - p[a], vy = p[d + 1] - p[a + 1], vz = p[d + 2] - p[a + 2];
      const m = Math.max(1, Math.min(8, Math.ceil(Math.max(Math.abs(ux), Math.abs(uy), Math.abs(uz), Math.abs(vx), Math.abs(vy), Math.abs(vz)) / VOX)));
      for (let i = 0; i <= m; i++) for (let j = 0; j <= m - i; j++) {
        const k = voxAt(ox + p[a] + (ux * i + vx * j) / m, oy + p[a + 1] + (uy * i + vy * j) / m, oz + p[a + 2] + (uz * i + vz * j) / m);
        if (k >= 0) g[k] = 1;
      }
    }
  }
  return g;
}
function occlusion(g, x, y, z, nx, ny, nz) {
  let tx = -nz, ty = 0, tz = nx;
  if (Math.abs(ny) > 0.9) { tx = 1; tz = 0; }
  const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
  const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
  let occ = 0;
  for (let d = 0; d < 5; d++) {
    const a = d === 1 ? 0.82 : d === 2 ? -0.82 : 0, b = d === 3 ? 0.82 : d === 4 ? -0.82 : 0, n = d ? 0.57 : 1;
    const dx = nx * n + tx * a + bx * b, dy = ny * n + ty * a + by * b, dz = nz * n + tz * a + bz * b;
    for (let r = 0; r < 3; r++) {
      const t = 0.045 + r * 0.04, k = voxAt(x + nx * 0.016 + dx * t, y + ny * 0.016 + dy * t, z + nz * 0.016 + dz * t);
      if (k >= 0 && g[k]) { occ += 1 - r * 0.3; break; }
    }
  }
  return occ / 5;
}

// bayangan bawah (dekat tanah) + oklusi voxel
export const bikeAO = (g) => (x, y, z, nx, ny, nz) => (0.74 + 0.26 * smooth(0.1, 0.9, y)) * (ny < -0.5 ? 0.86 : 1) * (g ? 1 - 0.62 * occlusion(g, x, y, z, nx, ny, nz) : 1);

/** Gabung potongan jadi satu set atribut (tanpa warna; warna dibuat `colored`). */
export function bake(chunks, ao) {
  const list = flat(chunks);
  let nv = 0, ni = 0;
  for (const c of list) { nv += c.s.length; ni += c.i.length; }
  const pos = new Float32Array(nv * 3), nor = new Int16Array(nv * 3), surf = new Float32Array(nv * 3);
  const index = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const rgb = new Float32Array(nv * 3), tint = new Float32Array(nv), shadeAt = new Float32Array(nv), col = new THREE.Color();
  let v = 0, o = 0;
  for (const c of list) {
    for (let i = 0; i < c.s.length; i++) {
      const sk = c.s[i], j = v + i;
      const [kasar, logam, pijar, bening] = sk.surf;
      pos.set([c.p[i * 3], c.p[i * 3 + 1], c.p[i * 3 + 2]], j * 3);
      nor.set([c.n[i * 3] * 32767, c.n[i * 3 + 1] * 32767, c.n[i * 3 + 2] * 32767], j * 3);
      surf.set([kilapDari(kasar, logam, bening), pijar, 0], j * 3);
      if (typeof sk.color === 'number') tint[j] = sk.color;
      else { col.set(sk.color); rgb.set([col.r, col.g, col.b], j * 3); }
      shadeAt[j] = ao && !pijar ? ao(c.p[i * 3], c.p[i * 3 + 1], c.p[i * 3 + 2], c.n[i * 3], c.n[i * 3 + 1], c.n[i * 3 + 2]) : 1;
    }
    for (let i = 0; i < c.i.length; i++) index[o + i] = c.i[i] + v;
    if (ao) { // haluskan bintik oklusi lewat simpul tetangga
      const sum = new Float32Array(c.s.length), cnt = new Uint16Array(c.s.length);
      for (let f = 0; f < c.i.length; f += 3) for (let k = 0; k < 3; k++) {
        const a = c.i[f + k];
        sum[a] += shadeAt[v + c.i[f + (k + 1) % 3]] + shadeAt[v + c.i[f + (k + 2) % 3]]; cnt[a] += 2;
      }
      for (let i = 0; i < c.s.length; i++) if (cnt[i] && !c.s[i].surf[2]) shadeAt[v + i] = (shadeAt[v + i] + sum[i] / cnt[i]) / 2;
    }
    o += c.i.length;
    v += c.s.length;
  }
  const attrs = {
    position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(nor, 3, true), aSurf: new THREE.BufferAttribute(surf, 3),
  };
  return { attrs, index: new THREE.BufferAttribute(index, 1), rgb, tint, shadeAt, byColor: new Map(), morph: null };
}

/** Geometri berwarna pemain: posisi dkk dipakai bersama, hanya atribut warna yang baru. Di-cache per warna. */
export function colored(base, color) {
  let g = base.byColor.get(color);
  if (g) return g;
  const pc = new THREE.Color(color), n = base.tint.length, col = new Uint16Array(n * 3);
  const lum = pc.r * 0.2126 + pc.g * 0.7152 + pc.b * 0.0722; // sedikit diredam: cat & kain asli tidak semenyala permen
  pc.r = (pc.r * 0.88 + lum * 0.12) * 0.88; pc.g = (pc.g * 0.88 + lum * 0.12) * 0.88; pc.b = (pc.b * 0.88 + lum * 0.12) * 0.88;
  for (let i = 0; i < n; i++) {
    const k = base.tint[i], a = base.shadeAt[i] * 65535;
    col[i * 3] = Math.min(1, k ? pc.r * k : base.rgb[i * 3]) * a;
    col[i * 3 + 1] = Math.min(1, k ? pc.g * k : base.rgb[i * 3 + 1]) * a;
    col[i * 3 + 2] = Math.min(1, k ? pc.b * k : base.rgb[i * 3 + 2]) * a;
  }
  g = new THREE.BufferGeometry();
  for (const name in base.attrs) g.setAttribute(name, base.attrs[name]);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
  g.setIndex(base.index);
  if (base.morph) { g.morphAttributes.position = [base.morph.position]; g.morphAttributes.normal = [base.morph.normal]; }
  g.computeBoundingSphere();
  base.byColor.set(color, g);
  return g;
}
