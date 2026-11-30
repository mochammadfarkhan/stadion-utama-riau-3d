import { describe, expect, it } from 'vitest';
import { mixHex, sekreLook, SEKRE_GRADE } from '../src/interiors/sekre/look.js';

describe('sekre look', () => {
  it('mixHex: ujung, tengah, clamp', () => {
    expect(mixHex(0x000000, 0xffffff, 0)).toBe(0x000000);
    expect(mixHex(0x000000, 0xffffff, 1)).toBe(0xffffff);
    expect(mixHex(0x000000, 0xff8000, 0.5)).toBe(0x804000);
    expect(mixHex(0x102030, 0xffffff, -2)).toBe(0x102030);
    expect(mixHex(0x102030, 0xffffff, 9)).toBe(0xffffff);
  });

  it('siang/malam/sore memakai preset masing-masing', () => {
    expect(sekreLook({ day: 1, sore: 0, tl: 0 }).grading.highlight).toBe(SEKRE_GRADE.siang.highlight);
    expect(sekreLook({ day: 0, sore: 0, tl: 1 }).grading.highlight).toBe(SEKRE_GRADE.malam.highlight);
    expect(sekreLook({ day: 1, sore: 1, tl: 0 }).grading.highlight).toBe(SEKRE_GRADE.sore.highlight);
  });

  it('fx mati (Rendah): hanya grading', () => {
    const l = sekreLook({ day: 0.5, sore: 0, tl: 1, fx: false });
    expect(l.grading).toBeTruthy();
    expect(l.ao).toBeNull();
    expect(l.bloom).toBeNull();
  });

  it('hujan meredam saturasi & kekuatan; masukan rusak tetap berhingga', () => {
    const kering = sekreLook({ day: 1, sore: 0, tl: 0 }).grading;
    const hujan = sekreLook({ day: 1, sore: 0, tl: 0, rain: 1 }).grading;
    expect(hujan.saturation).toBeLessThan(kering.saturation);
    expect(hujan.strength).toBeLessThan(kering.strength);
    const g = sekreLook({ day: NaN, sore: undefined, tl: null }).grading;
    for (const v of [g.saturation, g.contrast, g.strength]) expect(Number.isFinite(v)).toBe(true);
  });
});
