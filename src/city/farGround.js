/**
 * Guna lahan peta tanah kota jauh di KLIEN (arah seni B1 2026-11-29): ground.webp hasil bake hampir seluruhnya satu hijau
 * (#69933a) sehingga dari kamera Kota terbaca karpet zaitun tanpa hierarki. Tanpa bake ulang, shader mengklasifikasi tiap
 * texel lalu mewarnai ulang:
 *  - kota: rata-rata kasar peta (mip 5 ≈ 500 m) yang kehilangan saturasi karena rapatnya garis jalan abu, atau peta kerapatan
 *    bangunan (glow.webp, sel jauh) → tanah krem-abu hangat (paving/kampung padat), garis jalan jadi aspal gelap, rumput tetap hijau;
 *  - air: piksel biru → biru-toska cerah (sungai Siak terbaca);
 *  - vegetasi pinggiran: bercak hijau-kuning vs hijau tua (±20%) dari noise berskala ±700 m dan ±200 m (sawah/kebun vs hutan).
 * Kota memudar saat kamera dekat (< ±1,8 km): perlu `vGroundP` dari applyGroundDetail (dipasang lebih dulu di material yang sama).
 * `farGroundWeights` = cermin JS klasifikasi GLSL (murni, dites; tanpa faktor jarak).
 */
import * as THREE from 'three';
import { FACADE_UNIFORMS } from './facade.js';

const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const sat = (c) => { const mx = Math.max(...c); return mx > 1e-4 ? (mx - Math.min(...c)) / mx : 0; };
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** Ambang klasifikasi (warna linear). */
export const FAR_GROUND = Object.freeze({
  urbanSat: Object.freeze([0.52, 0.72]),   // saturasi rata-rata kasar: < 0,52 = kota penuh (pusat ±0,53), > 0,72 = hijau; kawasan stadion ±0,63 = setengah
  riverBR: Object.freeze([1.1, 1.5]),      // rata-rata kebiruan (b/r) = tepi air, bukan kota
  density: Object.freeze([0.012, 0.05]),   // glow.webp (0..±0,14): p70 ≈ 0,012, p90 ≈ 0,047
  waterBG: Object.freeze([1.3, 1.7]),      // piksel: b/g air ±1,9; jalan abu ±1,1
  streetSat: Object.freeze([0.15, 0.35]),  // piksel abu (jalan) bersaturasi rendah
  parkLum: Object.freeze([0.29, 0.33]),    // hijau terang (rumput/taman) vs hijau dasar ±0,24
});

/**
 * Bobot klasifikasi satu texel (cermin GLSL).
 * @param {number[]} c warna texel (linear)
 * @param {number[]} blur warna rata-rata kasar di sekitarnya (linear)
 * @param {number} density nilai peta kerapatan (0..1)
 * @returns {{urban:number, water:number, street:number, park:number}}
 */
export function farGroundWeights(c, blur, density) {
  const F = FAR_GROUND;
  let urban = Math.min(1, Math.max(0, (F.urbanSat[1] - sat(blur)) / (F.urbanSat[1] - F.urbanSat[0])));
  urban *= 1 - sstep(F.riverBR[0], F.riverBR[1], blur[2] / Math.max(blur[0], 1e-4));
  urban = Math.max(urban, sstep(F.density[0], F.density[1], density));
  const water = sstep(F.waterBG[0], F.waterBG[1], c[2] / Math.max(c[1], 1e-4));
  const street = (1 - sstep(F.streetSat[0], F.streetSat[1], sat(c))) * (1 - water);
  const green = c[1] > c[0] * 1.15 && c[1] > c[2] * 1.2 ? 1 : 0;
  const park = green * sstep(F.parkLum[0], F.parkLum[1], lum(c));
  return { urban, water, street, park };
}

const f = (x) => x.toFixed(3);
const F = FAR_GROUND;
const DECL = [
  'uniform sampler2D uDensityMap;',
  'uniform float uFgNight;',
  'float fgHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }',
  'float fgNoise(vec2 p) {',
  '  vec2 i = floor(p); vec2 t = fract(p); t = t * t * (3.0 - 2.0 * t);',
  '  return mix(mix(fgHash(i), fgHash(i + vec2(1.0, 0.0)), t.x), mix(fgHash(i + vec2(0.0, 1.0)), fgHash(i + vec2(1.0, 1.0)), t.x), t.y);',
  '}',
  'float fgSat(vec3 c) { float mx = max(c.r, max(c.g, c.b)); return mx > 1e-4 ? (mx - min(c.r, min(c.g, c.b))) / mx : 0.0; }',
].join('\n');

