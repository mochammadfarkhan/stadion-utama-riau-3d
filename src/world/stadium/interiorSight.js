/**
 * Apakah isi stadion (kursi, penonton, lapangan, lintasan) mungkin terlihat dari sebuah titik kamera (region-lokal).
 * Dari luar dan rendah, fasad + beton tribun menutupi semuanya kecuali lewat terowongan gate utama. Diuji per piksel
 * dari keliling stadion (docs/OPTIMASI.md). Murni: tanpa scene.
 */
import { STADIUM } from '../../config/constants.js';
import { CORRIDORS, TUNNEL } from './tunnelLayout.js';

const OUTER_PAD = 2;        // m di luar elips fasad: lebih dekat dari ini dianggap sudah di dalam
const LOW_Y = 7;            // m; di atas ini bukaan atap/concourse bisa terlihat
const SIGHT_MARGIN = 4;     // m kelonggaran di sisi garis pandang terowongan
const SIGHT_MAX = 90;       // m dari mulut terowongan; lebih jauh isinya tinggal beberapa piksel (utara tertutup tugu)
const SIGHT_SPREAD = 1.3;   // pengali bukaan sudut terowongan

/** Titik berada di kerucut pandang yang menembus terowongan gate utama. */
function seesThroughTunnel(x, z) {
  return CORRIDORS.some((c) => {
    const rx = x - c.ox;
    const rz = z - c.oz;
    const out = -(rx * c.dx + rz * c.dz) / c.len; // jarak ke luar dari mulut terowongan
    if (out < 0 || out > SIGHT_MAX) return false; // sisi lain stadion / terlalu jauh
    const side = Math.abs(rx * c.nx + rz * c.nz);
    const tunnelLen = c.len * (TUNNEL.kEnd - TUNNEL.kStart);
    return side <= TUNNEL.halfWidth + SIGHT_MARGIN + (out * 2 * TUNNEL.halfWidth * SIGHT_SPREAD) / tunnelLen;
  });
}

/** @returns {boolean} false = isi stadion pasti tertutup, tidak perlu digambar */
export function interiorVisible(x, y, z) {
  if (![x, y, z].every(Number.isFinite) || y > LOW_Y) return true;
  const outside = (x / (STADIUM.outerSemiX + OUTER_PAD)) ** 2 + (z / (STADIUM.outerSemiZ + OUTER_PAD)) ** 2 > 1;
  return !outside || seesThroughTunnel(x, z);
}
