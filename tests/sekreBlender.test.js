import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { BLENDER_ASET, GLB_ASET, ROOM, REAR, ASET, ordnerSlots } from '../src/interiors/sekre/data.js';
import { itemMatrix, bakeGeometry, mergeR29, r29Aktif } from '../src/interiors/sekre/perabot/blenderAset.js';

const tri = (mat) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setIndex([0, 1, 2]);
  const mesh = new THREE.Mesh(g, mat);
  const root = new THREE.Group();
  root.add(mesh);
  return root;
};
/** Kotak batas GLB (koordinat glTF Y-atas) dari min/max aksesor POSITION; node ekspor R29 tanpa transform. */
function glbBox(path) {
  const buf = readFileSync(path);
  const json = JSON.parse(buf.toString('utf8', 20, 20 + buf.readUInt32LE(12)));
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  expect(json.nodes.every((n) => !n.translation && !n.rotation && !n.scale)).toBe(true);
  for (const mesh of json.meshes) {
    for (const p of mesh.primitives) {
      const acc = json.accessors[p.attributes.POSITION];
      for (let i = 0; i < 3; i += 1) {
        lo[i] = Math.min(lo[i], acc.min[i]);
        hi[i] = Math.max(hi[i], acc.max[i]);
      }
    }
  }
  return { w: hi[0] - lo[0], h: hi[1] - lo[1], d: hi[2] - lo[2], lo, hi };
}
const faceNormal = (g) => {
  const p = g.attributes.position;
  const i = g.index ? [0, 1, 2].map((k) => g.index.getX(k)) : [0, 1, 2];
  const [a, b, c] = i.map((k) => new THREE.Vector3().fromBufferAttribute(p, k));
  return b.sub(a).cross(c.sub(a)).normalize();
};

