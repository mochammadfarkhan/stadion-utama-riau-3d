import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as THREE from 'three';
import { lightingPreset } from '../src/sim/dayCycle.js';

/**
 * Regresi "interior sekre putih pudar / hitam" (2026-11-29): lampu castShadow yang peta bayangannya belum pernah
 * dirender (shadow.map null) membuat three r186 mengikat tekstur kedalaman kosong TANPA compareFunction ke
 * sampler2DShadow larik → GL_INVALID_OPERATION, semua draw bahan ber-cahaya dibuang. Syarat aman: tiap lampu
 * castShadow dirender peta bayangannya pada frame bayangan pertama (autoUpdate atau needsUpdate).
 */
let createSekreLighting;
beforeAll(async () => {
  // createSorotSore menggambar cookie di canvas 2D: cukup tiruan minimal di Node.
  vi.stubGlobal('document', {
    createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
  });
  ({ createSekreLighting } = await import('../src/interiors/sekre/lighting.js'));
});
afterAll(() => vi.unstubAllGlobals());

const shadowLights = (group) => {
  const out = [];
  group.traverse((o) => { if (o.isLight && o.castShadow) out.push(o); });
  return out;
};
const willRender = (l) => l.shadow.autoUpdate || l.shadow.needsUpdate;

describe('cahaya sekre: peta bayangan tidak pernah kosong', () => {
  for (const hour of [9, 16, 21]) {
    it(`jam ${hour}: setiap lampu castShadow dirender pada frame bayangan pertama`, () => {
      const scene = new THREE.Scene();
      const light = createSekreLighting({ scene });
      light.update(0.016, { hour, preset: lightingPreset(hour) });
      const lamps = shadowLights(light.group);
      expect(lamps.length).toBeGreaterThan(0);
      for (const l of lamps) expect(willRender(l), `${l.type}:${l.name}`).toBe(true);
      light.dispose();
    });
  }
});
