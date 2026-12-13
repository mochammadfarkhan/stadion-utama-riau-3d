import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BOCOR_ATAP, GENANGAN, GEN_N, createGenangan, isiGenangan, skalaGenangan } from '../src/interiors/sekre/genangan.js';
import { ASET, ROOM, SOLIDS } from '../src/interiors/sekre/data.js';

const slot = () => Array.from({ length: GEN_N }, () => new THREE.Vector4());

describe('genangan lantai sekre: data', () => {
  it('muat di slot shader, id unik, nilai sah', () => {
    expect(GENANGAN.length).toBeLessThanOrEqual(GEN_N);
    expect(new Set(GENANGAN.map((g) => g.id)).size).toBe(GENANGAN.length);
    for (const g of GENANGAN) {
      for (const v of [g.x, g.z, g.r, g.dasar]) expect(Number.isFinite(v)).toBe(true);
      expect(g.r).toBeGreaterThan(0);
      expect(g.dasar).toBeGreaterThanOrEqual(0);
      expect(g.dasar).toBeLessThanOrEqual(1);
    }
  });

  it('semuanya di dalam ruang utama (termasuk bibir lembap 1,55×), tidak tertutup perabot atau karpet', () => {
    const rug = ASET.S22.items[0]; // karpet puzzle 1,8 × 2,4 m (perabot/karpet.js)
    for (const g of GENANGAN) {
      expect(Math.abs(g.x) + g.r * 1.55).toBeLessThanOrEqual(ROOM.w / 2);
      expect(Math.abs(g.z) + g.r * 1.55).toBeLessThanOrEqual(ROOM.d / 2);
      for (const s of SOLIDS) {
        const di = g.x > s.x0 && g.x < s.x1 && g.z > s.z0 && g.z < s.z1;
        expect(di, `${g.id} di bawah ${s.id}`).toBe(false);
      }
      const dr = Math.abs(g.x - rug.x) < 0.9 + g.r * 0.5 && Math.abs(g.z - rug.z) < 1.2 + g.r * 0.5;
      expect(dr, `${g.id} di atas karpet`).toBe(false);
    }
  });

  it('noda bocor plafon tepat di atas genangan atap', () => {
    const atap = GENANGAN.find((g) => g.id === 'atap');
    expect(BOCOR_ATAP).toEqual([atap.x, atap.z]);
  });
});

describe('genangan lantai sekre: kebasahan', () => {
  it('skala: dasar saat kering, penuh saat basah, naik monoton, masukan rusak = kering', () => {
    const g = { dasar: 0.6 };
    expect(skalaGenangan(g, 0)).toBeCloseTo(0.6, 6);
    expect(skalaGenangan(g, 1)).toBeCloseTo(1, 6);
    let prev = 0;
    for (let b = 0; b <= 1.0001; b += 0.05) {
      const v = skalaGenangan(g, b);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = v;
    }
    expect(skalaGenangan(g, NaN)).toBeCloseTo(0.6, 6);
    expect(skalaGenangan({ dasar: 0 }, 0)).toBe(0);
  });

  it('isiGenangan: jejak hanya saat hujan, efek mati = semua nol, slot sisa nol', () => {
    const out = slot();
    expect(isiGenangan(out, 0)).toBe(out);
    GENANGAN.forEach((g, i) => {
      if (g.dasar === 0) expect(out[i].z).toBe(0);
      else expect(out[i].z).toBeCloseTo(g.r * g.dasar, 6);
      expect(out[i].w).toBe(g.tetes ? 1 : 0);
    });
    isiGenangan(out, 1);
    GENANGAN.forEach((g, i) => expect(out[i].z).toBeCloseTo(g.r, 6));
    for (let i = GENANGAN.length; i < GEN_N; i += 1) expect(out[i].z).toBe(0);
    isiGenangan(out, 1, false);
    for (const v of out) expect(v.z).toBe(0);
  });

  it('pengendali: uniform siap pakai, waktu berputar, pembaruan mengikuti kebasahan', () => {
    const c = createGenangan();
    expect(c.uniforms.uGenangan.value).toHaveLength(GEN_N);
    expect(c.uniforms.uGenangan.value.every((v) => v.z === 0)).toBe(true); // mati sampai update pertama
    c.update(true, 0, 0.5);
    const kering = c.uniforms.uGenangan.value[0].z;
    expect(kering).toBeGreaterThan(0);
    c.update(true, 1, 0.5);
    expect(c.uniforms.uGenangan.value[0].z).toBeGreaterThan(kering);
    expect(c.uniforms.uGenanganT.value).toBeCloseTo(1, 6);
    c.update(false, 1, NaN);
    expect(c.uniforms.uGenangan.value.every((v) => v.z === 0)).toBe(true);
    c.update(true, NaN, 1e6);
    expect(c.uniforms.uGenanganT.value).toBeLessThan(1000);
  });
});
