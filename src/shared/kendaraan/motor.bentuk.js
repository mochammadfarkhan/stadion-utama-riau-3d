// Bentuk dasar motor: potongan geometri {p, n, s (kulit), i} dari loft, pipa, putaran, dsb.
// Dipindah dari bikes.js (GasPol Bareng, semua buatan sendiri). Di sini titik ditulis [x, y, f]: maju = -Z.
import * as THREE from 'three';

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const sgnPow = (v, p) => Math.sign(v) * Math.abs(v) ** p;
export const vec = ([x, y, f]) => new THREE.Vector3(x, y, -f);
export const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
export const UP = new THREE.Vector3(0, 1, 0);

// tingkat detail yang sedang dibangun: 0 low, 1 std, 2 hd
export let Q = 1;
export const setQ = (v) => { Q = v; };
export const pick = (low, std, hd) => (Q === 0 ? low : Q === 1 ? std : hd);

// ---------------------------------------------------------------- kulit (warna + jenis permukaan)
let skinIds = 0;
// color: '#hex' atau angka = warna pemain dikali angka itu. surf = [kasar, logam, menyala, lapisan bening]
export const skin = (color, surf) => ({ id: ++skinIds, color, surf });
const PAINT = [0.26, 0.48, 0, 1], PAINTW = [0.28, 0.12, 0, 1], CHROME = [0.17, 1, 0, 0], ALU = [0.36, 0.85, 0, 0];
const RUBBER = [0.93, 0, 0, 0], PLASTIC = [0.46, 0, 0, 0.3], LEATHER = [0.6, 0, 0, 0], CLOTH = [0.88, 0, 0, 0];
export const K = {
  paint: skin(1, PAINT), paintDk: skin(0.34, PAINT), tailPaint: skin(0.34, [0.55, 0.1, 0, 0.05]),
  white: skin('#f1efe9', PAINTW), black: skin('#15161d', PAINTW),
  plastic: skin('#22242c', PLASTIC), rubber: skin('#141418', RUBBER), tyre: skin('#232329', [0.82, 0, 0, 0]),
  groove: skin('#07070a', RUBBER), wall: skin('#303038', [0.7, 0, 0, 0]),
  chrome: skin('#e8ecf2', CHROME), alu: skin('#bfc5cf', ALU), gun: skin('#5d626f', ALU),
  iron: skin('#30323a', [0.5, 0.55, 0, 0]), engine: skin('#7b808a', [0.45, 0.7, 0, 0]), fin: skin('#9096a0', [0.4, 0.75, 0, 0]),
  gold: skin('#e3ad3a', [0.24, 0.92, 0, 0]), heat: skin('#c2a070', [0.24, 1, 0, 0]),
  leather: skin('#17171d', LEATHER), stitch: skin('#cfc7b4', CLOTH),
  jacket: skin(0.8, [0.78, 0, 0, 0]), jacketDk: skin('#1a1b22', CLOTH), helm: skin(0.9, [0.14, 0.3, 0, 1]), visor: skin('#27406e', [0.04, 1, 0, 1]), reflect: skin('#dfe4ea', [0.22, 0.55, 0.14, 0]),
  pants: skin('#3a4052', CLOTH), armor: skin('#1d1e26', PLASTIC), glove: skin('#1c1c23', [0.5, 0, 0, 0.15]), boot: skin('#1f1f27', [0.56, 0, 0, 0.1]),
  flesh: skin('#c98d63', CLOTH),
  glass: skin('#182845', [0.05, 0.65, 0, 1]), smoke: skin('#304366', [0.06, 0.6, 0, 1]), mirror: skin('#c4dcef', [0.04, 1, 0, 0]),
  lamp: skin('#fff3d2', [0.07, 0.4, 0.7, 1]), amber: skin('#ff9812', [0.2, 0, 0.6, 1]), pilot: skin('#35e08a', [0.3, 0, 0.9, 0]),
  plate: skin('#e9ebee', [0.4, 0, 0, 0.4]), badge: skin('#c9ced6', [0.3, 0.8, 0, 0.3]),
  num: skin('#f4f2ea', [0.35, 0, 0, 0.5]), grille: skin('#1c1e25', [0.55, 0.5, 0, 0]),
  rem: skin('#b0140c', [0.07, 0.4, 0.5, 1]), // lensa lampu rem
};

