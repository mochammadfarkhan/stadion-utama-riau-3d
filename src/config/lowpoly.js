/**
 * Konfigurasi gaya grafis 'kartun' / 'facet' (satu tempat untuk semua faktor; tanpa angka sihir tersebar).
 * Gaya: 'asli' (tanpa perubahan) | 'kartun' (shading halus + color grading + contact shadow) | 'facet' (flat shading bersegi).
 */
export const STYLES = Object.freeze(['asli', 'kartun', 'facet']);

/** Penghematan aktif hanya di mode kamera 3/4 + gaya bukan 'asli' (pandangan dari atas jauh lebih sempit). */
export const LOWPOLY_SAVINGS = Object.freeze({
  lodScale: 0.6,       // radius LOD humanoid, pohon, klaster gedung, detail tanah dikali ini (-40%)
  tileLoadScale: 0.45, // radius muat tile kota 1000 m -> 450 m
  tileLod0Scale: 0.6,
  densityScale: 0.6,   // kepadatan penonton
  shadowMapSize: 1024,
  pixelRatioCap: 1.25,
});

/** Frustum bayangan matahari di mode 3/4 (setengah lebar, m) vs. asli (200 m). */
export const ANGLED_SHADOW_EXTENT = 45;
/** Setengah lebar frustum bayangan di gaya kartun/facet saat kamera orang pertama/ketiga (asli tetap 200 m): bayangan lebih tajam dan murah. */
export const KARTUN_SHADOW_EXTENT = 100;

/**
 * Color grading akhir (gaya kartun & facet). `satKnee`/`satCeil`: pembatas saturasi (HSV, ruang linear): saturasi di atas
 * `satKnee` dikompres halus menuju `satCeil` agar biru jenuh (atap sekre, kaca) tidak meledak.
 * B2 2026-11-29: kontras berporos 0,18 linear dengan clamp menghancurkan kanal tergelap di bayangan (rumput teduh jadi biru
 * jenuh s 0,94; tanpa grading s 0,45) → kontras 1,1 → 1,03 dan saturasi 1,22 → 1,15.
 * Split-toning: sorotan #FFE2B8, bayangan #8A7F96 (B2: ungu-hangat netral; dulu #5A7BA8 biru jenuh); kekuatan dasar x kekuatan per jam (LIGHT_BY_HOUR.split) x pengaturan.
 */
export const GRADING = Object.freeze({
  kartun: Object.freeze({
    saturation: 1.15, contrast: 1.03, highlight: 0xffe2b8, shadow: 0x8a7f96, strength: 0.4, satKnee: 0.7, satCeil: 0.95, vignette: 0.1,
  }),
  facet: Object.freeze({
    saturation: 1.15, contrast: 1.04, highlight: 0xffe2b8, shadow: 0x8a7f96, strength: 0.4, satKnee: 0.7, satCeil: 0.95, vignette: 0.1,
  }),
});

/** Atmosfer: kabut sedikit lebih dekat, hamburan kabut ke arah matahari, matahari lebih rendah, bayangan lembut. */
export const ATMOSPHERE = Object.freeze({
  fogScale: 1.0,
  fogColorMix: 0.75,       // warna kabut tabel jam vs. preset dasar
  sunElevationScale: 0.7,  // elevasi matahari siang x ini (bayangan lebih panjang, cahaya lebih emas)
  shadowRadius: 1.2,       // PCF: tepi tegas (rujukan city-builder); dulu VSM 2.2 = buram
  shadowNormalBias: 0.1,   // kartun/facet: cegah acne bergaris di jalan saat matahari rendah
  scatterPower: 4,         // eksponen dot(viewDir, sunDir)
  skyMie: 0.011,           // Mie langit (halo di sekitar matahari)
  auraBoost: 1.5,          // pengali aura/halo matahari
});

/**
 * Cahaya per jam untuk gaya kartun/facet (diinterpolasi, wrap 24 -> 0). Pengali dikenakan pada preset dasar (sim/dayCycle):
 * sunMul (intensitas matahari/bulan), hemiMul (ambient), expMul (eksposur); warna menggantikan (sunColor, hemiSky, hemiGround)
 * atau dicampur (fogColor). split = kekuatan split-toning; haze = kekuatan hamburan kabut ke matahari (0..1).
 */
