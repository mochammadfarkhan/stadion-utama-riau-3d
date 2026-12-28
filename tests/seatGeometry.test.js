import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { SEAT_LOD, createFarSeatGeometry, createSeatGeometry, updateSeatLod } from '../src/world/stadium/Tribune.seats.js';

const triCount = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;

describe('createSeatGeometry', () => {
  it('membuang sisi yang tak pernah terlihat: ≤ 18 segitiga (dulu 24)', () => {
    expect(triCount(createSeatGeometry())).toBeLessThanOrEqual(18);
  });
  it('dimensi tidak berubah (bounding box sama dengan dua balok asli)', () => {
    const g = createSeatGeometry();
    g.computeBoundingBox();
    const size = g.boundingBox.getSize(new THREE.Vector3());
    expect(size.y).toBeCloseTo(0.89 - 0.39, 3);   // dasar dudukan 0.39 .. puncak sandaran 0.89
    expect(size.z).toBeCloseTo(0.23 - -0.225, 3); // depan dudukan .. belakang sandaran
  });
  it('skala VIP menskalakan semua dimensi', () => {
    const a = createSeatGeometry(); const b = createSeatGeometry(2);
    a.computeBoundingBox(); b.computeBoundingBox();
    expect(b.boundingBox.max.y / a.boundingBox.max.y).toBeCloseTo(2, 3);
  });
  it('semua normal terdefinisi (pencahayaan benar)', () => {
    expect(createSeatGeometry().attributes.normal.count).toBe(createSeatGeometry().attributes.position.count);
  });
});

describe('LOD kursi tribun', () => {
  it('kursi jauh ≤ 8 segitiga dengan tinggi sama', () => {
    const far = createFarSeatGeometry();
    const near = createSeatGeometry();
    far.computeBoundingBox(); near.computeBoundingBox();
    expect(triCount(far)).toBeLessThanOrEqual(8);
    expect(far.boundingBox.max.y).toBeCloseTo(near.boundingBox.max.y, 5);
  });
  it('ganti geometri menurut jarak ke tepi sektor, dengan histeresis', () => {
    const near = createSeatGeometry();
    const far = createFarSeatGeometry();
    const m = new THREE.Mesh(near);
    m.boundingSphere = new THREE.Sphere(new THREE.Vector3(100, 0, 0), 20);
    const at = (gap) => { updateSeatLod([m], near, far, { x: 100 - 20 - gap, z: 0 }); return m.geometry; };
    expect(at(10)).toBe(near);
    expect(at((SEAT_LOD.near + SEAT_LOD.far) / 2)).toBe(near);
    expect(at(SEAT_LOD.far + 1)).toBe(far);
    expect(at((SEAT_LOD.near + SEAT_LOD.far) / 2)).toBe(far);
    expect(at(SEAT_LOD.near - 1)).toBe(near);
  });
});