// ---------------------------------------------------------------- inti geometri
// Potongan: daftar simpul (posisi, normal, uv, kulit) + indeks. Simpul dipecah hanya di batas warna.
export function split(P, N, index, skinOf) {
  const out = { p: [], n: [], s: [], i: [] };
  const seen = new Map();
  for (let f = 0; f < index.length; f += 3) {
    const sk = skinOf(f / 3);
    for (let k = 0; k < 3; k++) {
      const v = index[f + k], key = v * 128 + sk.id;
      let j = seen.get(key);
      if (j === undefined) {
        j = out.s.length;
        seen.set(key, j);
        out.p.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
        out.n.push(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]);
        out.s.push(sk);
      }
      out.i.push(j);
    }
  }
  return out;
}

// geometri bawaan three -> potongan
export function from(geo, sk) {
  const n = geo.attributes.position.count;
  const index = geo.index ? geo.index.array : Array.from({ length: n }, (_, i) => i);
  const out = split(geo.attributes.position.array, geo.attributes.normal.array, index, () => sk);
  geo.dispose();
  return out;
}

// kisi nu x nv; normal luar = d/di x d/dj. paint(i,j) boleh mengganti kulit per petak.
export function grid(nu, nv, at, sk, { wu = false, wv = false, paint } = {}) {
  const P = new Float64Array(nu * nv * 3), N = new Float64Array(nu * nv * 3);
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) P.set(at(i, j), (i * nv + j) * 3);
  const index = [], skins = [];
  const addNormal = (a, b, c) => {
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const v of [a, b, c]) { N[v * 3] += x; N[v * 3 + 1] += y; N[v * 3 + 2] += z; }
  };
  for (let i = 0; i < (wu ? nu : nu - 1); i++) for (let j = 0; j < (wv ? nv : nv - 1); j++) {
    const i1 = (i + 1) % nu, j1 = (j + 1) % nv;
    const a = i * nv + j, b = i1 * nv + j, c = i1 * nv + j1, d = i * nv + j1;
    const s = (paint && paint(i, j)) || sk;
    index.push(a, b, c, a, c, d);
    skins.push(s, s);
    addNormal(a, b, c); addNormal(a, c, d);
  }
  for (let v = 0; v < nu * nv; v++) {
    const l = Math.hypot(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]) || 1;
    N[v * 3] /= l; N[v * 3 + 1] /= l; N[v * 3 + 2] /= l;
  }
  return split(P, N, index, (f) => skins[f]);
}

// cermin kiri/kanan (urutan segitiga ikut dibalik)
export function flip(c) {
  const out = { p: c.p.slice(), n: c.n.slice(), s: c.s, i: c.i.slice() };
  for (let k = 0; k < out.p.length; k += 3) { out.p[k] = -out.p[k]; out.n[k] = -out.n[k]; }
  for (let k = 0; k < out.i.length; k += 3) { const t = out.i[k + 1]; out.i[k + 1] = out.i[k + 2]; out.i[k + 2] = t; }
  return out;
}
// kanan + kiri
export const both = (...chunks) => chunks.flatMap((c) => [c, flip(c)]);

export function catmull(list, steps) {
  const out = [];
  const get = (i) => list[clamp(i, 0, list.length - 1)];
  for (let i = 0; i < list.length - 1; i++) {
    const a = get(i - 1), b = get(i), c = get(i + 1), d = get(i + 2);
    for (let s = 0; s < steps; s++) {
      const t = s / steps, t2 = t * t, t3 = t2 * t;
      out.push(b.map((_, k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3)));
    }
  }
  out.push(list[list.length - 1]);
  return out;
}

