import { describe, expect, it } from 'vitest';
import { clusterCrownGeometry, CROWN_TRI_BUDGET } from '../src/world/vegetation/campusVegetation.js';
import { nightSaturation } from '../src/engine/styleManager.js';
import { lightByHour } from '../src/engine/lightByHour.js';

describe('tajuk kampus membulat (B2)', () => {
  const g = clusterCrownGeometry();
  const pos = g.getAttribute('position');
  const col = g.getAttribute('color');
  const nrm = g.getAttribute('normal');

  it('anggaran segitiga dan rentang tinggi (angin + sambungan batang)', () => {
    const tris = (g.index ? g.index.count : pos.count) / 3;
    expect(tris).toBeLessThanOrEqual(CROWN_TRI_BUDGET);
    expect(tris).toBeGreaterThan(180); // lebih halus dari tajuk bersegi lama
    g.computeBoundingBox();
    expect(g.boundingBox.min.y).toBeLessThanOrEqual(-0.6); // puncak batang tertutup tajuk
    expect(g.boundingBox.max.y).toBeLessThanOrEqual(0.8);
    expect(g.boundingBox.max.x).toBeLessThanOrEqual(1.9);
  });

  it('warna simpul: atas terang, bawah gelap; normal tanpa NaN', () => {
    expect(col).toBeTruthy();
    let top = 0; let bot = 0; let nt = 0; let nb = 0;
    for (let i = 0; i < pos.count; i += 1) {
      const y = pos.getY(i);
      const l = col.getX(i) + col.getY(i) + col.getZ(i);
      if (y > 0.3) { top += l; nt += 1; }
      if (y < -0.3) { bot += l; nb += 1; }
      expect(Number.isFinite(nrm.getX(i) + nrm.getY(i) + nrm.getZ(i))).toBe(true);
    }
    expect(top / nt).toBeGreaterThan((bot / nb) * 1.25);
  });

  it('normal halus (bukan bersegi): simpul berbagi posisi berbagi normal', () => {
    const seen = new Map();
    let shared = 0;
    for (let i = 0; i < pos.count; i += 1) {
      const k = `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
      const n = [nrm.getX(i), nrm.getY(i), nrm.getZ(i)];
      const prev = seen.get(k);
      if (prev) { shared += 1; expect(Math.hypot(prev[0] - n[0], prev[1] - n[1], prev[2] - n[2])).toBeLessThan(1e-3); } else seen.set(k, n);
    }
    expect(shared).toBeGreaterThan(0);
  });
});

describe('nightSaturation (B2: malam tidak jenuh seperti rumput plastik)', () => {
  it('siang = saturasi penuh, malam diredam, transisi monoton', () => {
    expect(nightSaturation(lightByHour(12))).toBeCloseTo(1, 5);
    expect(nightSaturation(lightByHour(16))).toBeCloseTo(1, 5);
    const night = nightSaturation(lightByHour(21));
    expect(night).toBeLessThan(0.8);
    expect(night).toBeGreaterThan(0.5);
    expect(nightSaturation({})).toBe(1);
  });
});
