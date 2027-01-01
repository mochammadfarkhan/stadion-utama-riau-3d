import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { applyOcclusionFade, FADE_UNIFORMS } from '../src/engine/occlusionFade.js';

describe('applyOcclusionFade', () => {
  it('menyisipkan fade ke shader Lambert dan tetap menjalankan patch lama', () => {
    const material = new THREE.MeshLambertMaterial();
    material.onBeforeCompile = (shader) => { shader.uniforms.uLama = { value: 1 }; };
    material.customProgramCacheKey = () => 'lama';
    applyOcclusionFade(material);

    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
    material.onBeforeCompile(shader);

    expect(shader.uniforms.uLama).toBeDefined();
    expect(shader.uniforms.uFadeOn).toBe(FADE_UNIFORMS.uFadeOn);
    expect(shader.vertexShader).toContain('vFadeWorld = (modelMatrix * fadeWorld).xyz');
    expect(shader.fragmentShader).toContain('discard');
    expect(shader.fragmentShader).toContain('varying vec3 vFadeWorld');
    expect(material.customProgramCacheKey()).toBe('lama|fade');
  });
});
