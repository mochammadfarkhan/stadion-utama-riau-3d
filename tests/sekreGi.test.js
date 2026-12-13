import { describe, expect, it } from 'vitest';
import { Scene } from 'three';
import { GI_DATA } from '../src/interiors/sekre/gi.data.js';
import { GI_GAIN, GI_GRID, campurAtlas, createGiSekre, dekodeAtlas, giKedalaman, giPanjang } from '../src/interiors/sekre/giSekre.js';
import { GI_GRUP } from '../src/interiors/sekre/lighting.js';
import { ROOM } from '../src/interiors/sekre/data.js';

const [NX, NY, NZ] = GI_GRID.resolusi;

describe('GI sekre: data bake (tools/bake/sekreGi.mjs)', () => {
  it('atlas tiap kelompok cahaya ada, berukuran tepat, terhingga', () => {
    expect(GI_DATA.versi).toBeGreaterThanOrEqual(1); // 0 = belum pernah di-bake
    expect(giPanjang()).toBe(NX * NY * 7 * (NZ + 2) * 4);
    for (const g of GI_GRUP) {
      const a = dekodeAtlas(GI_DATA.grup[g]);
      expect(a, `kelompok ${g}`).not.toBeNull();
      expect(a.length).toBe(giPanjang());
      expect(a.every(Number.isFinite)).toBe(true);
    }
  });

  it('SH0 (kecerahan ambien) tidak negatif dan tidak kosong di setiap kelompok', () => {
    const irisan = NX * NY * 4; // float per irisan z
    for (const g of GI_GRUP) {
      const a = dekodeAtlas(GI_DATA.grup[g]);
      let maks = 0;
      for (let z = 1; z <= NZ; z += 1) { // sub-volume 0 = koefisien SH0 (rgb) + SH1.x; irisan 0 & nz+1 = padding
        for (let i = 0; i < irisan; i += 4) {
          for (let c = 0; c < 3; c += 1) {
            const v = a[z * irisan + i + c];
            expect(v).toBeGreaterThan(-0.01);
            maks = Math.max(maks, v);
          }
        }
      }
      expect(maks, `kelompok ${g} kosong: bake gagal membaca atlas?`).toBeGreaterThan(0.05);
    }
  });

  it('kisi probe di dalam ruang utama dan tidak menempel dinding/lantai/plafon', () => {
    const [cx, cy, cz] = GI_GRID.pusat;
    const [w, h, d] = GI_GRID.ukuran;
    expect(cx - w / 2).toBeGreaterThanOrEqual(-ROOM.w / 2 + 0.3);
    expect(cx + w / 2).toBeLessThanOrEqual(ROOM.w / 2 - 0.3);
    expect(cz - d / 2).toBeGreaterThanOrEqual(-ROOM.d / 2 + 0.3);
    expect(cz + d / 2).toBeLessThanOrEqual(ROOM.d / 2 - 0.3);
    expect(cy - h / 2).toBeGreaterThanOrEqual(0.3);
    expect(cy + h / 2).toBeLessThanOrEqual(ROOM.h - 0.3);
  });

  it('gain artistik tiap kelompok positif dan berhingga', () => {
    for (const g of GI_GRUP) expect(GI_GAIN[g]).toBeGreaterThan(0);
    expect(giKedalaman()).toBe(7 * (NZ + 2));
  });
});

describe('campurAtlas', () => {
  it('jumlah berbobot; bobot 0/tak terhingga dilewati; atlas sumber tidak berubah', () => {
    const a = { sore: Float32Array.from([1, 2, 3]), langit: Float32Array.from([10, 20, 30]) };
    const out = new Float32Array(3);
    campurAtlas(out, a, { sore: 0.5, langit: 0 });
    expect([...out]).toEqual([0.5, 1, 1.5]);
    campurAtlas(out, a, { sore: 1, langit: 0.1, tl: 5, led: NaN });
    expect([...out]).toEqual([2, 4, 6]);
    expect([...a.sore]).toEqual([1, 2, 3]);
    campurAtlas(out, a, {});
    expect([...out]).toEqual([0, 0, 0]);
  });
});

describe('createGiSekre', () => {
  it('grid terpasang hanya saat aktif; atlas diunggah ulang hanya bila bobot berubah', () => {
    const scene = new Scene();
    const gi = createGiSekre({ scene });
    expect(gi.aktif).toBe(true);
    expect(scene.getObjectByName('gi-sekre')).toBeUndefined(); // belum update: Rendah tidak pernah memasangnya
    gi.update(true, { sore: 1, langit: 0, tl: 0, led: 0 });
    const grid = scene.getObjectByName('gi-sekre');
    expect(grid?.isLightProbeGrid).toBe(true);
    expect(grid.resolution.toArray()).toEqual([...GI_GRID.resolusi]);
    const v = grid.texture.version;
    gi.update(true, { sore: 1, langit: 0, tl: 0, led: 0 });
    expect(grid.texture.version).toBe(v);
    gi.update(true, { sore: 0.5, langit: 0, tl: 0, led: 0 });
    expect(grid.texture.version).toBeGreaterThan(v);
    gi.update(false, { sore: 0.5 });
    expect(scene.getObjectByName('gi-sekre')).toBeUndefined();
    gi.dispose();
  });

  it('semua bobot 0 → atlas kosong (tidak ada cahaya tak langsung)', () => {
    const scene = new Scene();
    const gi = createGiSekre({ scene });
    gi.update(true, { sore: 0, langit: 0, tl: 0, led: 0 });
    const data = scene.getObjectByName('gi-sekre').texture.image.data;
    expect(data.every((x) => x === 0)).toBe(true);
    gi.dispose();
  });
});
