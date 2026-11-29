import { describe, it, expect } from 'vitest';
import { farGroundWeights, patchFarGroundSource, applyFarGround } from '../../src/city/farGround.js';

const lin = (hex) => [1, 3, 5].map((i) => {
  const c = parseInt(hex.slice(i, i + 2), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

// warna bake farbake.mjs: dasar vegetasi, air, jalan kecil, rumput
const BASE = lin('#69933a'); // warna dasar sebenarnya di ground.webp (terbanyak)
const WATER = lin('#35688c');
const ROAD = lin('#9a9ca2');
const GRASS = lin('#82ad5a');
// rata-rata kasar (mip 5) kawasan padat: vegetasi bercampur garis jalan abu → saturasi turun
const URBAN_AVG = BASE.map((c, i) => c * 0.5 + ROAD[i] * 0.5);

describe('peta tanah kota jauh: klasifikasi guna lahan di klien', () => {
  it('air dikenali dari piksel biru, bukan dari rata-rata', () => {
    const w = farGroundWeights(WATER, BASE, 0);
    expect(w.water).toBeGreaterThan(0.95);
    expect(farGroundWeights(BASE, BASE, 0).water).toBe(0);
    expect(farGroundWeights(ROAD, URBAN_AVG, 0).water).toBe(0);
  });

  it('pinggiran hijau jenuh bukan kota; rata-rata berjalan rapat = kota', () => {
    expect(farGroundWeights(BASE, BASE, 0).urban).toBe(0);
    expect(farGroundWeights(BASE, URBAN_AVG, 0).urban).toBeGreaterThan(0.9);
  });

  it('peta kerapatan bangunan juga menandai kota (sel jauh)', () => {
    expect(farGroundWeights(BASE, BASE, 0.06).urban).toBe(1);
    expect(farGroundWeights(BASE, BASE, 0.005).urban).toBe(0);
  });

  it('tepi sungai (rata-rata kebiruan) tidak dijadikan kota', () => {
    const riverAvg = BASE.map((c, i) => c * 0.5 + WATER[i] * 0.5);
    expect(farGroundWeights(BASE, riverAvg, 0).urban).toBeLessThan(0.1);
  });

  it('garis jalan abu = jalan; rumput hijau tegas = taman', () => {
    expect(farGroundWeights(ROAD, URBAN_AVG, 0).street).toBeGreaterThan(0.9);
    expect(farGroundWeights(BASE, URBAN_AVG, 0).street).toBe(0);
    expect(farGroundWeights(GRASS, URBAN_AVG, 0).park).toBeGreaterThan(0.9);
    expect(farGroundWeights(BASE, URBAN_AVG, 0).park).toBe(0);
  });
});

describe('patch shader tanah jauh', () => {
  const shader = { fragmentShader: '#include <common>\n#include <color_fragment>\n' };

  it('sesudah color_fragment, memakai mip kasar peta & peta kerapatan', () => {
    const f = patchFarGroundSource(shader).fragmentShader;
    expect(f).toContain('uniform sampler2D uDensityMap;');
    expect(f).toContain('textureLod(map, vMapUv');
    expect(f.indexOf('#include <color_fragment>')).toBeLessThan(f.indexOf('fgUrban'));
  });

  it('berantai dengan onBeforeCompile lama dan kunci cache', () => {
    const calls = [];
    const mat = { onBeforeCompile: () => calls.push('lama'), customProgramCacheKey: () => 'k0' };
    applyFarGround(mat, { densityMap: null });
    const s = { uniforms: {}, fragmentShader: shader.fragmentShader, vertexShader: '' };
    mat.onBeforeCompile(s);
    expect(calls).toEqual(['lama']);
    expect(s.uniforms.uDensityMap).toBeDefined();
    expect(s.fragmentShader).toContain('fgUrban');
    expect(mat.customProgramCacheKey()).toMatch(/^k0\|far-ground/);
  });
});
