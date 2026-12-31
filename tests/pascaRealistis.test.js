import { describe, expect, it } from 'vitest';
import { bobotSinar, kebasahan } from '../src/core/postprocessing/pascaMath.js';

describe('pasca-proses realistis', () => {
  it('pantulan mati tanpa hujan, penuh saat hujan lebat', () => {
    expect(kebasahan(0, 0.45)).toBe(0);
    expect(kebasahan(undefined, 0.45)).toBe(0);
    expect(kebasahan(0.2, 0.45)).toBeGreaterThan(0);
    expect(kebasahan(0.7, 0.45)).toBe(1);
  });

  it('berkas matahari hanya bila matahari di depan, dekat layar, siang, tidak hujan', () => {
    const sore = { depan: 0.8, x: 0.5, y: 0.7, tinggi: 0.3, hour: 17, rain: 0 };
    expect(bobotSinar(sore)).toBeGreaterThan(0.8);
    for (const ubah of [{ depan: -0.5 }, { x: 2.5 }, { tinggi: -0.2 }, { hour: 21 }, { rain: 0.7 }]) {
      expect(bobotSinar({ ...sore, ...ubah })).toBe(0);
    }
  });
});