/** Warna sasaran (linear). Kota: abu-krem terang (≈ sRGB #b7b7ab; grading Kota menghangatkannya); aspal ≈ #5e5f63; air ≈ #3f9cc6. */
const BODY = [
  'vec3 fgC = diffuseColor.rgb;',
  'vec3 fgB = textureLod(map, vMapUv, 5.0).rgb;',
  `float fgUrban = clamp((${f(F.urbanSat[1])} - fgSat(fgB)) / ${f(F.urbanSat[1] - F.urbanSat[0])}, 0.0, 1.0);`,
  `fgUrban *= 1.0 - smoothstep(${f(F.riverBR[0])}, ${f(F.riverBR[1])}, fgB.b / max(fgB.r, 1e-4));`,
  `fgUrban = max(fgUrban, smoothstep(${f(F.density[0])}, ${f(F.density[1])}, texture2D(uDensityMap, vMapUv).r));`,
  // kamera dekat (zoom Kota ≤ ±1,4): tile & pohon sudah memberi rincian kota → tanah tetap hijau (taman stadion tidak jadi lumpur)
  'fgUrban *= smoothstep(1800.0, 4500.0, distance(vGroundP, cameraPosition));',
  `float fgWater = smoothstep(${f(F.waterBG[0])}, ${f(F.waterBG[1])}, fgC.b / max(fgC.g, 1e-4));`,
  `float fgStreet = (1.0 - smoothstep(${f(F.streetSat[0])}, ${f(F.streetSat[1])}, fgSat(fgC))) * (1.0 - fgWater);`,
  'float fgGreen = step(fgC.r * 1.15, fgC.g) * step(fgC.b * 1.2, fgC.g);',
  `float fgPark = fgGreen * smoothstep(${f(F.parkLum[0])}, ${f(F.parkLum[1])}, dot(fgC, vec3(0.2126, 0.7152, 0.0722)));`,
  'float fgN = fgNoise(vMapUv * 45.0) * 0.6 + fgNoise(vMapUv * 160.0) * 0.4;',
  // pinggiran: bercak sawah/kebun hijau-kuning vs hutan hijau tua (hue tetap dari peta, pengali ±20%)
  'vec3 fgVeg = fgC * mix(vec3(0.78, 0.9, 0.86), vec3(1.22, 1.1, 0.82), smoothstep(0.32, 0.68, fgN));',
  // kota: krem-abu hangat bervariasi per blok; garis jalan jadi aspal gelap; taman tetap hijau (dicerahkan)
  'vec3 fgCity = vec3(0.47, 0.47, 0.41) * (0.86 + 0.28 * fgNoise(vMapUv * 520.0)) * (1.0 - 0.45 * uFgNight);',
  'fgCity = mix(fgCity, vec3(0.11, 0.115, 0.125), fgStreet);',
  'fgCity = mix(fgCity, fgC * vec3(1.05, 1.12, 0.95), fgPark);',
  // kantong hijau (kebun/pekarangan ±100 m) tetap tersisa di dalam kota: kota rimbun, bukan gurun paving
  'float fgPocket = smoothstep(0.38, 0.62, fgNoise(vMapUv * 300.0 + 17.0));',
  'vec3 fgOut = mix(fgVeg, fgCity, fgUrban * mix(0.88, 0.35, fgPocket));',
  'fgOut = mix(fgOut, vec3(0.05, 0.33, 0.56) * (0.9 + 0.2 * fgN), fgWater);',
  'diffuseColor.rgb = fgOut;',
].join('\n');

/** Sisipkan klasifikasi + pewarnaan ulang sesudah color_fragment (murni; dites tanpa WebGL). */
export function patchFarGroundSource(shader) {
  return {
    fragmentShader: shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${DECL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${BODY}`),
  };
}

let neutral = null;
/** Peta kerapatan nol 1×1 (tanpa glow.webp: kota hanya dari rata-rata peta). */
const zeroTex = () => {
  if (neutral) return neutral;
  neutral = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  neutral.needsUpdate = true;
  return neutral;
};

/**
 * Pasang pewarnaan guna lahan pada material tanah jauh (harus ber-`map` = ground.webp; berantai dengan onBeforeCompile lama).
 * @param {import('three').Material} material
 * @param {{densityMap?: import('three').Texture|null}} [opts] glow.webp (kerapatan bangunan); null = hanya dari peta
 */
export function applyFarGround(material, { densityMap = null } = {}) {
  const prev = material.onBeforeCompile;
  const prevKey = Object.hasOwn(material, 'customProgramCacheKey') ? `${material.customProgramCacheKey()}|` : '';
  const uniform = { value: densityMap ?? zeroTex() };
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    shader.uniforms.uDensityMap = uniform;
    shader.uniforms.uFgNight = FACADE_UNIFORMS.uNight; // malam: tanah kota diredupkan agar lampu/jendela menonjol
    shader.fragmentShader = patchFarGroundSource(shader).fragmentShader;
  };
  material.customProgramCacheKey = () => `${prevKey}far-ground-v3`;
  material.needsUpdate = true;
  return material;
}
