import { describe, it, expect } from 'vitest';
import { BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial } from 'three';
import { createMaskGrid, resetGrid, bakeMask, packMask } from '../src/world/GrassLebat.mask.js';

/** Persegi datar [-h, h]² di ketinggian y. */
function quad(h, y, splat = null) {
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute([-h, y, -h, h, y, -h, h, y, h, -h, y, h], 3));
  if (splat) geo.setAttribute('splat', new Float32BufferAttribute([0, 1, 2, 3].flatMap(() => splat), 4));
  geo.setIndex([0, 2, 1, 0, 3, 2]);
  const mesh = new Mesh(geo, new MeshBasicMaterial());
  mesh.updateMatrixWorld(true);
  return mesh;
}

function bake(items, opts) {
  const grid = createMaskGrid(32, 16); // texel 0,5 m
  resetGrid(grid, 0, 0);
  for (const step of bakeMask(grid, items, opts)) void step;
  const out = new Float32Array(32 * 32 * 2);
  for (const step of packMask(grid, out, 0, (v) => v)) void step;
  const at = (x, z) => {
    const i = Math.floor((x + 8) * 2);
    const j = Math.floor((z + 8) * 2);
    return { h: out[(j * 32 + i) * 2], g: out[(j * 32 + i) * 2 + 1] };
  };
  return at;
}

describe('masker rumput lebat', () => {
  it('terrain bersplat memberi tinggi + faktor (rumput + kota); lapisan tipis di atasnya menutup', () => {
    const at = bake([
      { mesh: quad(8, 2, [0.25, 0.5, 0, 0.25]), kind: 'splat', factor: 1 },
      { mesh: quad(2, 2.04), kind: 'tutup', factor: 0 },
    ]);
    expect(at(5, 5).h).toBeCloseTo(2);
    expect(at(5, 5).g).toBeCloseTo(0.5);
    expect(at(0, 0).g).toBe(0); // paving
  });

  it('atap tinggi dan lapisan di bawah tanah tidak menutup; footprint gedung menutup', () => {
    const at = bake([
      { mesh: quad(8, 0), kind: 'rumput', factor: 1 },
      { mesh: quad(2, 4), kind: 'tutup', factor: 0 },
      { mesh: quad(8, -0.05), kind: 'tutup', factor: 0 },
    ], { rings: [[[4, 4], [7, 4], [7, 7], [4, 7]]] });
    expect(at(0, 0).g).toBe(1);
    expect(at(5.5, 5.5).g).toBe(0);
  });

  it('allow: batas dicek per texel, bagian dalam & luar penuh', () => {
    const at = bake([{ mesh: quad(8, 0), kind: 'rumput', factor: 1 }], { allow: (x, z) => Math.hypot(x, z) > 3.1 });
    for (let x = -7.25; x < 7.5; x += 0.5) {
      for (let z = -7.25; z < 7.5; z += 0.5) {
        const r = Math.hypot(x, z);
        if (r < 3) expect(at(x, z).g, `${x},${z}`).toBe(0);
        if (r > 4) expect(at(x, z).g, `${x},${z}`).toBe(1); // penutup dilebarkan 1 texel
      }
    }
  });
});