// badan membulat dari potongan melintang [f, yTengah, setengahLebar, atas, bawah, x=0]
export function loft(sections, sk, { n = pick(8, 12, 18), steps = pick(1, 2, 3), e = 2.5, paint } = {}) {
  const sorted = sections.map((s) => [s[0], s[1], s[2], s[3], s[4], s[5] || 0]).sort((a, b) => a[0] - b[0]);
  const st = catmull(sorted, steps).map((s) => [s[0], s[1], Math.max(0.003, s[2]), Math.max(0.003, s[3]), Math.max(0.003, s[4]), s[5]]);
  const zero = (s) => [s[0], s[1], 0, 0, 0, s[5]];
  st.unshift(zero(st[0])); st.push(zero(st[st.length - 1])); // tutup ujung
  const painted = sk === K.paint;
  const point = (s, t) => {
    const c = Math.cos(t), sn = Math.sin(t);
    // garis karakter: punggung tajam di bahu panel, cekung tipis di bawahnya (memantulkan cahaya seperti bodi asli)
    const side = Math.asin(clamp(sn, -1, 1));
    const k = painted ? 1 + 0.055 * Math.max(0, 1 - Math.abs(side - 0.55) / 0.42) - 0.035 * Math.max(0, 1 - Math.abs(side + 0.12) / 0.45) : 1;
    return [s[5] + k * s[2] * sgnPow(c, 2 / e), s[1] + (sn > 0 ? s[3] : s[4]) * sgnPow(sn, 2 / e), -s[0]];
  };
  const at = (i) => -(i / n) * Math.PI * 2; // arah putar dibalik supaya normal ke luar
  return skinned(n, st.length, (i, j) => point(st[j], at(i)), sk, paint && ((i, k) => {
    const t = at(i + 0.5) + Math.PI * 2, a = st[k], b = st[k + 1];
    const m = a.map((v, c) => (v + b[c]) / 2), p = point(m, t);
    const chosen = paint({ f: m[0], s: Math.sin(t), c: Math.cos(t), x: p[0], y: p[1] });
    return chosen === K.white ? null : chosen;
  }));
}

// titik di permukaan loft (untuk jahitan jok)
export function onLoft(sections, f, t, e = 2.5, lift = 0.002) {
  const list = [...sections].sort((a, b) => a[0] - b[0]);
  let i = 0;
  while (i < list.length - 2 && list[i + 1][0] < f) i++;
  const a = list[i], b = list[i + 1], k = clamp((f - a[0]) / (b[0] - a[0]), 0, 1);
  const s = [0, 1, 2, 3, 4].map((j) => a[j] + (b[j] - a[j]) * k);
  const c = Math.cos(t), sn = Math.sin(t);
  return [(s[2] + lift) * sgnPow(c, 2 / e), s[1] + (s[3] + lift) * sgnPow(sn, 2 / e), f];
}

