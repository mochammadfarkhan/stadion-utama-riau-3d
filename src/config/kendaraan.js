/**
 * Daftar kendaraan pemain (data murni): urutan = urutan di panel Garasi. `id` = nama mode (Bicycle.setMode, simpanan).
 * fisika = cfg untuk sim/bikePhysics.stepBike. kamera = orang ketiga (skala jarak, tinggi titik pandang, elevasi rad).
 * mata = titik mata orang pertama di ruang kendaraan (maju +Z, KIRI +X, jadi sopir setir kanan = −X).
 * kaca = kaca depan model armada (setengah lebar, tepi bawah y0/z0, tepi atas y1/z1), diukur dari armada.glb;
 * dipakai menyusun kabin orang pertama. Angka kecepatan = keseimbangan game [INFERENSI], bukan spesifikasi pabrik.
 * Id motor & mobil harus sama dengan src/shared/kendaraan (dicek tests/kendaraanPemain.test.js).
 */
import { BIKE } from './constants.js';
import { TRACTOR } from './kebun.js';

const fisika = (o) => Object.freeze({ ...BIKE, ...o });

const MOTOR = Object.freeze({
  accel: 6, brake: 9, drag: 0.12, rollDecel: 0.4, leanMax: 0.6, latAccelMax: 8, steerMax: 0.6, steerRate: 4.5,
  steerSpeedFactor: 0.07, reverseSpeed: 1.2, reverseAccel: 1.5, pedalRatio: 0, kSlope: 0.3, climbLoss: 1.2,
  glidePerGrade: 80,
});
const MOBIL = Object.freeze({
  accel: 4.5, brake: 9, drag: 0.1, rollDecel: 0.6, wheelRadius: 0.32, leanMax: 0, wheelBase: 2.5, steerMax: 0.62,
  steerRate: 3, steerSpeedFactor: 0.05, latAccelMax: 6, reverseSpeed: 3.5, reverseAccel: 2.5, pedalRatio: 0,
  kSlope: 0.3, climbLoss: 1, glidePerGrade: 80,
});
/** Truk/bus: berat, lambat, sumbu roda panjang (radius putar besar). */
const BERAT = Object.freeze({ ...MOBIL, accel: 2.4, brake: 6.5, wheelRadius: 0.5, steerRate: 2, latAccelMax: 3.5, reverseSpeed: 2.5, reverseAccel: 1.5 });

const motor = (id, label, o, kamera = {}) => Object.freeze({
  id, jenis: 'motor', label, fisika: fisika({ ...MOTOR, ...o }),
  kamera: Object.freeze({ skala: 1, tinggi: 1.3, elevasi: null, ...kamera }),
});
const mobil = (id, label, cat, o, kamera, mata, kaca) => Object.freeze({
  id, jenis: 'mobil', label, cat, fisika: fisika(o), kamera: Object.freeze(kamera), mata: Object.freeze(mata), kaca: Object.freeze(kaca),
});
const KAMERA_MOBIL = Object.freeze({ skala: 1.3, tinggi: 1.5, elevasi: 0.22 });

