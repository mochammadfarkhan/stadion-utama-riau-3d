/**
 * Tampilan pasca-proses sekre (R29 Jalur B), murni: preset grading interior terpisah dari luar ruangan — sorotan hangat
 * (TL putih-kuning malam, sinar sore oranye), bayangan sejuk-biru, kontras sedikit naik, vinyet halus — plus AO
 * kontak (CityAoPass skala ruang), bloom bersorotan rendah (tabung TL, layar, LED, pintu terang) dan garis tepi lembut.
 * fx = false (preset Rendah / setelan graphics.efekInterior mati): hanya grading (satu pass murah), tanpa AO/bloom.
 * Dikonsumsi App.setInteriorLook lewat ctx.setLook (lighting.update).
 */

import { ROOM } from './data.js';

const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/** Campur dua warna hex sRGB per kanal (murni). */
export function mixHex(a, b, t) {
  const k = clamp01(t);
  let out = 0;
  for (const s of [16, 8, 0]) {
    const ca = (a >> s) & 255;
    const cb = (b >> s) & 255;
    out |= Math.round(ca + (cb - ca) * k) << s;
  }
  return out;
}

export const SEKRE_GRADE = Object.freeze({
  siang: Object.freeze({ highlight: 0xffd6a0, shadow: 0xb4c0d8, strength: 1, saturation: 1.12, contrast: 1.12 }),
  sore: Object.freeze({ highlight: 0xffbc7c, shadow: 0x8ea6d8, strength: 0.8, saturation: 1.1, contrast: 1.15 }),
  malam: Object.freeze({ highlight: 0xffd8a8, shadow: 0xa9aed0, strength: 0.7, saturation: 1.08, contrast: 1.12 }),
  vignette: 0.32,
});

export const SEKRE_AO = Object.freeze({
  radius: 0.35, intensity: 1.6, power: 1.5, bias: 0.004, strength: 0.45, tint: 0x4a3a40, samples: 16,
  minPx: 3, maxPx: 72, fadeStart: 9, fadeEnd: 16, blurDepth: 0.05,
});

/** Ambang bloom di atas dinding putih yang disinari (teks papan tetap tajam), di bawah tabung TL/layar/LED. */
export const SEKRE_BLOOM = Object.freeze({ threshold: 1.05, intensity: 0.55, intensityMalam: 0.8 });

export const SEKRE_OUTLINE = Object.freeze({ color: 0x2a1f24, intensity: 0.35, fadeStart: 5, fadeEnd: 10 });

/**
 * Berkas sinar volumetrik (BerkasSinarPass, R29 B12): kotak udara ruang utama, kepadatan debu (1/m) dan anisotropi
 * fase Henyey-Greenstein (0 = rata, 1 = hanya maju). Kekuatan sebenarnya datang dari lampu (sorot sore / matahari
 * jendela) yang dibaca pass dari peta bayangannya; hujan menambah uap di udara.
 */
export const SEKRE_BERKAS = Object.freeze({
  kepadatan: 1.4, gain: 1, g: 0.5,
  kotak: Object.freeze({ min: Object.freeze([-ROOM.w / 2, 0, -ROOM.d / 2]), max: Object.freeze([ROOM.w / 2, ROOM.h, ROOM.d / 2]) }),
});

/**
 * @param {{day:number, sore:number, tl:number, rain?:number, fx?:boolean}} s day 0..1 (terang langit), sore 0..1,
 *   tl 0..1 (tingkat lampu TL), rain 0..1
 */
export function sekreLook({ day, sore, tl, rain = 0, fx = true }) {
  const d = clamp01(day);
  const so = clamp01(sore);
  const night = 1 - d;
  const { siang, malam } = SEKRE_GRADE;
  const base = (k) => siang[k] + (malam[k] - siang[k]) * night;
  const hl = mixHex(mixHex(siang.highlight, malam.highlight, night), SEKRE_GRADE.sore.highlight, so);
  const sh = mixHex(mixHex(siang.shadow, malam.shadow, night), SEKRE_GRADE.sore.shadow, so);
  const wet = clamp01(rain);
  const grading = {
    saturation: (base('saturation') + (SEKRE_GRADE.sore.saturation - base('saturation')) * so) * (1 - 0.12 * wet),
    contrast: base('contrast') + (SEKRE_GRADE.sore.contrast - base('contrast')) * so,
    strength: (base('strength') + (SEKRE_GRADE.sore.strength - base('strength')) * so) * (1 - 0.3 * wet),
    highlight: hl,
    shadow: sh,
    satKnee: 0.6,
    satCeil: 0.88,
    vignette: SEKRE_GRADE.vignette,
  };
  if (!fx) return { grading, bloom: null, ao: null, outline: SEKRE_OUTLINE, berkas: null };
  const glow = SEKRE_BLOOM.intensity + (SEKRE_BLOOM.intensityMalam - SEKRE_BLOOM.intensity) * Math.max(night, clamp01(tl) * 0.5);
  const berkas = { ...SEKRE_BERKAS, kepadatan: SEKRE_BERKAS.kepadatan * (1 + 0.6 * wet) }; // objek baru: lighting.update menambah waktu + lampu
  return { grading, bloom: { threshold: SEKRE_BLOOM.threshold, intensity: glow }, ao: SEKRE_AO, outline: SEKRE_OUTLINE, berkas };
}