// batang/pipa lengkung lewat titik-titik; radius angka atau daftar
export function tube(pts, radius, sk, { n, steps, caps = true, paint } = {}) {
  const thin = !Array.isArray(radius) && radius < 0.011;
  n ??= thin ? pick(3, 3, 4) : pick(4, 6, 8);
  const curve = new THREE.CatmullRomCurve3(pts.map(vec), false, 'centripetal');
  const segs = steps ?? (pts.length === 2 ? 1 : (pts.length - 1) * pick(2, 2, 4));
  const fr = curve.computeFrenetFrames(segs, false);
  const radAt = (u) => {
    if (!Array.isArray(radius)) return radius;
    const k = u * (radius.length - 1), i = Math.min(radius.length - 2, Math.floor(k));
    return radius[i] + (radius[i + 1] - radius[i]) * (k - i);
  };
  const rings = [];
  for (let j = 0; j <= segs; j++) rings.push({ c: curve.getPointAt(j / segs), r: radAt(j / segs), j, u: j / segs });
  if (caps) {
    const a = rings[0], b = rings[rings.length - 1];
    const ta = fr.tangents[0], tb = fr.tangents[segs];
    const bulge = caps === 'round' ? 0.75 : 0;
    if (bulge) {
      rings.unshift({ ...a, c: a.c.clone().addScaledVector(ta, -a.r * 0.6), r: a.r * 0.72 });
      rings.push({ ...b, c: b.c.clone().addScaledVector(tb, b.r * 0.6), r: b.r * 0.72 });
    }
    rings.unshift({ ...a, c: a.c.clone().addScaledVector(ta, -a.r * bulge), r: 0 });
    rings.push({ ...b, c: b.c.clone().addScaledVector(tb, b.r * bulge), r: 0 });
  }
  return grid(n, rings.length, (i, k) => {
    const g = rings[k], a = (i / n) * Math.PI * 2, N = fr.normals[g.j], B = fr.binormals[g.j];
    const c = Math.cos(a) * g.r, s = Math.sin(a) * g.r;
    return [g.c.x + N.x * c + B.x * s, g.c.y + N.y * c + B.y * s, g.c.z + N.z * c + B.z * s];
  }, sk, { wu: true, paint: paint && ((i, k) => paint((rings[k].u + rings[k + 1].u) / 2, i)) });
}

// silinder bertutup rata antara dua titik
export function cyl(a, b, r1, sk, r2 = r1, n = pick(6, 10, 16)) {
  const va = vec(a), dir = vec(b).sub(va), len = dir.length();
  const g = new THREE.CylinderGeometry(r2, r1, len, n);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
  va.addScaledVector(dir, len / 2);
  g.translate(va.x, va.y, va.z);
  return from(g, sk);
}

// benda putar: profil [[jari, tinggi]] berlawanan arah jarum jam, sumbu a -> arah dir
export function lathe(a, dir, profile, sk, { n = pick(8, 14, 22), paint } = {}) {
  const o = vec(a), A = vec(dir).normalize();
  const U = new THREE.Vector3(Math.abs(A.x) > 0.9 ? 0 : 1, Math.abs(A.x) > 0.9 ? 1 : 0, 0).cross(A).normalize();
  const V = A.clone().cross(U);
  return grid(n, profile.length, (i, j) => {
    const t = (i / n) * Math.PI * 2, [r, h] = profile[j], c = Math.cos(t) * r, s = Math.sin(t) * r;
    return [o.x + A.x * h + U.x * c + V.x * s, o.y + A.y * h + U.y * c + V.y * s, o.z + A.z * h + U.z * c + V.z * s];
  }, sk, { wu: true, paint: paint && ((i, j) => paint(j, i)) });
}
export const ring = (c, axis, R, r, sk) => {
  const prof = [], m = R < 0.035 ? 3 : pick(3, 4, 5);
  for (let i = 0; i <= m; i++) { const t = (i / m) * Math.PI * 2; prof.push([R + Math.cos(t) * r, Math.sin(t) * r]); }
  return lathe(c, axis, prof, sk, { n: R < 0.035 ? pick(6, 7, 10) : R < 0.07 ? pick(8, 10, 14) : pick(12, 16, 24) });
};

// gumpalan membulat (e=2 elips, e besar = kotak tumpul). half = [x, y, f]; rx = tunduk/dongak, rz = putar
export function blob(c, half, sk, { e = 2, nu, nv, rx = 0, ry = 0, rz = 0, paint } = {}) {
  const size = Math.max(...half); // benda kecil cukup sedikit segitiga
  nu ??= size < 0.03 ? pick(3, 4, 5) : size < 0.065 ? pick(5, 5, 7) : pick(5, 7, 10);
  nv ??= size < 0.03 ? pick(6, 6, 8) : size < 0.065 ? pick(8, 8, 12) : pick(8, 12, 16);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  const o = vec(c), p = new THREE.Vector3(), pw = 2 / e;
  return grid(nu, nv, (i, j) => {
    const el = (i / (nu - 1) - 0.5) * Math.PI, az = (j / nv) * Math.PI * 2;
    const ce = sgnPow(Math.cos(el), pw);
    p.set(half[0] * ce * sgnPow(Math.cos(az), pw), half[1] * sgnPow(Math.sin(el), pw), half[2] * ce * sgnPow(Math.sin(az), pw)).applyQuaternion(q).add(o);
    return [p.x, p.y, p.z];
  }, sk, { wv: true, paint });
}