describe('R29 Jalur A: model Blender sekre', () => {
  it('?sekrelama mematikan model R29 (bidikan A/B)', () => {
    expect(r29Aktif('')).toBe(true);
    expect(r29Aktif('?sekrelama')).toBe(false);
    expect(r29Aktif('?a=1&sekrelama=1')).toBe(false);
  });

  it('itemMatrix = konvensi placed(): hadap 0 → depan model (−Z lokal) menghadap +Z ruang; hadap π → sumbu ruang', () => {
    const front = new THREE.Vector3(0, 0, -1).applyMatrix4(itemMatrix({ x: 0, y: 0, z: 0, hadap: 0 }));
    expect(front.z).toBeCloseTo(1, 6);
    const id = new THREE.Vector3(1, 2, 3).applyMatrix4(itemMatrix({ x: 0, y: 0, z: 0, hadap: Math.PI }));
    expect([id.x, id.y, id.z].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([1, 2, 3]);
  });

  it('cermin membalik urutan sudut sehingga muka tetap searah normalnya', () => {
    const root = tri(new THREE.MeshStandardMaterial());
    const mesh = root.children[0];
    const g = bakeGeometry(mesh.geometry, itemMatrix({ x: 0.85, y: 0, z: -3, hadap: -Math.PI, cermin: true }));
    const n = new THREE.Vector3().fromBufferAttribute(g.attributes.normal, 0);
    expect(faceNormal(g).dot(n)).toBeGreaterThan(0.99);
    expect(g.attributes.color.itemSize).toBe(3);
    expect(g.attributes.uv.count).toBe(3);
  });

  it('material sekelas dari GLB berbeda digabung jadi satu mesh; kelas kain memakai bahan sekre', () => {
    const catA = new THREE.MeshStandardMaterial({ name: 'r29:cat' });
    const catB = new THREE.MeshStandardMaterial({ name: 'r29:cat' });
    const kain = new THREE.MeshStandardMaterial({ name: 'r29:kain' });
    const sekreKain = new THREE.MeshStandardMaterial({ name: 'sekre:kain' });
    const one = { x: 0, y: 0, z: 0, hadap: 0 };
    const group = mergeR29([
      { key: 'a', root: tri(catA), items: [one, { ...one, x: 1 }] },
      { key: 'b', root: tri(catB), items: [one] },
      { key: 'c', root: tri(kain), items: [one] },
    ], { kain: sekreKain });
    expect(group.children.map((m) => m.name).sort()).toEqual(['r29:cat', 'r29:kain']);
    const cat = group.children.find((m) => m.name === 'r29:cat');
    expect(cat.geometry.index.count).toBe(9);
    expect(group.children.find((m) => m.name === 'r29:kain').material).toBe(sekreKain);
  });

  it('map ordner R29 berimpit dengan kotak lama (label atlas boards.js tetap di punggung, termasuk yang miring)', () => {
    const slots = ordnerSlots();
    BLENDER_ASET.ordner.items.forEach((it, i) => {
      const s = slots[i];
      const label = new THREE.Vector3(0, 0.2, -0.15).applyMatrix4(itemMatrix(it)); // alas model = 0, punggung di −Z
      const lama = new THREE.Vector3(0, 0.04, -0.15).applyEuler(new THREE.Euler(0, 0, s.miring)).add(new THREE.Vector3(s.x, s.y + 0.16, s.z));
      expect(label.distanceTo(lama)).toBeLessThan(1e-6);
      expect(it.warna).toBe(s.warna);
    });
    expect(BLENDER_ASET.ordner.tint).toBe('r29:plastik');
  });

  it('ukuran GLB R29 muat di dim katalog / kotak tabrakan (toleransi gagang & lis)', () => {
    const cek = [
      ['s09-lemari-arsip', ASET.S09.dim, 0.03], ['s10-map-ordner', ASET.S10.dim, 0.005], ['s22-matras-busa', ASET.S22.dim, 0.001],
      ['s23-bantal-duduk', ASET.S23.dim, 0.006], ['sekre-sofa-kulit', { w: 2.2, d: 0.9, h: 0.9 }, 0.01],
      ['s30-daun-pintu', { w: ASET.S30.dim.w, d: 0.2, h: ASET.S30.dim.h }, 0.01], ['s19-gitar-akustik', ASET.S19.dim, 0.012],
      ['s07-piala-cawan', ASET.S07.dim, 0.01], ['s07-piala-tiang', ASET.S07.dim, 0.01], ['s07-piala-mangkuk', ASET.S07.dim, 0.01],
      ['s12-spanduk', ASET.S12.dim, 0.01], ['s20-tas-ransel-r29', ASET.S20.dim, 0.06],
    ];
    for (const [nama, dim, tol] of cek) {
      const b = glbBox(join('public', 'models', 'unri', `${nama}.glb`));
      expect([nama, b.w, b.d, b.h].join(' ')).toBe(nama + ' ' + [Math.min(b.w, dim.w + tol), Math.min(b.d, dim.d + tol), Math.min(b.h, dim.h + tol)].join(' '));
      expect(b.lo[1]).toBeGreaterThan(-0.011); // alas di y ≈ 0
    }
  });

  it('BLENDER_ASET: GLB ada di public/, penempatan di dalam ruang/dinding, daun pintu = S30', () => {
    for (const spec of Object.values(BLENDER_ASET)) {
      expect(/^[a-z]/.test(spec.kunci) || spec.kunci in GLB_ASET).toBe(true); // kunci proc()/tanda boards, atau id kontainer GLB_ASET
      expect(existsSync(join('public', spec.glb))).toBe(true);
      for (const it of spec.items) {
        expect([it.x, it.y, it.z, it.hadap].every(Number.isFinite)).toBe(true);
        expect(Math.abs(it.x)).toBeLessThanOrEqual(ROOM.w / 2);
        expect(it.z).toBeGreaterThanOrEqual(-ROOM.d / 2 - ROOM.wall);
        expect(it.z).toBeLessThanOrEqual(REAR.zBack);
      }
    }
    expect(BLENDER_ASET.daunPintu.items.map((it) => it.x)).toEqual(ASET.S30.items.map((it) => it.x));
  });
});
