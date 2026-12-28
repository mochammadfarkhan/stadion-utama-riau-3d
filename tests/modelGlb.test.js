import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createGlbLoader, prepare } from '../src/world/assets/models.js';
import { enableSkinnedCulling } from '../src/entities/skinnedCull.js';

const load = async (path) => {
  const b = readFileSync(new URL(`../public/models/${path}`, import.meta.url));
  const gltf = await createGlbLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '');
  return prepare(gltf.scene);
};

describe('GLB terkompresi meshopt', () => {
  it('normal kembali Float32 bersatuan sehingga bisa digabung dengan geometri prosedural', async () => {
    const root = await load('kendaraan/angkot.glb');
    let mesh = null;
    root.traverse((o) => { if (!mesh && o.isMesh) mesh = o; });
    const { position, normal } = mesh.geometry.attributes;
    expect(position.array).toBeInstanceOf(Float32Array);
    expect(normal.array).toBeInstanceOf(Float32Array);
    expect(new THREE.Vector3().fromBufferAttribute(normal, 0).length()).toBeCloseTo(1, 5);
    const polos = new THREE.BufferGeometry();
    polos.setAttribute('position', position);
    polos.setAttribute('normal', normal);
    const kotak = new THREE.BoxGeometry().toNonIndexed();
    kotak.deleteAttribute('uv');
    expect(mergeGeometries([mesh.geometry.index ? polos.setIndex(mesh.geometry.index).toNonIndexed() : polos, kotak])).not.toBeNull();
  });
  it('bola culling karakter memuat badan walau rebahan', () => {
    const geo = new THREE.BoxGeometry(0.4, 1.7, 0.3).translate(0, 0.85, 0);
    const n = geo.attributes.position.count;
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
    const bone = new THREE.Bone();
    const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
    mesh.add(bone);
    mesh.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton([bone]));
    enableSkinnedCulling(mesh);
    expect(mesh.frustumCulled).toBe(true);
    bone.rotation.x = Math.PI / 2; // rebah: kepala 1,7 m ke depan di atas lantai
    mesh.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i += 1) expect(mesh.boundingSphere.containsPoint(mesh.getVertexPosition(i, v))).toBe(true);
  });
});
