/**
 * Bunyi mesin kendaraan sederhana (murni, tanpa berkas audio): buffer loop + tingkat & nada menurut laju.
 * Dimainkan app/ambience.js (playbackRate = nada).
 */
const TAU = Math.PI * 2;

/** Frekuensi dasar letupan (Hz, bulat agar loop 1 detik tersambung mulus). */
const DASAR = Object.freeze({ motor: 92, mobil: 58, berat: 38 });

/** Kelompok bunyi: motor, mobil, atau mesin berat (truk, bus, traktor). null = tanpa mesin. */
export function engineKind(mode, jenis) {
  if (jenis === 'motor') return 'motor';
  if (jenis === 'traktor' || mode === 'truk' || mode === 'boks' || mode === 'bus') return 'berat';
  return jenis === 'mobil' ? 'mobil' : null;
}

/** Loop 1 detik: harmonik frekuensi letupan + denyut per letupan + sedikit desis. */
export function engineBuffer(sampleRate, kind) {
  const sr = Math.max(8000, Math.round(sampleRate));
  const f = DASAR[kind] ?? DASAR.mobil;
  const out = new Float32Array(sr);
  let seed = 1;
  let lp = 0;
  for (let i = 0; i < sr; i += 1) {
    const t = i / sr;
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    lp += ((seed / 4294967296) * 2 - 1 - lp) * 0.2;
    const pulse = Math.max(0, Math.sin(TAU * f * t)) ** 3;
    const tone = Math.sin(TAU * f * t) * 0.5 + Math.sin(TAU * f * 2 * t) * 0.25 + Math.sin(TAU * f * 3 * t) * 0.12;
    out[i] = (tone + pulse * 0.4 + lp * pulse * 0.8) * 0.5;
  }
  return out;
}

/**
 * Tingkat (0..1) dan pengali nada: idle pelan, naik menurut laju, dengan "perpindahan gigi" tiap ±7 m/s.
 * @returns {{level:number, rate:number}}
 */
export function engineLevels({ speed, gas }) {
  const v = Math.abs(Number.isFinite(speed) ? speed : 0);
  const gear = Math.min(3, Math.floor(v / 7));
  const inGear = (v - gear * 7) / 7; // 0..1 (gigi teratas boleh > 1)
  const g = gas ? 1 : 0;
  return {
    level: Math.min(0.2, 0.06 + v * 0.004 + g * 0.04),
    rate: Math.min(2.4, 0.8 + inGear * 0.7 + gear * 0.14 + g * 0.08),
  };
}
