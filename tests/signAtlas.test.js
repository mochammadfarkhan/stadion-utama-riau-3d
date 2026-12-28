import { describe, it, expect } from 'vitest';
import { PlaneGeometry } from 'three';
import { packColumns, remapUv } from '../src/world/props/signAtlas.js';

describe('atlas papan teks', () => {
  it('sel tidak saling menimpa dan muat di kanvas', () => {
    const { width, height, cells } = packColumns([{ w: 1024, h: 315 }, { w: 1024, h: 512 }, { w: 1024, h: 200 }, { w: 1024, h: 315 }]);
    cells.forEach((a, i) => {
      expect(a.x + a.w).toBeLessThanOrEqual(width);
      expect(a.y + a.h).toBeLessThanOrEqual(height);
      cells.slice(i + 1).forEach((b) => {
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        expect(apart).toBe(true);
      });
    });
  });

  it('UV papan jatuh tepat di selnya (sudut kiri-atas papan = kiri-atas sel)', () => {
    const uv = new PlaneGeometry(2, 1).attributes.uv; // urutan verteks: kiri-atas, kanan-atas, kiri-bawah, kanan-bawah
    remapUv(uv, { x: 100, y: 50, w: 100, h: 50 }, 200, 200);
    expect([uv.getX(0), uv.getY(0)]).toEqual([0.5, 0.75]);
    expect([uv.getX(3), uv.getY(3)]).toEqual([1, 0.5]);
  });
});
