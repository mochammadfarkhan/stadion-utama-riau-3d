import { describe, it, expect } from 'vitest';
import { interiorVisible } from '../src/world/stadium/interiorSight.js';
import { CORRIDORS } from '../src/world/stadium/tunnelLayout.js';

describe('interiorVisible: isi stadion hanya digambar bila mungkin terlihat', () => {
  it('di dalam stadion selalu terlihat', () => {
    expect(interiorVisible(0, 2, 0)).toBe(true);
    expect(interiorVisible(0, 2, -150)).toBe(true);
    expect(interiorVisible(110, 2, 0)).toBe(true);
  });

  it('kamera tinggi (drone) atau posisi tak sah: tetap digambar', () => {
    expect(interiorVisible(0, 40, -300)).toBe(true);
    expect(interiorVisible(NaN, 2, 0)).toBe(true);
  });

  it('di depan mulut terowongan gate utama terlihat, juga dari jarak dekat menengah', () => {
    for (const c of CORRIDORS) {
      for (const d of [5, 40, 80]) {
        expect(interiorVisible(c.ox - (c.dx / c.len) * d, 2, c.oz - (c.dz / c.len) * d)).toBe(true);
      }
    }
  });

  it('di luar dan jauh dari garis pandang terowongan: tertutup', () => {
    expect(interiorVisible(150, 2, 0)).toBe(false);    // sisi timur
    expect(interiorVisible(0, 2, 200)).toBe(false);    // sisi selatan
    expect(interiorVisible(60, 2, -175)).toBe(false);  // utara, menyamping
    expect(interiorVisible(0, 2, -275)).toBe(false);   // lurus tapi terlalu jauh
  });
});
