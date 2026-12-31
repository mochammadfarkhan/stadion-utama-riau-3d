/** Angka lalu lintas kota (murni). Satuan meter dan detik. */

export const TRAFFIC = Object.freeze({
  spawnRadius: 230, despawnRadius: 265,
  farSpawn: 140,        // muncul di depan kamera hanya sejauh ini
  behindSpawn: 45,      // di belakang kamera boleh sedekat ini
  playerClear: 12,      // tak pernah muncul menempel pemain
  fillSeconds: 4,       // setelah mulai/teleport: boleh muncul dekat (dunia baru diisi)
  tileRadius: 300, tileDrop: 420,
  maxMoving: 60,
  parkedRadius: 210, maxParkedMotor: 60, maxParkedCar: 34,
  nearMotor: 28, nearCar: 40, maxNearMotor: 10, maxNearCar: 8, // model rinci hanya dekat kamera
  dynamicRadius: 60,    // rintangan bergerak didaftarkan di sekitar pemain saja
});

/** Kelas jalan OSM yang dilalui: kecepatan (m/s), kendaraan per 100 m (dua arah, kepadatan 1), golongan. */
export const ROADS = Object.freeze({
  motorway: Object.freeze({ speed: 13, per100: 4, grade: 'besar' }),
  trunk: Object.freeze({ speed: 12, per100: 4.5, grade: 'besar' }),
  primary: Object.freeze({ speed: 11, per100: 5, grade: 'besar' }),
  primary_link: Object.freeze({ speed: 8, per100: 2.5, grade: 'besar' }),
  secondary: Object.freeze({ speed: 10, per100: 4.2, grade: 'besar' }),
  secondary_link: Object.freeze({ speed: 7, per100: 2, grade: 'besar' }),
  tertiary: Object.freeze({ speed: 8.5, per100: 3, grade: 'sedang' }),
  tertiary_link: Object.freeze({ speed: 7, per100: 1.5, grade: 'sedang' }),
  unclassified: Object.freeze({ speed: 6, per100: 1.4, grade: 'kecil' }),
  residential: Object.freeze({ speed: 5.5, per100: 1.2, grade: 'kecil' }),
  living_street: Object.freeze({ speed: 4, per100: 0.8, grade: 'kecil' }),
  service: Object.freeze({ speed: 3.5, per100: 0.2, grade: 'gang' }),
});

/** Peluang jenis kendaraan menurut golongan jalan (motor paling banyak; truk/bus hanya jalan besar). */
export const MIX = Object.freeze({
  besar: Object.freeze({ motor: 0.55, mobil: 0.28, angkot: 0.1, berat: 0.07 }),
  sedang: Object.freeze({ motor: 0.62, mobil: 0.28, angkot: 0.1 }),
  kecil: Object.freeze({ motor: 0.76, mobil: 0.24 }),
  gang: Object.freeze({ motor: 0.85, mobil: 0.15 }),
});

export const KINDS = Object.freeze({
  motor: Object.freeze({ models: Object.freeze(['matik', 'matik', 'bebek', 'bebek', 'sport']), cap: 34, speed: 1.1, accel: 3 }),
  mobil: Object.freeze({ models: Object.freeze(['hatch', 'mpv', 'mpv', 'suv', 'sedan']), cap: 16, speed: 1, accel: 2.4 }),
  angkot: Object.freeze({ models: Object.freeze(['angkot']), cap: 6, speed: 0.85, accel: 2 }),
  berat: Object.freeze({ models: Object.freeze(['truk', 'boks', 'bus']), cap: 4, speed: 0.8, accel: 1.4 }),
});

/** Setengah panjang & lebar badan per model (m), sesuai ukuran armada/motor. */
export const HALF = Object.freeze({
  matik: Object.freeze([1, 0.38]), bebek: Object.freeze([1, 0.38]), sport: Object.freeze([1.08, 0.38]),
  hatch: Object.freeze([2, 0.95]), sedan: Object.freeze([2, 0.95]), mpv: Object.freeze([2, 0.95]), suv: Object.freeze([2, 0.95]),
  angkot: Object.freeze([2.1, 0.95]), truk: Object.freeze([3.5, 1.35]), boks: Object.freeze([3.5, 1.3]), bus: Object.freeze([4.5, 1.4]),
});

/** Jalan yang boleh dilalui jenis kendaraan. */
export function allows(kind, info) {
  if (kind === 'berat') return info.grade === 'besar';
  if (kind === 'angkot') return info.grade === 'besar' || info.grade === 'sedang';
  return true;
}

/**
 * Jarak sumbu lajur dari sumbu jalan (ke kiri arah gerak). Jalan lebar punya lajur dalam & luar; motor menepi.
 * `variant` 0..1 = kebiasaan pengemudi (acak per kendaraan).
 */
export function laneOffset(width, kind, variant = 0.5, oneway = false) {
  if (oneway && width >= 8) { // lajur terpisah: kedua lajur searah (positif = kiri, negatif = sisi median)
    if (kind === 'motor') return width * (0.2 + 0.1 * variant);
    if (kind === 'mobil') return width * (variant < 0.5 ? -0.2 : 0.2);
    return width * 0.2;
  }
  if (width >= 11) {
    if (kind === 'motor') return width * (0.24 + 0.05 * variant);
    if (kind === 'berat') return width * 0.15;
    if (kind === 'angkot') return width * 0.26;
    return width * (variant < 0.5 ? 0.12 : 0.26);
  }
  if (width >= 8) return width * (kind === 'motor' ? 0.25 + 0.08 * variant : 0.22);
  return kind === 'motor' ? width * (0.2 + 0.1 * variant) : Math.max(1.05, width * 0.23);
}
