/**
 * Penampung quad berwarna untuk rincian jalan (murni, tanpa THREE): urutan simpul otomatis mengikuti normal,
 * warna & normal disimpan 1 byte agar hemat memori. Koordinat masukan = dunia; keluaran relatif pusat petak.
 */
import { hexToLinear } from './tilePalette.js';

const cache = new Map();
/** Warna sRGB '#rrggbb' → linear 0..255 (di-cache). */
export function rgb(hex) {
  let c = cache.get(hex);
  if (!c) cache.set(hex, (c = hexToLinear(hex).map((v) => Math.round(v * 255))));
  return c;
}

export function createMesher(cx, cz) {
  const pos = [];
  const nor = [];
  const col = [];
  const idx = [];

  /** a..d = [x, y, z] berurutan mengelilingi quad; n = arah muka. */
  const quad = (a, b, c, d, n, hex) => {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const dot = (e1[1] * e2[2] - e1[2] * e2[1]) * n[0] + (e1[2] * e2[0] - e1[0] * e2[2]) * n[1] + (e1[0] * e2[1] - e1[1] * e2[0]) * n[2];
    const first = pos.length / 3;
    const color = rgb(hex);
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    const nx = Math.round((n[0] / len) * 127);
    const ny = Math.round((n[1] / len) * 127);
    const nz = Math.round((n[2] / len) * 127);
    for (const p of dot < 0 ? [a, d, c, b] : [a, b, c, d]) {
      pos.push(p[0] - cx, p[1], p[2] - cz);
      nor.push(nx, ny, nz);
      col.push(color[0], color[1], color[2]);
    }
    idx.push(first, first + 1, first + 2, first, first + 2, first + 3);
  };

  /** Kotak tanpa alas: pusat (x, z), sumbu u = (ux, uz) setengah panjang hu, setengah lebar hv, dari y0 ke y1. */
  const box = (x, z, ux, uz, hu, hv, y0, y1, hex) => {
    const vx = -uz;
    const vz = ux;
    const at = (s, t, y) => [x + ux * s + vx * t, y, z + uz * s + vz * t];
    quad(at(-hu, -hv, y1), at(hu, -hv, y1), at(hu, hv, y1), at(-hu, hv, y1), [0, 1, 0], hex);
    quad(at(-hu, -hv, y0), at(hu, -hv, y0), at(hu, -hv, y1), at(-hu, -hv, y1), [-vx, 0, -vz], hex);
    quad(at(-hu, hv, y0), at(hu, hv, y0), at(hu, hv, y1), at(-hu, hv, y1), [vx, 0, vz], hex);
    quad(at(-hu, -hv, y0), at(-hu, hv, y0), at(-hu, hv, y1), at(-hu, -hv, y1), [-ux, 0, -uz], hex);
    quad(at(hu, -hv, y0), at(hu, hv, y0), at(hu, hv, y1), at(hu, -hv, y1), [ux, 0, uz], hex);
  };

  return {
    quad,
    box,
    get quads() { return idx.length / 6; },
    data: () => ({ position: new Float32Array(pos), normal: new Int8Array(nor), color: new Uint8Array(col), index: new Uint32Array(idx) }),
  };
}
