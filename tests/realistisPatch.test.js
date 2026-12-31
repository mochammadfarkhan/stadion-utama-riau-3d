import { describe, expect, it } from 'vitest';
import { MeshLambertMaterial } from 'three';
import { pasangRealistis } from '../src/world/textures/permukaanDetail.js';
import { setStyleState } from '../src/engine/styleState.js';

describe('pasangRealistis', () => {
  it('mati = material persis semula; tiap nyala memakai kunci program baru (uniform tidak basi)', () => {
    const mat = new MeshLambertMaterial();
    const asliKunci = mat.customProgramCacheKey();
    pasangRealistis(mat, 'uji', { ubah: (f) => f });
    expect(Object.hasOwn(mat, 'onBeforeCompile')).toBe(false);
    setStyleState({ realistis: true });
    const pertama = mat.customProgramCacheKey();
    setStyleState({ realistis: false });
    expect(Object.hasOwn(mat, 'onBeforeCompile')).toBe(false);
    expect(mat.customProgramCacheKey()).toBe(asliKunci);
    setStyleState({ realistis: true });
    expect(mat.customProgramCacheKey()).not.toBe(pertama);
    mat.dispose();
    expect(Object.hasOwn(mat, 'onBeforeCompile')).toBe(false);
    setStyleState({ realistis: false });
  });
});
