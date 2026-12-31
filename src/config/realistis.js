/**
 * Konfigurasi atmosfer mode realistis (preset Tinggi). Bentuk tabel sama dengan LIGHT_BY_HOUR (dipakai lightByHour lewat
 * argumen) plus warna langit: zenith, sunGlow (halo/senja), cloudLit/cloudGain (sisi terang awan), cloudAmb (sisi teduh),
 * envMul (pengali env map). fogColor = warna horizon langit sekaligus kabut (tanpa garis batas).
 */
export const LIGHT_REALISTIS = Object.freeze([
  { hour: 0, sunColor: 0x9fb4e0, sunMul: 1.9, hemiSky: 0x52699c, hemiGround: 0x2c2c34, hemiMul: 2.6, fogColor: 0x111a2e, expMul: 1.0, split: 0.4, haze: 0.05, envMul: 1.0,
    zenith: 0x02040c, sunGlow: 0x000000, cloudLit: 0x26304a, cloudAmb: 0x0c1120, cloudGain: 1.0 },
  { hour: 5, sunColor: 0xb4b4e8, sunMul: 1.8, hemiSky: 0x6b7cb0, hemiGround: 0x40404e, hemiMul: 2.0, fogColor: 0x3a4568, expMul: 1.05, split: 0.4, haze: 0.2, envMul: 1.0,
    zenith: 0x101c42, sunGlow: 0x6a4060, cloudLit: 0x6a6488, cloudAmb: 0x2a3050, cloudGain: 1.0 },
  { hour: 6.5, sunColor: 0xffc08a, sunMul: 1.35, hemiSky: 0x93aede, hemiGround: 0x7a6a58, hemiMul: 1.0, fogColor: 0xc9bcb8, expMul: 1.02, split: 0.45, haze: 0.8, envMul: 1.0,
    zenith: 0x3563a8, sunGlow: 0xffa45c, cloudLit: 0xffcca0, cloudAmb: 0x76829e, cloudGain: 1.25 },
  { hour: 8, sunColor: 0xffe6c4, sunMul: 1.4, hemiSky: 0x9fc0f0, hemiGround: 0x8a7c66, hemiMul: 0.66, fogColor: 0xaccbee, expMul: 0.98, split: 0.3, haze: 0.3, envMul: 1.0,
    zenith: 0x0a50c4, sunGlow: 0xffe2b8, cloudLit: 0xfff1dc, cloudAmb: 0x93a9cc, cloudGain: 1.7 },
  { hour: 12, sunColor: 0xfff5e8, sunMul: 1.28, hemiSky: 0xa4c6f8, hemiGround: 0x8c806a, hemiMul: 0.62, fogColor: 0xa4c8f0, expMul: 0.95, split: 0.22, haze: 0.15, envMul: 1.0,
    zenith: 0x0340bc, sunGlow: 0xfff0d8, cloudLit: 0xfffaf2, cloudAmb: 0x95abd0, cloudGain: 1.8 },
  { hour: 15.5, sunColor: 0xffe4bc, sunMul: 1.4, hemiSky: 0x9cbcee, hemiGround: 0x8c7a62, hemiMul: 0.62, fogColor: 0xaec4de, expMul: 0.97, split: 0.35, haze: 0.4, envMul: 1.0,
    zenith: 0x0646b6, sunGlow: 0xffd9a0, cloudLit: 0xffedd2, cloudAmb: 0x8c9ec2, cloudGain: 1.75 },
  { hour: 17, sunColor: 0xffcc94, sunMul: 2.0, hemiSky: 0x98b4cc, hemiGround: 0x6e6a58, hemiMul: 0.82, fogColor: 0xb4bcc8, expMul: 1.14, split: 0.4, haze: 0.75, envMul: 0.75,
    zenith: 0x1250ac, sunGlow: 0xffa640, cloudLit: 0xffca8a, cloudAmb: 0x7688aa, cloudGain: 1.6 },
  { hour: 18.2, sunColor: 0xffbe86, sunMul: 2.2, hemiSky: 0x84a0b8, hemiGround: 0x525650, hemiMul: 1.8, fogColor: 0x8894ac, expMul: 1.36, split: 0.3, haze: 0.9, envMul: 0.65,
    zenith: 0x22468c, sunGlow: 0xff6a28, cloudLit: 0xff8a5c, cloudAmb: 0x48587c, cloudGain: 1.3 },
  { hour: 19, sunColor: 0x8d9ad0, sunMul: 1.8, hemiSky: 0x5a6cae, hemiGround: 0x34344c, hemiMul: 2.0, fogColor: 0x343a5e, expMul: 1.08, split: 0.45, haze: 0.4, envMul: 1.0,
    zenith: 0x0b1438, sunGlow: 0x8a3c40, cloudLit: 0x584a70, cloudAmb: 0x1c2244, cloudGain: 1.0 },
  { hour: 20.5, sunColor: 0x9fb4e0, sunMul: 1.9, hemiSky: 0x52699c, hemiGround: 0x2c2c34, hemiMul: 2.6, fogColor: 0x151e34, expMul: 1.0, split: 0.4, haze: 0.05, envMul: 1.0,
    zenith: 0x030612, sunGlow: 0x000000, cloudLit: 0x2c3652, cloudAmb: 0x101628, cloudGain: 1.0 },
]);

/** Grading filmik: saturasi netral, kontras sedikit naik, split-toning halus (sorotan hangat, bayangan sejuk), vinyet tipis. */
export const GRADING_REALISTIS = Object.freeze({
  saturation: 1.02, contrast: 1.05, highlight: 0xfff0da, shadow: 0x8a96ac, strength: 0.3, satKnee: 0.62, satCeil: 0.9, vignette: 0.14,
});

/** Cahaya & kabut: matahari (elevasi penuh), frustum bayangan, aerial perspective, dan hujan mendung. */
export const REALISTIS = Object.freeze({
  sunElevationScale: 0.85,
  shadowExtent: 80,
  shadowRadius: 1.6,
  shadowBias: -0.00025,
  shadowNormalBias: 0.06,
  fogNear: 90,           // kabut aerial mulai dekat tetapi tipis (linear sampai far preset)
  rainSunCut: 0.93,      // bagian matahari yang hilang saat hujan penuh
  rainShadowCut: 0.75,
  rainHemiMul: 1.45,     // mendung: ambient relatif tinggi, menutupi peredaman Weather
  rainHemiSky: 0xaab6c6,
  rainHemiGround: 0x6c6a66,
  rainFog: Object.freeze([0.6, 0.66, 0.74]), // warna kabut hujan = luma kabut cerah × rona ini (linear)
  envGain: 8.0,          // env HDR: ~1/0.12 (defaults.envIntensity) supaya environmentIntensity tetap seskala Sky
  envGround: 0x6e6a55,   // pantulan tanah (setengah bawah env)
  cloudScale: 0.29,
  cloudDrift: 0.0045,
  stormFrom: 0.05,       // intensitas hujan mulai/penuh menutup langit
  stormFull: 0.55,
});