export const KENDARAAN = Object.freeze([
  Object.freeze({ id: 'jalan', jenis: 'jalan', label: 'Jalan kaki', kamera: Object.freeze({ skala: 1, tinggi: 1.3, elevasi: null }) }),
  Object.freeze({ id: 'sepeda', jenis: 'sepeda', label: 'Sepeda', fisika: BIKE, kamera: Object.freeze({ skala: 1, tinggi: 1.3, elevasi: null }) }),
  motor('bebek', 'Motor bebek', { maxSpeed: 13, sprintSpeed: 19, accel: 5, wheelBase: 1.3, wheelRadius: 0.3 }),
  motor('matik', 'Motor matik', { maxSpeed: 13, sprintSpeed: 18, accel: 5.5, wheelBase: 1.24, wheelRadius: 0.25 }),
  motor('sport', 'Motor sport', { maxSpeed: 19, sprintSpeed: 28, accel: 8, brake: 11, leanMax: 0.7, wheelBase: 1.34, wheelRadius: 0.33 }),
  motor('trail', 'Motor trail', { maxSpeed: 15, sprintSpeed: 21, accel: 6.5, climbLoss: 0.6, wheelBase: 1.4, wheelRadius: 0.39 }, { tinggi: 1.45 }),
  mobil('hatch', 'Hatchback', 4, { ...MOBIL, maxSpeed: 16, sprintSpeed: 23, wheelBase: 2.4 }, KAMERA_MOBIL,
    { x: -0.38, y: 1.26, z: 0.05 }, { hw: 0.75, y0: 1.01, z0: 1.05, y1: 1.36, z1: 0.3 }),
  mobil('sedan', 'Sedan', 3, { ...MOBIL, maxSpeed: 17, sprintSpeed: 26 }, KAMERA_MOBIL,
    { x: -0.4, y: 1.2, z: -0.1 }, { hw: 0.79, y0: 0.92, z0: 0.92, y1: 1.31, z1: 0.15 }),
  mobil('mpv', 'MPV', 1, { ...MOBIL, maxSpeed: 15, sprintSpeed: 22, accel: 4 }, KAMERA_MOBIL,
    { x: -0.42, y: 1.37, z: 0.4 }, { hw: 0.82, y0: 1.01, z0: 1.33, y1: 1.48, z1: 0.65 }),
  mobil('suv', 'SUV', 7, { ...MOBIL, maxSpeed: 16, sprintSpeed: 24, climbLoss: 0.6, wheelBase: 2.55 }, KAMERA_MOBIL,
    { x: -0.4, y: 1.25, z: 0.1 }, { hw: 0.79, y0: 1.01, z0: 0.93, y1: 1.34, z1: 0.36 }),
  mobil('angkot', 'Angkot', 0, { ...MOBIL, maxSpeed: 12, sprintSpeed: 18, accel: 3.5, wheelBase: 2.1 }, { skala: 1.4, tinggi: 1.9, elevasi: 0.22 },
    { x: -0.45, y: 1.8, z: 0.75 }, { hw: 0.9, y0: 1.43, z0: 1.73, y1: 2.07, z1: 1.18 }),
  mobil('truk', 'Truk', 0, { ...BERAT, maxSpeed: 10, sprintSpeed: 15, wheelBase: 4, steerMax: 0.65 }, { skala: 1.65, tinggi: 2.5, elevasi: 0.19 },
    { x: -0.55, y: 2.08, z: 2.55 }, { hw: 1.08, y0: 1.45, z0: 3.27, y1: 2.32, z1: 3.02 }),
  mobil('boks', 'Truk boks', 1, { ...BERAT, maxSpeed: 11, sprintSpeed: 16, wheelBase: 4, steerMax: 0.65 }, { skala: 1.65, tinggi: 2.5, elevasi: 0.19 },
    { x: -0.52, y: 2.12, z: 2.65 }, { hw: 1.03, y0: 1.58, z0: 3.36, y1: 2.34, z1: 3.12 }),
  mobil('bus', 'Bus', 0, { ...BERAT, maxSpeed: 11, sprintSpeed: 17, accel: 2, wheelBase: 5.5, steerMax: 0.7 }, { skala: 1.85, tinggi: 2.5, elevasi: 0.19 },
    { x: -0.7, y: 2.1, z: 3.1 }, { hw: 1.38, y0: 1.23, z0: 4.45, y1: 2.56, z1: 3.96 }),
  Object.freeze({ id: 'traktor', jenis: 'traktor', label: 'Traktor', fisika: TRACTOR, kamera: Object.freeze({ skala: 1.4, tinggi: 1.3, elevasi: null }) }),
]);

export const KENDARAAN_BY_ID = Object.freeze(Object.fromEntries(KENDARAAN.map((k) => [k.id, k])));

/** Semua mode pemain yang sah (Bicycle.setMode, simpanan tempat). */
export const PLAYER_MODES = Object.freeze(KENDARAAN.map((k) => k.id));
export const MODE_LABEL = Object.freeze(Object.fromEntries(KENDARAAN.map((k) => [k.id, k.label])));

/** Judul kelompok di panel Garasi (urutan mengikuti KENDARAAN). */
export const GRUP_GARASI = Object.freeze({ jalan: 'Kaki & sepeda', sepeda: 'Kaki & sepeda', motor: 'Motor', mobil: 'Mobil', traktor: 'Kebun' });

/** Kredit model mobil (CC BY 4.0, public/models/kendaraan/CREDITS.md). */
export const KREDIT_MOBIL = 'Model mobil: comrade1280, Daniel Zhabotinsky, own.guest, ImperialBlue3D (CC BY 4.0)';
