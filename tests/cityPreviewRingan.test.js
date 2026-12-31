import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createHiddenMatrixSkip, idleFrameCap, isPausedInPreview } from '../src/app/cityPreview.js';

describe('mode peta ringan', () => {
  it('batas FPS diam: hanya menurunkan, pilihan pemain dipulihkan', () => {
    expect(idleFrameCap(60, true)).toBe(30);
    expect(idleFrameCap(0, true)).toBe(30); // tanpa batas
    expect(idleFrameCap(30, true)).toBe(30);
    expect(idleFrameCap(60, false)).toBe(60);
  });
  it('hanya entitas & minimap yang dijeda', () => {
    expect(['entities.0', 'minimap'].every(isPausedInPreview)).toBe(true);
    expect(['city.stream', 'cityPreview', 'worldSound', 'unri.kehidupan'].some(isPausedInPreview)).toBe(false);
  });
  it('matriks subpohon tersembunyi dilewati; yang tampil lagi dan sesudah dipulihkan dihitung', () => {
    const scene = new THREE.Scene();
    const hidden = new THREE.Group();
    hidden.visible = false;
    for (let i = 0; i < 4; i += 1) hidden.add(new THREE.Object3D());
    scene.add(hidden);
    const skip = createHiddenMatrixSkip(3);
    skip.scan(scene);
    const child = hidden.children[0];
    child.position.x = 5;
    scene.updateMatrixWorld();
    expect(child.matrixWorld.elements[12]).toBe(0);
    hidden.visible = true;
    scene.updateMatrixWorld();
    expect(child.matrixWorld.elements[12]).toBe(5);
    hidden.visible = false;
    child.position.x = 7;
    skip.restore();
    expect(child.matrixWorld.elements[12]).toBe(7);
    expect(Object.hasOwn(hidden, 'updateMatrixWorld')).toBe(false);
  });
});