// lembaran lengkung bertebal: fn(u,v) -> [x,y,f]
export function panel(fn, nu, nv, th, sk, paint) {
  const P = [], N = [];
  const at = (u, v) => vec(fn(u, v));
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const u = i / (nu - 1), v = j / (nv - 1), h = 0.002;
    const du = at(Math.min(1, u + h), v).sub(at(Math.max(0, u - h), v));
    const dv = at(u, Math.min(1, v + h)).sub(at(u, Math.max(0, v - h)));
    P.push(at(u, v));
    N.push(du.cross(dv).normalize());
  }
  const side = (i, j, s) => { const k = i * nv + j; return [P[k].x + N[k].x * th * s, P[k].y + N[k].y * th * s, P[k].z + N[k].z * th * s]; };
  const pf = paint && ((i, j) => paint((i + 0.5) / (nu - 1), (j + 0.5) / (nv - 1)));
  const out = [
    grid(nu, nv, (i, j) => side(i, j, 0.5), sk, { paint: pf }),
    grid(nu, nv, (i, j) => side(nu - 1 - i, j, -0.5), sk, { paint: pf && ((i, j) => pf(nu - 2 - i, j)) }),
  ];
  const edge = (count, ij) => grid(count, 2, (k, s) => side(...ij(k), s ? -0.5 : 0.5), sk);
  out.push(edge(nu, (k) => [nu - 1 - k, 0]), edge(nu, (k) => [k, nv - 1]), edge(nv, (k) => [0, k]), edge(nv, (k) => [nu - 1, nv - 1 - k]));
  return out;
}

// pelat: siluet samping [[f, y]] ditebalkan selebar w
export function plate(pts, x, w, sk, bevel = 0.008) {
  const shape = new THREE.Shape(pts.map(([f, y]) => new THREE.Vector2(f, y)));
  const depth = Math.max(0.002, w - bevel * 2);
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: Q > 0 && bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: Q, curveSegments: 6 });
  g.translate(0, 0, -depth / 2);
  g.rotateY(Math.PI / 2);
  g.translate(x, 0, 0);
  return from(g, sk);
}

// stiker persegi dari atlas. right & up = vektor [x,y,f] setengah lebar / tinggi
export function decal(c, right, up, sk) {
  const o = vec(c), r = vec(right), u = vec(up), n = r.clone().cross(u).normalize();
  const P = [], N = [];
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const p = o.clone().addScaledVector(r, a).addScaledVector(u, b);
    P.push(p.x, p.y, p.z);
    N.push(n.x, n.y, n.z);
  }
  return split(P, N, [0, 1, 2, 0, 2, 3], () => sk);
}

// stiker di kedua sisi (bukan dicerminkan, supaya tulisannya tidak terbalik). right mengarah ke depan.
export const sideDecals = (c, [rx, ry, rf], [ux, uy, uf], sk) => [decal(c, [rx, ry, rf], [ux, uy, uf], sk), decal([-c[0], c[1], c[2]], [rx, -ry, -rf], [-ux, uy, uf], sk)];

