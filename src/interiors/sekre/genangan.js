/**
 * Genangan lantai sekre (R29 Jalur B11) [INFERENSI: sekre asli tak punya data genangan; ini pemanis suasana]:
 * - 'atap'  : bocor atap di tengah ruang (noda coklat di plafon tepat di atasnya, permukaan.js), riak tetesan;
 * - 'ac'    : tetesan air kondensasi di bawah AC split (alas unit x 2,89 · z 1,3), riak tetesan;
 * - 'jejak-*': telapak basah dari pintu ke dalam, HANYA saat hujan.
 * Tiap genangan = lingkaran bertepi tak beraturan (noise) di xz ruang. Efeknya di shader lantai (lewat pantulan.js
 * pasang): ubin lebih gelap, roughness ≈ 0 (cermin → pantulan lantai dari pantulan.js tampak tajam), nat terisi air,
 * bibir lembap melebar, bintik cahaya langsung diredam, riak menggeser titik pantul. Radius mengikuti kebasahan ruang
 * (`basah` 0..1 dari hujan, room.js): `dasar` = fraksi radius saat kering (0 = hanya muncul bila hujan).
 * Hanya saat efek interior aktif (Sedang/Tinggi). Data murni + penyusun uniform diuji di tests/sekreGenangan.test.js.
 */
import * as THREE from 'three';

export const GEN_N = 8;
const freeze = Object.freeze;
/** x, z ruang-lokal (m, +x = timur = kiri layar saat menghadap ke dalam); r = radius penuh (m). */
export const GENANGAN = freeze([
  freeze({ id: 'atap', x: 1.45, z: -0.2, r: 0.95, dasar: 0.75, tetes: true }),
  freeze({ id: 'ac', x: 2.4, z: 1.35, r: 0.34, dasar: 0.8, tetes: true }),
  freeze({ id: 'jejak-1', x: 0.2, z: -2.3, r: 0.4, dasar: 0, tetes: false }),
  freeze({ id: 'jejak-2', x: 0.45, z: -1.85, r: 0.22, dasar: 0, tetes: false }),
  freeze({ id: 'jejak-3', x: 0.2, z: -1.2, r: 0.18, dasar: 0, tetes: false }),
  freeze({ id: 'jejak-4', x: 0.5, z: -0.6, r: 0.14, dasar: 0, tetes: false }),
  freeze({ id: 'jejak-5', x: 0.35, z: -0.1, r: 0.1, dasar: 0, tetes: false }),
]);
/** Pusat bocor atap (noda plafon di atasnya). */
export const BOCOR_ATAP = freeze([GENANGAN[0].x, GENANGAN[0].z]);

const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Skala radius 0..1: dasar saat kering, penuh saat basah (hujan). Murni. */
export function skalaGenangan(g, basah) {
  return g.dasar + (1 - g.dasar) * smooth(0.05, 0.9, basah);
}

/**
 * Isi `out` (GEN_N Vector4: x, z, radius efektif, tetes 0/1) dari data + kebasahan. aktif = false → semua nol.
 * @param {number} basah 0..1
 */
export function isiGenangan(out, basah, aktif = true) {
  for (let i = 0; i < GEN_N; i += 1) {
    const g = aktif ? GENANGAN[i] : undefined;
    if (g) out[i].set(g.x, g.z, g.r * skalaGenangan(g, basah), g.tetes ? 1 : 0);
    else out[i].set(0, 0, 0, 0);
  }
  return out;
}