export const LIGHT_BY_HOUR = Object.freeze([
  { hour: 0, sunColor: 0x8fa6e6, sunMul: 2.4, hemiSky: 0x5a78c0, hemiGround: 0x38426a, hemiMul: 3.6, fogColor: 0x070d1f, expMul: 0.95, split: 0.45, haze: 0.1 },
  { hour: 5, sunColor: 0xb9b0f0, sunMul: 2.2, hemiSky: 0x7488c8, hemiGround: 0x4a4a68, hemiMul: 2.6, fogColor: 0x2a3560, expMul: 1.1, split: 0.5, haze: 0.3 },
  { hour: 6.5, sunColor: 0xffc890, sunMul: 1.3, hemiSky: 0xa0b4e0, hemiGround: 0xe8c898, hemiMul: 1.5, fogColor: 0xf0c8a4, expMul: 1.05, split: 0.6, haze: 0.8 },
  { hour: 7.5, sunColor: 0xffd9a0, sunMul: 1.45, hemiSky: 0xc8c4d8, hemiGround: 0xf0cf9a, hemiMul: 0.8, fogColor: 0xf3dcc0, expMul: 1.05, split: 0.5, haze: 0.35 },
  { hour: 12, sunColor: 0xfff4e6, sunMul: 1.3, hemiSky: 0xc6c2d6, hemiGround: 0xe0d4a8, hemiMul: 0.75, fogColor: 0xbcdaf6, expMul: 1.05, split: 0.3, haze: 0.15 },
  { hour: 16, sunColor: 0xffcf8a, sunMul: 1.5, hemiSky: 0xc8bcd4, hemiGround: 0xf0c488, hemiMul: 0.75, fogColor: 0xf6d3a2, expMul: 1.05, split: 0.7, haze: 0.5 },
  { hour: 17.5, sunColor: 0xff9d55, sunMul: 1.5, hemiSky: 0x9a8cc4, hemiGround: 0xd8946a, hemiMul: 1.0, fogColor: 0xf0a878, expMul: 1.05, split: 0.85, haze: 0.7 },
  { hour: 18.5, sunColor: 0xff7a50, sunMul: 1.5, hemiSky: 0x7280c4, hemiGround: 0x8a5a70, hemiMul: 1.8, fogColor: 0xc87a8a, expMul: 1.2, split: 0.8, haze: 0.8 },
  { hour: 19.5, sunColor: 0x7f92d6, sunMul: 2.2, hemiSky: 0x5068b0, hemiGround: 0x30365a, hemiMul: 2.5, fogColor: 0x1a2650, expMul: 1.1, split: 0.5, haze: 0.3 },
  { hour: 21, sunColor: 0x8fa6e6, sunMul: 2.4, hemiSky: 0x5a78c0, hemiGround: 0x38426a, hemiMul: 3.6, fogColor: 0x0a1226, expMul: 0.98, split: 0.45, haze: 0.1 },
]);

/** Peredam saturasi malam (styleManager.nightSaturation): hemiMul from → to = 0 → amount. */
export const NIGHT_DESAT = Object.freeze({ from: 1.9, to: 3.6, amount: 0.32 });

/** Bloom halus: setengah resolusi, ambang tinggi (luma HDR linear) -> hanya matahari, kaca, air, lampu. */
export const BLOOM = Object.freeze({ threshold: 1.25, knee: 0.5, intensity: 0.32, scale: 0.5, radius: 1.0 });

/** Efek maket (tilt-shift): blur dua pass setengah resolusi; bobot dari jarak vertikal layar ke tengah. */
export const TILT_SHIFT = Object.freeze({ focus: 0.5, band: 0.2, falloff: 0.28, radius: 1.8, scale: 0.5 });

/** Auto-turun kualitas efek (urutan: tilt-shift -> bloom); histeresis: turun < lowFps selama lowSecs, naik > highFps selama highSecs. */
export const AUTO_QUALITY = Object.freeze({ lowFps: 45, highFps: 58, lowSecs: 3, highSecs: 3, maxHighSecs: 24, smoothing: 1.0, maxLevel: 3 });

/** Contact shadow (blob gelap bundar di bawah pemain & objek). */
/** Penonton tribun disembunyikan bila fokus > hideAt dari pusat stadion (histeresis showAt); selaras regions/stadion/farDetail. */
export const CROWD_FAR = Object.freeze({ hideAt: 650, showAt: 560 });

export const CONTACT_SHADOW = Object.freeze({ max: 192, opacity: 0.5, playerRadius: 1.0, y: 0.09 }); // y di atas kerb 0.08

/** Nama material yang TIDAK di-flat-shade pada gaya 'facet' (kaca/air/kain halus tampak jelek bersegi). */
export const LOWPOLY_EXCLUDE = Object.freeze(['glass', 'kaca', 'water', 'air', 'jendela', 'window', 'sky', 'cloud', 'awan']);