// ---------------------------------------------------------------- permukaan mulus (badan pengendara & bodi)
// kisi nu (keliling, tertutup) x nv (memanjang); sambungan digandakan lalu normalnya disatukan.
export function skinned(nu, nv, at, sk, paint) {
  const P = new Float64Array((nu + 1) * nv * 3), N = new Float64Array((nu + 1) * nv * 3), I = [], skins = [];
  for (let i = 0; i <= nu; i++) for (let j = 0; j < nv; j++) P.set(at(i % nu, j), (i * nv + j) * 3);
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), o = new THREE.Vector3();
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv - 1; j++) {
    const a = i * nv + j, b = a + nv, c = b + 1, d = a + 1;
    for (const [p, q, r] of [[a, b, c], [a, c, d]]) {
      I.push(p, q, r);
      o.fromArray(P, p * 3);
      va.fromArray(P, q * 3).sub(o);
      vb.fromArray(P, r * 3).sub(o);
      va.cross(vb);
      for (const v of [p, q, r]) { N[v * 3] += va.x; N[v * 3 + 1] += va.y; N[v * 3 + 2] += va.z; }
    }
    const s = (paint && paint(i, j)) || sk;
    skins.push(s, s);
  }
  for (let j = 0; j < nv; j++) for (let k = 0; k < 3; k++) { // satukan normal di sambungan
    const s = N[j * 3 + k] + N[(nu * nv + j) * 3 + k];
    N[j * 3 + k] = N[(nu * nv + j) * 3 + k] = s;
  }
  for (let v = 0; v < (nu + 1) * nv; v++) {
    const l = Math.hypot(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]) || 1;
    N[v * 3] /= l; N[v * 3 + 1] /= l; N[v * 3 + 2] /= l;
  }
  return split(P, N, I, (f) => skins[f]);
}

// interpolasi daftar [u, nilai]
function curveAt(list, u) {
  let i = 0;
  while (i < list.length - 2 && list[i + 1][0] < u) i++;
  const [a, va] = list[i], [b, vb] = list[i + 1];
  return va + (vb - va) * smooth(0, 1, (u - a) / (b - a)) * 0.6 + (vb - va) * clamp((u - a) / (b - a), 0, 1) * 0.4;
}

// tungkai mulus lewat titik [x,y,f]; radii [[u, r]]; front = arah acuan sisi depan
// folds [u, lebar, tinggi, frekuensi] = lipatan kain; bumps [u, lebar, tinggi] = pelindung di sisi depan
export function limb(pts, radii, sk, { front, n = pick(7, 10, 14), segs = pick(8, 16, 26), folds = [], bumps = [] } = {}) {
  const curve = new THREE.CatmullRomCurve3(pts.map(vec), false, 'centripetal');
  const ref = vec(front).normalize(), T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3();
  const rings = [];
  for (let j = 0; j <= segs; j++) {
    const u = j / segs;
    curve.getTangentAt(u, T);
    N.copy(ref).addScaledVector(T, -ref.dot(T)).normalize();
    B.crossVectors(T, N);
    rings.push({ c: curve.getPointAt(u), r: curveAt(radii, u), u, N: N.clone(), B: B.clone(), T: T.clone() });
  }
  const a = rings[0], z = rings[rings.length - 1];
  const cap = (g, s, k, rk) => ({ ...g, c: g.c.clone().addScaledVector(g.T, s * g.r * k), r: g.r * rk });
  rings.unshift(cap(a, -1, 0.7, 0.02), cap(a, -1, 0.55, 0.62));
  rings.push(cap(z, 1, 0.35, 0.7), cap(z, 1, 0.4, 0.02));
  return skinned(n, rings.length, (i, j) => {
    const g = rings[j], t = (i / n) * Math.PI * 2 + Math.PI; // t = 0 -> sisi depan
    const th = t - Math.PI, c = Math.cos(th), s = Math.sin(th);
    let r = g.r;
    for (const [u0, w, amp, freq] of folds) {
      const e = Math.exp(-(((g.u - u0) / w) ** 2));
      if (e > 0.02) r += amp * e * Math.sin((g.u - u0) * freq + 1.7 * Math.sin(th * 2 + u0 * 9) + th);
    }
    for (const [u0, w, amp] of bumps) r += amp * Math.exp(-(((g.u - u0) / w) ** 2)) * Math.max(0, c) ** 2;
    return [g.c.x + (g.N.x * c + g.B.x * s) * r, g.c.y + (g.N.y * c + g.B.y * s) * r, g.c.z + (g.N.z * c + g.B.z * s) * r];
  }, sk);
}
