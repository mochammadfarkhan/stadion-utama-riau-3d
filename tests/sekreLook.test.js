import { describe, expect, it } from 'vitest';
import { mixHex, sekreLook, SEKRE_GRADE } from '../src/interiors/sekre/look.js';
import { ROOM } from '../src/interiors/sekre/data.js';
import { interiorExposure, stepExposure } from '../src/interiors/sekre/lighting.js';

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

describe('berkas sinar (look)', () => {
  it('fx mati: tanpa berkas; fx nyala: kotak udara membungkus ruang utama', () => {
    expect(sekreLook({ day: 1, sore: 1, tl: 0, fx: false }).berkas).toBeNull();
    const b = sekreLook({ day: 1, sore: 1, tl: 0 }).berkas;
    expect(b.kotak.min).toEqual([-ROOM.w / 2, 0, -ROOM.d / 2]);
    expect(b.kotak.max).toEqual([ROOM.w / 2, ROOM.h, ROOM.d / 2]);
  });
  it('hujan menebalkan kabut; tiap panggilan objek baru (aman ditempeli lampu & waktu)', () => {
    const kering = sekreLook({ day: 1, sore: 0, tl: 0 }).berkas;
    const hujan = sekreLook({ day: 1, sore: 0, tl: 0, rain: 1 }).berkas;
    expect(hujan.kepadatan).toBeGreaterThan(kering.kepadatan);
    expect(sekreLook({ day: 1, sore: 0, tl: 0 }).berkas).not.toBe(kering);
    expect(Object.isFrozen(kering)).toBe(false);
  });
});
describe('eksposur interior', () => {
  it('siang > malam ber-TL; malam tanpa TL beradaptasi naik', () => {
    expect(interiorExposure(1, 0)).toBeCloseTo(0.76, 6);
    expect(interiorExposure(0, 1)).toBeCloseTo(0.7, 6);
    expect(interiorExposure(0, 0)).toBeGreaterThan(interiorExposure(0, 1));
  });
  it('stepExposure: frame pertama langsung, lalu halus tanpa melampaui', () => {
    expect(stepExposure(null, 0.8, 0.016)).toBe(0.8);
    const a = stepExposure(0.7, 1, 0.1);
    expect(a).toBeGreaterThan(0.7);
    expect(a).toBeLessThan(1);
    expect(stepExposure(0.7, 1, 10)).toBe(1);
  });
});