const PARS = /* glsl */`
#define GEN_N ${GEN_N}
uniform vec4 uGenangan[GEN_N];
uniform float uGenanganT;
float genHash(vec2 p) { p = fract(p * vec2(0.3183099, 0.3678794) + 0.11); p *= 17.0; return fract(p.x * p.y * (p.x + p.y)); }
float genNoise(vec2 x) {
  vec2 i = floor(x); vec2 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(genHash(i), genHash(i + vec2(1.0, 0.0)), f.x), mix(genHash(i + vec2(0.0, 1.0)), genHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// inti = air menggenang, gelap = inti × kedalaman (genangan kecil lebih tipis), lembap = bibir basah sekitarnya,
// tepi = cincin kotoran tipis di batas air,
// cincin = puncak riak tetesan (menggelapkan sedikit), riak = pergeseran titik pantul oleh riak tetesan (m, bidang xz)
void genangan(vec2 xz, out float inti, out float gelap, out float lembap, out float tepi, out float cincin, out vec2 riak) {
  inti = 0.0;
  gelap = 0.0;
  lembap = 0.0;
  tepi = 0.0;
  cincin = 0.0;
  riak = vec2(0.0);
  for (int i = 0; i < GEN_N; i += 1) {
    vec4 g = uGenangan[i];
    vec2 d = xz - g.xy;
    float jarak = length(d);
    if (g.z < 0.01 || jarak > g.z * 2.2) continue;
    // bentuk lonjong berarah acak per genangan + tepi bergelombang (frekuensi mengikuti ukuran)
    float sudut = 6.2832 * genHash(g.xy * 3.7);
    vec2 arah = vec2(cos(sudut), sin(sudut));
    vec2 lonjong = vec2(dot(d, arah) * 0.78, dot(d, vec2(-arah.y, arah.x)) * 1.2);
    float n = 0.6 * genNoise(xz * (2.2 / g.z) + g.xy * 5.0) + 0.25 * genNoise(xz * (6.5 / g.z) + g.yx * 3.0);
    float u = length(lonjong) * (0.8 + 0.55 * n) / g.z; // 0 pusat, 1 tepi air
    float ini = 1.0 - smoothstep(0.9, 1.0, u);
    inti = max(inti, ini);
    gelap = max(gelap, ini * clamp(g.z / 0.45, 0.4, 1.0)); // genangan kecil dangkal: lebih tipis gelapnya
    lembap = max(lembap, 1.0 - smoothstep(1.0, 1.55, u));
    tepi = max(tepi, smoothstep(0.7, 0.93, u) * (1.0 - smoothstep(0.95, 1.03, u)));
    if (g.w > 0.5) {
      float fase = fract(uGenanganT * 0.55 + genHash(g.xy));
      float x = (jarak - fase * g.z * 0.9) * 20.0;
      riak += (d / max(jarak, 0.001)) * (-x * exp(-x * x)) * (1.0 - fase) * ini * 0.08;
      cincin = max(cincin, exp(-x * x) * (1.0 - fase) * ini);
    }
  }
}
`;

/** Dipasang sebelum lights_physical_fragment (gnDatar, gnInti, gnRiak sudah dideklarasikan pantulan.js). */
const BASAH = /* glsl */`
{
  float inti, gelap, lembap, tepi, cincin;
  vec2 riak;
  genangan(vPantulW.xz, inti, gelap, lembap, tepi, cincin, riak);
  lembap *= gnDatar;
  gnInti = inti * gnDatar;
  gnRiak = riak * gnDatar;
  diffuseColor.rgb *= mix(1.0, 0.8, lembap) * mix(vec3(1.0), vec3(0.36, 0.38, 0.40), gelap * gnDatar) * (1.0 - 0.4 * tepi * gnDatar) * (1.0 - 0.3 * cincin * gnDatar); // air kotor: gelap, sedikit kelabu-biru
  roughnessFactor = mix(roughnessFactor, 0.14, lembap * 0.5);
  roughnessFactor = mix(roughnessFactor, 0.02, gnInti);
}
`;

/** Pengendali: uniform bersama + pembaruan per frame. */
export function createGenangan() {
  const slot = Array.from({ length: GEN_N }, () => new THREE.Vector4());
  const uniforms = { uGenangan: { value: slot }, uGenanganT: { value: 0 } };
  isiGenangan(slot, 0, false);
  return {
    uniforms,
    glslPars: PARS,
    glslBasah: BASAH,
    /** Tiap frame (fase world): aktif = efek interior, basah = kebasahan ruang 0..1, dt detik. */
    update(aktif, basah, dt) {
      uniforms.uGenanganT.value = (uniforms.uGenanganT.value + (Number.isFinite(dt) ? Math.max(0, dt) : 0)) % 1000;
      isiGenangan(slot, clamp01(basah), Boolean(aktif));
    },
  };
}
