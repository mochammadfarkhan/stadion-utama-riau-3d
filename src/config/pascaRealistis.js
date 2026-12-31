/** Angka pasca-proses mode realistis (preset Tinggi) — core/postprocessing/RealistisPass.js. Tanpa three. */

/** AO skala pejalan kaki + bayangan kontak (setengah resolusi). */
export const AO_REALISTIS = Object.freeze({
  skala: 0.5,
  sampel: 11,
  radius: 0.9,          // m
  intensitas: 1.9,
  bias: 0.012,          // tan sudut minimum (bidang datar tidak menggelap)
  pudarMulai: 28,       // m
  pudarAkhir: 70,
  kuat: 0.92,           // campuran akhir
  lindungiTerang: 0.45, // pengurangan AO pada sorotan matahari
  langkahKontak: 10,
  panjangKontak: 0.5,   // m
  kuatKontak: 0.5,
});

/** Pantulan lantai basah (SSR), hanya saat hujan. */
export const PANTULAN = Object.freeze({
  skala: 0.5,
  langkah: 34,
  biner: 5,
  jangkauan: 60,        // m: lantai lebih jauh tidak memantul
  basahPenuh: 0.45,     // intensitas hujan saat pantulan sudah penuh (maks Weather 0,7)
});

/** Berkas matahari ruang layar (seperempat resolusi), hanya bila matahari di depan kamera. */
export const SINAR = Object.freeze({
  skala: 0.25,
  sampel: 28,
  kuat: 0.4,
  jangkauan: 0.9,       // seberapa jauh berkas ditarik ke arah matahari (0..1)
});
