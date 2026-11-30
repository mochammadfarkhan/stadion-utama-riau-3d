import { box, ball, piece, groupOf } from './bentuk.js';
import { ASET, EKSTRA, kx } from '../data.js';

/** Perlengkapan khas sekre ERC (dari foto): tirai vertikal krem, ventilasi kotak, AC split, boks plastik, bola futsal. */
export function buildPerlengkapanErc(m) {
  const blinds = []; // tirai vertikal krem di kiri & kanan pintu ganda (foto): bilah 9 cm, menutup jendela sampai dekat lantai
  const { w: WW, h: WH } = ASET.S29.dim;
  for (const it of ASET.S29.items) {
    const n = Math.round((WW + 0.1) / 0.1);
    for (let k = 0; k < n; k += 1) blinds.push(box(0.09, WH + 0.35, 0.012, k % 2 ? '#e8e1c9' : '#f1ecda', { x: it.x - (WW + 0.1) / 2 + 0.05 + k * 0.1, y: it.y + (WH + 0.35) / 2 - 0.3, z: -2.93, ry: -1.1 })); // bilah setengah terbuka: sinar sore lolos bergaris (rujukan user)
    blinds.push(box(WW + 0.2, 0.06, 0.05, '#cfc8b0', { x: it.x, y: it.y + WH + 0.08, z: -2.93 }));
  }
  const vents = [];
  const ventFrames = [];
  for (let k = 0; k < 10; k += 1) {
    const x = -2.75 + k * 0.6;
    vents.push(box(0.15, 0.27, 0.01, '#f4f8ff', { x, y: 3.35, z: -2.985 }));
    ventFrames.push(box(0.19, 0.31, 0.008, '#c9cdd0', { x, y: 3.35, z: -2.99 }));
  }
  for (let k = 0; k < 7; k += 1) {
    vents.push(box(0.01, 0.27, 0.15, '#f4f8ff', { x: -2.985, y: 3.35, z: -2.2 + k * 0.6 }));
    ventFrames.push(box(0.008, 0.31, 0.19, '#c9cdd0', { x: -2.99, y: 3.35, z: -2.2 + k * 0.6 }));
  }
  const bins = [];
  for (const [x, z, r] of [[kx(0.95), -0.4, 0.1], [kx(-0.95), -0.75, -0.25]]) {
    bins.push(box(0.5, 0.3, 0.36, '#d9ecef', { x, y: 0.15, z, ry: r }));
    bins.push(box(0.52, 0.05, 0.38, '#43a047', { x, y: 0.325, z, ry: r }));
    bins.push(box(0.12, 0.03, 0.02, '#f2c230', { x, y: 0.31, z: z - 0.19, ry: r }));
  }
  return groupOf('perlengkapan-erc',
    piece(blinds, m.prop, 'tirai-vertikal', false), piece(vents, m.tl, 'ventilasi-kotak', false),
    piece(ventFrames, m.prop, 'bingkai-ventilasi', false), piece(bins, m.plastik, 'boks-plastik'));
}

/** AC split di dinding timur (cadangan prosedural model R29 sekre-ac-split). Koordinat ruang. */
export function buildAcSplit(m) {
  return piece([
    box(0.22, 0.28, 0.92, '#f2f3f4', { x: 2.9, y: 3.3, z: 1.3 }),
    box(0.02, 0.05, 0.8, '#3a3f45', { x: 2.79, y: 3.23, z: 1.3 }),
    box(0.02, 0.03, 0.9, '#d9dcdf', { x: 2.79, y: 3.38, z: 1.3 }),
  ], m.plastik, 'ac-split', false);
}

/** Bola futsal oranye di lantai (cadangan prosedural model R29 sekre-bola-futsal). Koordinat ruang. */
export function buildBolaFutsal(m) {
  return piece([ball(0.11, '#ef6c1a', { x: EKSTRA.bola.x, y: 0.11, z: EKSTRA.bola.z })], m.prop, 'bola', false);
}
