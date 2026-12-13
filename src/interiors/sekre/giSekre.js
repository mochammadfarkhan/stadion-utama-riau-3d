/**
 * GI terbake sekre (R29 B13): irradiansi difus multi-bounce dari grid probe SH L2 bawaan three
 * (LightProbeGridWebGL). Atlas di-bake OFFLINE per kelompok cahaya (tools/bake/sekreGi.mjs → gi.data.js): sorot sore,
 * langit (spot jendela/pintu + warna latar), TL, LED. GI linear terhadap intensitas lampu, jadi saat main atlas
 * dicampur di CPU dengan bobot = intensitas sekarang / intensitas nominal (atlas hanya ±2000 texel: murah), dan dipasang
 * sebagai `texture` grid yang dibaca otomatis oleh semua bahan PBR di scene (USE_LIGHT_PROBES_GRID).
 * Hemisfer & env tidak ikut di-bake: itu ambien langit murah yang tetap real-time. Rendah (fx mati): grid dilepas dari
 * scene, bahan tidak membaca probe sama sekali.
 */
import { ClampToEdgeWrapping, DataUtils, Data3DTexture, HalfFloatType, LinearFilter, RGBAFormat } from 'three';
import { LightProbeGridWebGL } from 'three/addons/lighting/LightProbeGridWebGL.js';
import { ROOM } from './data.js';
import { GI_GRUP } from './lighting.js';
import { GI_DATA } from './gi.data.js';

const INSET = 0.35; // probe tidak menempel dinding/lantai/plafon (kubus dari dalam dinding = gelap)
/** Kisi probe: tengah ruang utama, 7×5×7 (jarak ±0,85 m). Atlas = 7 sub-volume SH ditumpuk sepanjang Z berpadding. */
export const GI_GRID = Object.freeze({
  pusat: Object.freeze([0, ROOM.h / 2, 0]),
  ukuran: Object.freeze([ROOM.w - 2 * INSET, ROOM.h - 2 * INSET, ROOM.d - 2 * INSET]),
  resolusi: Object.freeze([7, 5, 7]),
});
/**
 * Penguat artistik GI per kelompok [INFERENSI]; 1 = fisik murni dari bake. Gain 1 untuk sorot sore membuat ruang terlalu
 * terang-krem (kontras berkas sinar hilang), jadi sore diturunkan; LED dinaikkan agar semburat ungunya terbaca.
 */
export const GI_GAIN = Object.freeze({ sore: 0.55, langit: 0.8, tl: 0.7, led: 1.2 });

/** Kedalaman atlas: 7 sub-volume × (nz + 2 padding). */
export const giKedalaman = (nz = GI_GRID.resolusi[2]) => 7 * (nz + 2);
/** Jumlah float RGBA satu atlas. */
export const giPanjang = (r = GI_GRID.resolusi) => r[0] * r[1] * giKedalaman(r[2]) * 4;

/** base64 (Uint16 little-endian) → Float32Array; null bila panjang tak cocok. Murni. */
export function dekodeAtlas(b64, panjang = giPanjang()) {
  if (typeof b64 !== 'string' || !b64) return null;
  const bin = atob(b64);
  if (bin.length !== panjang * 2) return null;
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) u8[i] = bin.charCodeAt(i);
  const half = new Uint16Array(u8.buffer);
  const out = new Float32Array(panjang);
  for (let i = 0; i < panjang; i += 1) out[i] = DataUtils.fromHalfFloat(half[i]);
  return out;
}

/** out = Σ bobot[g] × atlas[g] (Float32); bobot sudah termasuk gain. Atlas yang bobotnya ≈ 0 dilewati. Murni. */
export function campurAtlas(out, atlas, bobot) {
  out.fill(0);
  for (const g of GI_GRUP) {
    const a = atlas[g];
    const w = Number.isFinite(bobot?.[g]) ? bobot[g] : 0;
    if (!a || !(w > 0.0005)) continue;
    for (let i = 0; i < out.length; i += 1) out[i] += a[i] * w;
  }
  return out;
}

const NOOP = Object.freeze({ aktif: false, update() {}, dispose() {} });

/** @param {{scene: import('three').Scene}} opts */
export function createGiSekre({ scene }) {
  const atlas = {};
  let ada = false;
  for (const g of GI_GRUP) {
    const a = dekodeAtlas(GI_DATA.grup?.[g]);
    if (a) { atlas[g] = a; ada = true; }
  }
  if (!ada) return NOOP; // belum ada data bake (atau data rusak): sekre tetap jalan tanpa GI
  const [nx, ny, nz] = GI_GRID.resolusi;
  const half = new Uint16Array(giPanjang());
  const mix = new Float32Array(giPanjang());
  const tex = new Data3DTexture(half, nx, ny, giKedalaman(nz));
  tex.format = RGBAFormat;
  tex.type = HalfFloatType;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.wrapR = ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.name = 'sekre:gi-atlas';
  const grid = new LightProbeGridWebGL(...GI_GRID.ukuran, ...GI_GRID.resolusi);
  grid.name = 'gi-sekre';
  grid.position.set(...GI_GRID.pusat);
  grid.updateBoundingBox();
  grid.texture = tex; // dibaca renderer: grid.texture + boundingBox + resolution (tidak pernah di-bake saat main)
  let terpasang = false;
  let kunci = -1;
  const efektif = {};
  return {
    aktif: true,
    /**
     * @param {boolean} aktif
     * @param {{sore:number,langit:number,tl:number,led:number}} bobot intensitas lampu sekarang / nominal (0..1)
     * @param {number} [gain] pengali tambahan di atas GI_GAIN (alat bidik/uji)
     */
    update(aktif, bobot, gain = 1) {
      if (aktif !== terpasang) {
        if (aktif) scene.add(grid);
        else scene.remove(grid);
        terpasang = aktif;
        kunci = -1;
      }
      if (!aktif) return;
      let k = 0;
      for (const g of GI_GRUP) {
        efektif[g] = Math.min(1, Math.max(0, bobot?.[g] ?? 0)) * GI_GAIN[g] * gain;
        k = k * 1021 + Math.round(efektif[g] * 128);
      }
      if (k === kunci) return; // bobot efektif (dikuantisasi 1/128) tidak berubah: atlas tetap
      kunci = k;
      campurAtlas(mix, atlas, efektif);
      for (let i = 0; i < mix.length; i += 1) half[i] = DataUtils.toHalfFloat(Math.min(65000, mix[i]));
      tex.needsUpdate = true;
    },
    dispose() {
      if (terpasang) scene.remove(grid);
      terpasang = false;
      tex.dispose();
      grid.dispose();
    },
  };
}
