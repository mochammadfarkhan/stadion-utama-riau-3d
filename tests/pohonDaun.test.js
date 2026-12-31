import { describe, expect, it } from 'vitest';
import { BENTUK, crownCards, frondCrown, trunkGeometry } from '../src/world/vegetation/pohonDaun.geo.js';
import { buildMips, coverage } from '../src/world/vegetation/pohonDaun.atlas.js';
import { radiusLod } from '../src/world/vegetation/pohonDaun.js';

const tris = (g) => g.index.count / 3;

describe('pohon daun realistis', () => {
  it('anggaran segitiga: 60 pohon LOD0 + bayangan jauh di bawah 1,2 juta; LOD makin hemat', () => {
    for (const name of Object.keys(BENTUK)) {
      const [a, b, c] = [0, 1, 2].map((lod) => tris(crownCards(name, lod)));
      expect((a + tris(trunkGeometry(name, true))) * 60 * 2).toBeLessThan(600_000);
      expect(b).toBeLessThan(a / 4);
      expect(c).toBeLessThan(b);
    }
    expect(tris(frondCrown(0)) * 60 * 2).toBeLessThan(600_000);
  });

  it('radius LOD mengikuti kapasitas dan batas jarak', () => {
    const hist = new Uint16Array(200);
    expect(radiusLod(hist, [60, 500, 2000])).toEqual([38, 110, 480]);
    hist.fill(10); // 10 pohon per ring 2 m
    const [r0, r1, r2] = radiusLod(hist, [60, 500, 2000]);
    expect(r0).toBe(12);
    expect(r1).toBeLessThanOrEqual(150);
    expect(r1).toBeGreaterThan(r0);
    expect(r2).toBeGreaterThan(r1);
  });

  it('mip atlas menjaga cakupan alpha', () => {
    const size = 256;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y += 1) { // "daun" bulat jari-jari 5 px berjajar tiap 16 px
      for (let x = 0; x < size; x += 1) {
        if (Math.hypot((x % 16) - 8, (y % 16) - 8) < 5) data.set([40, 90, 30, 255], (y * size + x) * 4);
      }
    }
    const mips = buildMips(data, size);
    const target = coverage(mips[0].data);
    expect(Math.abs(coverage(mips[2].data) - target)).toBeLessThan(0.2);
    expect(mips.at(-1).width).toBe(1);
  });
});
