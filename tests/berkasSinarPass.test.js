import { describe, expect, it } from 'vitest';
import { BerkasSinarPass, petaBayangan, sumberAktif } from '../src/core/postprocessing/BerkasSinarPass.js';

const LESS_EQUAL = 515;
/** Lampu palsu: cukup bentuk yang dibaca pass (intensity, visible, shadow.map.depthTexture.compareFunction). */
const lampu = (intensity, { compare = LESS_EQUAL, visible = true, peta = true } = {}) => ({
  visible, intensity, shadow: { map: peta ? { depthTexture: { compareFunction: compare } } : null },
});

describe('BerkasSinarPass', () => {
  it('petaBayangan: hanya DepthTexture ber-compare (mode PCF three r186)', () => {
    expect(petaBayangan(lampu(1))).not.toBeNull();
    expect(petaBayangan(lampu(1, { compare: null }))).toBeNull(); // VSM/basic: bukan sampler2DShadow
    expect(petaBayangan(lampu(1, { peta: false }))).toBeNull(); // belum pernah dirender
    expect(petaBayangan(null)).toBeNull();
  });

  it('sumberAktif: harus menyala, terlihat, dan petanya siap', () => {
    expect(sumberAktif(lampu(3))).toBe(true);
    expect(sumberAktif(lampu(0))).toBe(false);
    expect(sumberAktif(lampu(0.005))).toBe(false);
    expect(sumberAktif(lampu(3, { visible: false }))).toBe(false);
    expect(sumberAktif(lampu(3, { peta: false }))).toBe(false);
    expect(sumberAktif(undefined)).toBe(false);
  });

  it('pakai: null mati; lampu menyala hidupkan; parameter masuk uniform; waktu dibungkus', () => {
    const pass = new BerkasSinarPass({}, { target: null });
    expect(pass.pakai(null)).toBe(false);
    expect(pass.sumber).toBeNull();
    const b = {
      kepadatan: 1.4, g: 0.5, gain: 2, waktu: 1003,
      kotak: { min: [-3, 0, -3], max: [3, 4, 3] }, matahari: lampu(0), sorot: lampu(140),
    };
    expect(pass.pakai(b)).toBe(true);
    const u = pass.uniforms;
    expect(u.uDensity.value).toBe(1.4);
    expect(u.uG.value).toBe(0.5);
    expect(u.uGain.value).toBe(2);
    expect(u.uBoxMax.value.toArray()).toEqual([3, 4, 3]);
    expect(u.uDrift.value.x).toBeCloseTo(3 * 0.05, 9); // 1003 % 1000 = 3 detik: float tak melar seiring waktu main
    expect(pass.pakai({ ...b, sorot: lampu(0) })).toBe(false); // tak ada lampu menyala: pass dilewati
    expect(pass.pakai({ ...b, matahari: lampu(2), sorot: null })).toBe(true);
    pass.dispose();
  });

  it('petaKosong: sampler bayangan selalu punya DepthTexture ber-compare (tanpa itu draw dibuang GL)', () => {
    const pass = new BerkasSinarPass({}, { target: null });
    expect(pass.petaKosong.compareFunction).toBe(LESS_EQUAL);
    expect(pass.petaKosong.version).toBeGreaterThan(0); // needsUpdate: DepthTexture mandiri harus diunggah
    expect(pass.uniforms.tSunShadow.value).toBe(pass.petaKosong);
    expect(pass.uniforms.tSpotShadow.value).toBe(pass.petaKosong);
    pass.dispose();
  });
});
