import { describe, it, expect, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import { paletteUv, mergeCrowd } from '../src/entities/Orang.kerumunan.js';
import { fuseSkinned } from '../src/entities/Orang.js';

/** Segitiga ber-skin; tiap verteks menempel penuh pada satu tulang. */
function skinnedGeo(bone) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0.1, 0.2, 0.5, 0.5, 1, 1], 2));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array([bone, 0, 0, 0, bone, 0, 0, 0, bone, 0, 0, 0]), 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  g.setIndex([0, 1, 2]);
  return g;
}

function person(map, x) {
  const group = new THREE.Group();
  const root = new THREE.Group();
  const bones = [new THREE.Bone(), new THREE.Bone()];
  bones[0].add(bones[1]);
  bones[1].position.y = 1;
  root.add(bones[0]);
  group.add(root);
  root.updateMatrixWorld(true);
  const skinned = new THREE.SkinnedMesh(skinnedGeo(1), new THREE.MeshLambertMaterial({ map }));
  root.add(skinned);
  skinned.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
  group.position.set(x, 0, 0);
  bones[1].rotation.z = 0.7;
  return { orang: true, group, root, skinned, bones };
}

afterEach(() => vi.unstubAllGlobals());

describe('kerumunan orang', () => {
  it('UV palet tetap di selnya, termasuk tepi 1 dan UV berulang', () => {
    expect(paletteUv(0.5, 0.5, 3, 2)).toEqual([0.75, 0.75]);
    expect(paletteUv(1, 0, 0, 2)[0]).toBeLessThan(0.5);
    expect(paletteUv(1.25, -0.25, 1, 2)).toEqual([0.625, 0.375]);
  });

  it('posisi tiap verteks sama persis dengan orang yang digambar sendiri; yang tersembunyi mengempis', () => {
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage() {} }) }) });
    const maps = [0, 1].map(() => Object.assign(new THREE.Texture(), { image: { width: 4, height: 4 } }));
    const parent = new THREE.Group();
    parent.position.set(100, 2, -50); // region ber-placement
    parent.rotation.y = 0.4;
    const people = [person(maps[0], 0), person(maps[1], 7), person(maps[0], -3)];
    people.forEach((p) => parent.add(p.group));
    parent.updateMatrixWorld(true);
    const own = people.map((p) => {
      p.skinned.skeleton.update();
      return [0, 1, 2].map((i) => p.skinned.localToWorld(p.skinned.getVertexPosition(i, new THREE.Vector3())));
    });

    const mesh = mergeCrowd(people, parent);
    parent.updateMatrixWorld(true);
    mesh.skeleton.update();
    expect(mesh.geometry.attributes.position.count).toBe(9);
    const at = (i) => mesh.localToWorld(mesh.getVertexPosition(i, new THREE.Vector3()));
    own.flat().forEach((want, i) => expect(at(i).distanceTo(want)).toBeLessThan(1e-4));
    const sphere = mesh.boundingSphere.clone().applyMatrix4(mesh.matrixWorld);
    own.flat().forEach((p) => expect(sphere.containsPoint(p)).toBe(true));

    people[1].root.visible = false;
    mesh.skeleton.update();
    expect([...mesh.skeleton.boneMatrices.slice(2 * 16, 4 * 16)].every((x) => x === 0)).toBe(true);
    expect(mesh.skeleton.boneMatrices[0]).not.toBe(0);
    people.forEach((p) => { p.root.visible = false; });
    parent.updateMatrixWorld(true);
    expect(mesh.visible).toBe(false);
  });

  it('aksesori menyatu ke badan hanya bila rig-nya sama', () => {
    const p = person(null, 0);
    const hat = new THREE.SkinnedMesh(skinnedGeo(0), p.skinned.material);
    p.root.add(hat);
    hat.bind(new THREE.Skeleton(p.bones, p.skinned.skeleton.boneInverses), new THREE.Matrix4());
    fuseSkinned(p.root);
    expect(hat.parent).toBe(null);
    expect(p.skinned.geometry.attributes.position.count).toBe(6);
    const other = person(null, 0);
    p.root.add(other.skinned);
    fuseSkinned(p.root);
    expect(other.skinned.parent).toBe(p.root);
  });
});
