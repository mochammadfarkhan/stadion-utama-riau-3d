import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  MIXAMO_ROLES, POSE_ROLES, animHipsHeight, boneKey, createMixamoFactory, loadMixamoAssets, pickMixamoId, resolvePoseRole,
  retargetClip, splitTrack,
} from '../src/entities/Mixamo.js';
import { createMixamoRider } from '../src/entities/Mixamo.rider.js';
import { createMixamoKit, pickWeighted, STUDENT_WEIGHT } from '../src/entities/Mixamo.kit.js';
import { POSE_IDS } from '../src/entities/Humanoid.poses.js';

const PARENT = {
  Spine: 'Hips', Spine1: 'Spine', Spine2: 'Spine1', Neck: 'Spine2', Head: 'Neck',
  RightShoulder: 'Spine2', RightArm: 'RightShoulder', RightForeArm: 'RightArm', RightHand: 'RightForeArm',
  LeftShoulder: 'Spine2', LeftArm: 'LeftShoulder', LeftForeArm: 'LeftArm', LeftHand: 'LeftForeArm',
  RightUpLeg: 'Hips', RightLeg: 'RightUpLeg', RightFoot: 'RightLeg', LeftUpLeg: 'Hips', LeftLeg: 'LeftUpLeg', LeftFoot: 'LeftLeg',
};
const OFFSET = {
  Spine: [0, 0.1, 0], Spine1: [0, 0.1, 0], Spine2: [0, 0.1, 0], Neck: [0, 0.2, 0], Head: [0, 0.1, 0],
  RightShoulder: [-0.1, 0.1, 0], RightArm: [-0.15, 0, 0], RightForeArm: [-0.25, 0, 0], RightHand: [-0.25, 0, 0],
  LeftShoulder: [0.1, 0.1, 0], LeftArm: [0.15, 0, 0], LeftForeArm: [0.25, 0, 0], LeftHand: [0.25, 0, 0],
  RightUpLeg: [-0.1, -0.05, 0], RightLeg: [0, -0.45, 0], RightFoot: [0, -0.45, 0],
  LeftUpLeg: [0.1, -0.05, 0], LeftLeg: [0, -0.45, 0], LeftFoot: [0, -0.45, 0],
};
const NAMES = ['Hips', ...Object.keys(PARENT)];

/** Root GLB tiruan: scene → Armature → tulang bernama seperti hasil GLTFLoader ("mixamorigHips"), tulang tangan ber-rotasi rest. */
function fakeRig(hipsY, { skinned = true, hijab = false, withMesh = true } = {}) {
  const root = new THREE.Group();
  const arm = new THREE.Group();
  arm.name = 'Armature';
  root.add(arm);
  const bones = {};
  for (const n of NAMES) {
    const b = new THREE.Bone();
    b.name = `mixamorig${n}`;
    if (n === 'Hips') b.position.set(0, hipsY, 0);
    else b.position.set(...OFFSET[n]);
    if (n.endsWith('Hand')) b.rotation.set(0.4, -0.3, n.startsWith('Right') ? 1.1 : -1.1); // roll tulang bukan identitas
    bones[n] = b;
    (PARENT[n] ? bones[PARENT[n]] : arm).add(b);
  }
  root.updateMatrixWorld(true);
  if (!withMesh) return root;
  const mesh = (name, color) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 0, 0.1, 1, 0, 0, 1.1, 0], 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0], 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
    const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ color, name: `${name}-mat` }));
    m.name = name;
    root.add(m);
    if (skinned) m.bind(new THREE.Skeleton(NAMES.map((n) => bones[n])));
    return m;
  };
  mesh('body', 0xffffff);
  if (hijab) mesh('hijab', 0xffffff);
  return root;
}

const track = (name, values, times = [0, 1]) => (name.endsWith('quaternion')
  ? new THREE.QuaternionKeyframeTrack(name, times, values)
  : new THREE.VectorKeyframeTrack(name, times, values));
const ID = [0, 0, 0, 1];

function fakeAnim() {
  const root = fakeRig(0.9, { withMesh: false });
  root.animations = [
    new THREE.AnimationClip('idle', 1, [track('mixamorigHips.position', [0, 0.9, 0, 0, 0.9, 0]), track('mixamorigSpine.quaternion', [...ID, ...ID])]),
    new THREE.AnimationClip('walk', 1, [
      track('mixamorigHips.position', [0, 0.9, 0, 0, 1.0, 0]),
      track('mixamorigHips.quaternion', [...ID, ...ID]),
      track('mixamorigHead.position', [0, 0.1, 0, 0, 0.1, 0]),
      track('mixamorigSpine.scale', [1, 1, 1, 1, 1, 1]),
    ]),
    new THREE.AnimationClip('sitChair', 2, [track('mixamorigHips.position', [0, 0.45, 0, 0, 0.45, 0], [0, 2])]),
  ];
  return root;
}

const MANIFEST = {
  version: 1,
  anim: 'anim.glb',
  karakter: {
    james: { g: 'p', glb: 'james.glb', hijab: null, pinggul: 1 },
    louise: { g: 'w', glb: 'louise.glb', hijab: 'louise-hijab.glb', pinggul: 0.95 },
  },
};
const assets = () => ({
  manifest: MANIFEST,
  anim: fakeAnim(),
  karakter: { james: fakeRig(1), louise: fakeRig(0.95), 'louise-hijab': fakeRig(0.95, { hijab: true }) },
});

afterEach(() => vi.unstubAllGlobals());

describe('Mixamo: fungsi murni', () => {
  it('boneKey & splitTrack menerima nama berawalan ":" maupun hasil GLTFLoader', () => {
    expect(boneKey('mixamorig:Hips')).toBe('Hips');
    expect(boneKey('mixamorigLeftHand')).toBe('LeftHand');
    expect(boneKey('Hips')).toBe('Hips');
    expect(boneKey(undefined)).toBe('');
    expect(splitTrack('mixamorigHips.quaternion')).toEqual({ node: 'mixamorigHips', prop: 'quaternion' });
    expect(splitTrack('tanpa-titik')).toEqual({ node: 'tanpa-titik', prop: '' });
  });

  it('retargetClip: posisi Hips diskalakan, posisi tulang lain & skala dibuang, putar utuh, sumber tak berubah', () => {
    const clip = fakeAnim().animations[1];
    const before = [...clip.tracks[0].values];
    const out = retargetClip(clip, 2);
    expect(out.name).toBe('walk');
    expect(out.duration).toBe(1);
    expect(out.tracks.map((t) => t.name)).toEqual(['mixamorigHips.position', 'mixamorigHips.quaternion']);
    [0, 1.8, 0, 0, 2, 0].forEach((v, i) => expect(out.tracks[0].values[i]).toBeCloseTo(v, 5)); // Float32
    expect([...clip.tracks[0].values]).toEqual(before);
    expect([...retargetClip(clip, Number.NaN).tracks[0].values]).toEqual(before); // skala tak sah → 1
  });

  it('animHipsHeight: rata-rata y Hips klip idle, cadangan posisi rest', () => {
    const clips = new Map(fakeAnim().animations.map((c) => [c.name, c]));
    expect(animHipsHeight(clips, 5)).toBeCloseTo(0.9);
    expect(animHipsHeight(new Map(), 0.97)).toBe(0.97);
    const noPos = new Map([['idle', new THREE.AnimationClip('idle', 1, [])]]);
    expect(animHipsHeight(noPos, 1.02)).toBe(1.02);
  });

  it('resolvePoseRole: pilihan setara bergantian, lalu cadangan; semua pose sekre terpetakan', () => {
    const has = (list) => (r) => list.includes(r);
    expect(resolvePoseRole('sitCrossLegged', has(['sitFloor', 'sitChair', 'idle']))).toBe('sitFloor');
    expect(resolvePoseRole('sitCrossLegged', has(['sitChair', 'idle']))).toBe('sitChair');
    expect(resolvePoseRole('sitCrossLegged', has(['idle']))).toBe('idle');
    expect(resolvePoseRole('sitChairTyping', has(['typing', 'write']), 0)).toBe('typing');
    expect(resolvePoseRole('sitChairTyping', has(['typing', 'write']), 1)).toBe('write');
    expect(resolvePoseRole('sitChairTyping', has(['typing']), 1)).toBe('typing');
    expect(resolvePoseRole('writeBoard', has(['write', 'talk', 'idle']))).toBe('talk'); // menulis duduk ≠ menulis di papan
    expect(resolvePoseRole('lieDown', has([]))).toBeNull();
    expect(resolvePoseRole('tidakDikenal', has(['idle']))).toBe('idle');
    for (const id of POSE_IDS) expect(POSE_ROLES[id], `pose ${id} belum dipetakan ke klip Mixamo`).toBeDefined();
    for (const [prefer, fallback] of Object.values(POSE_ROLES)) {
      for (const r of [...prefer, ...fallback]) expect(MIXAMO_ROLES).toContain(r);
    }
  });

  it('pickMixamoId: deterministik, melingkar, aman untuk daftar kosong/indeks negatif', () => {
    expect(pickMixamoId(['a', 'b', 'c'], 4)).toBe('b');
    expect(pickMixamoId(['a', 'b', 'c'], -1)).toBe('b');
    expect(pickMixamoId(['a'], 7)).toBe('a');
    expect(pickMixamoId([], 3)).toBeNull();
  });
});

describe('Mixamo: factory & aktor (rangka sintetis)', () => {
  it('factory null bila karakter/klip tak ada; daftar id menurut jenis kelamin', () => {
    expect(createMixamoFactory({ manifest: MANIFEST, karakter: {}, anim: fakeAnim() })).toBeNull();
    expect(createMixamoFactory({ manifest: MANIFEST, karakter: { james: fakeRig(1) }, anim: fakeRig(0.9, { withMesh: false }) })).toBeNull();
    const f = createMixamoFactory(assets());
    expect(f.ids()).toEqual(['james', 'louise']);
    expect(f.ids('w')).toEqual(['louise']);
    expect(f.ids('p')).toEqual(['james']);
    expect(f.hasHijab('louise')).toBe(true);
    expect(f.hasHijab('james')).toBe(false);
    expect(f.create('tidak-ada')).toBeNull();
  });

  it('jangkar properti: anak tulang, di titik tulang, orientasi dunia = root walau tulang berotasi', () => {
    const f = createMixamoFactory(assets());
    const h = f.create('james');
    h.group.updateMatrixWorld(true);
    for (const part of ['handR', 'handL', 'spine', 'head', 'hips', 'footR', 'footL']) expect(h.parts[part], part).toBeDefined();
    const bone = h.bones.get('RightHand');
    expect(h.parts.handR.parent).toBe(bone);
    expect(h.parts.handR.getWorldPosition(new THREE.Vector3()).distanceTo(bone.getWorldPosition(new THREE.Vector3()))).toBeLessThan(1e-6);
    expect(h.parts.handR.getWorldQuaternion(new THREE.Quaternion()).angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
    expect(bone.getWorldQuaternion(new THREE.Quaternion()).angleTo(new THREE.Quaternion())).toBeGreaterThan(0.5); // tulangnya memang berotasi
  });

  it('play: klip dikenai skala pinggul karakter, peran tak ada → idle, tanpa idle → false', () => {
    const f = createMixamoFactory(assets());
    const h = f.create('james'); // pinggul 1,0 vs kerangka anim 0,9 → skala 1,111
    expect(h.play('walk', 0.5, 1 / 60)).toBe(true);
    expect(h.bones.get('Hips').position.y).toBeCloseTo(0.95 * (1 / 0.9), 4);
    expect(h.play('tidakAda', 0.2, 1)).toBe(true); // dt 1 s melewati crossfade
    expect(h.bones.get('Hips').position.y).toBeCloseTo(1, 4); // idle: 0,9 × 1,111
    const g = f.create('louise'); // pinggul 0,95
    g.play('sitChair', 1, 1 / 60);
    expect(g.bones.get('Hips').position.y).toBeCloseTo(0.45 * (0.95 / 0.9), 4);
    const only = createMixamoFactory({ ...assets(), anim: (() => { const a = fakeAnim(); a.animations = [a.animations[1]]; return a; })() });
    expect(only.create('james').play('idle', 0, 1 / 60)).toBe(false);
  });

  it('crossfade: klip berganti → bobot lama turun, baru naik; waktu berulang (loop)', () => {
    const f = createMixamoFactory(assets());
    const h = f.create('james');
    h.play('walk', 0, 0);
    h.play('sitChair', 0, 0.1);
    const w = (role) => h.actions.get(role).weight;
    expect(w('sitChair')).toBeCloseTo(1 - (0.25 - 0.1) / 0.25, 5);
    expect(w('walk')).toBeCloseTo((0.25 - 0.1) / 0.25, 5);
    h.play('sitChair', 0, 1);
    expect(w('sitChair')).toBe(1);
    expect(w('walk')).toBe(0);
    h.play('walk', 2.25, 1 / 60); // klip walk 1 s → fase 0,25
    expect(h.actions.get('walk').time).toBeCloseTo(0.25, 5);
  });

  it('bahan: dibagi antar aktor karakter sama; tint & hijab per aktor; varian hijab punya mesh hijab', () => {
    const f = createMixamoFactory(assets());
    const a = f.create('james');
    const b = f.create('james');
    expect(a.skinned.material).toBe(b.skinned.material);
    expect(a.skinned.material.isMeshLambertMaterial).toBe(true);
    expect(a.hijabMesh).toBeNull();
    const t = f.create('james', { tint: 0.5 });
    expect(t.skinned.material).not.toBe(a.skinned.material);
    expect(t.skinned.material.color.r).toBeCloseTo(0.5, 5);
    expect(a.skinned.material.color.r).toBeCloseTo(1, 5); // bahan bersama tak tersentuh
    const hj = f.create('louise', { hijab: 0x8e44ad });
    expect(hj.hijabMesh).not.toBeNull();
    expect(hj.hijabMesh.material.color.getHex()).toBe(0x8e44ad);
    expect(f.create('louise').hijabMesh).toBeNull();
    expect(f.create('james', { hijab: 0x16a085 }).hijabMesh).toBeNull(); // james tak punya varian hijab
    expect(hj.skinned.name).toBe('body');
  });

  it('klon saling lepas: rangka beda, dispose melepas dari induk dan aman dipanggil dua kali', () => {
    const f = createMixamoFactory(assets());
    const a = f.create('james');
    const b = f.create('james');
    expect(a.skinned.skeleton).not.toBe(b.skinned.skeleton);
    expect(a.bones.get('Hips')).not.toBe(b.bones.get('Hips'));
    const scene = new THREE.Group();
    scene.add(a.group);
    a.play('walk', 0.3, 0.016);
    a.dispose();
    expect(a.group.parent).toBeNull();
    expect(() => a.dispose()).not.toThrow();
    b.play('walk', 0.8, 0.016);
    expect(b.bones.get('Hips').position.y).toBeGreaterThan(0.95);
  });
});

describe('loadMixamoAssets', () => {
  it('manifest tak ada / fetch gagal → null diam-diam', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false }));
    await expect(loadMixamoAssets(async () => { throw new Error('tak boleh dipanggil'); }, '/')).resolves.toBeNull();
    vi.stubGlobal('fetch', async () => { throw new TypeError('network'); });
    await expect(loadMixamoAssets(async () => null, '/')).resolves.toBeNull();
  });

  it('memuat anim + tiap karakter (+ varian hijab) dari folder manifest', async () => {
    vi.stubGlobal('fetch', async (url) => ({ ok: true, json: async () => ({ ...MANIFEST, _url: url }) }));
    const asked = [];
    const loaded = await loadMixamoAssets(async (p) => { asked.push(p); return { path: p }; }, '/pages/', 'models/uji/');
    expect(asked.sort()).toEqual(['models/uji/anim.glb', 'models/uji/james.glb', 'models/uji/louise-hijab.glb', 'models/uji/louise.glb']);
    expect(loaded.anim).toEqual({ path: 'models/uji/anim.glb' });
    expect(Object.keys(loaded.karakter).sort()).toEqual(['james', 'louise', 'louise-hijab']);
    expect(loaded.karakter['louise-hijab']).toEqual({ path: 'models/uji/louise-hijab.glb' });
  });

  it('satu GLB gagal → null (+ peringatan), bukan setengah termuat', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => MANIFEST }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(loadMixamoAssets(async (p) => { if (p.includes('james')) throw new Error('404'); return {}; }, '/')).resolves.toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('Mixamo: pengendara (Bicycle) dan kit NPC kampus', () => {
  const rigFactory = () => createMixamoFactory(assets());

  it('cycle: telapak kaki mencapai pedal (IK), tulang tak hilang, jangkar tangan kanan ada', () => {
    const f = rigFactory();
    const r = createMixamoRider(f, 'james');
    expect(r.mixamo).toBe(true);
    expect(r.parts.body.userData.baseY).toBeGreaterThan(0.5);
    expect(r.parts.handR).toBeTruthy();
    const geo = { crankR: 0.17, bbY: -0.58, bbZ: 0.28 };
    r.cycle(0, geo);
    r.group.updateMatrixWorld(true);
    const at = (k) => r.actor.root.worldToLocal(r.actor.bones.get(k).getWorldPosition(new THREE.Vector3()));
    const hips = at('Hips');
    // pedal kiri di bawah (sudut 0): y = bbY − crankR − 0,08 (SEAT_EXTRA), z = bbZ
    expect(at('LeftFoot').y - hips.y).toBeCloseTo(-0.58 - 0.08 - 0.17, 1);
    expect(at('LeftFoot').z - hips.z).toBeCloseTo(0.28, 1);
    expect(at('RightFoot').y - hips.y).toBeCloseTo(-0.58 - 0.08 + 0.17, 1); // pedal kanan di atas
    expect(Number.isFinite(at('RightHand').x)).toBe(true);
    r.cycle(Math.PI, geo); // sudut berikutnya tetap stabil (tanpa NaN)
    expect(Number.isFinite(at('LeftFoot').y)).toBe(true);
  });

  it('use/carry/walk/idle tidak melempar; panjang tulang tetap (hanya rotasi)', () => {
    const r = createMixamoRider(rigFactory(), 'james');
    const len = () => r.actor.bones.get('RightLeg').position.length();
    const l0 = len();
    for (const style of ['cangkul', 'gembor', 'raih']) r.use(0.5, style);
    r.carry();
    r.walk(0.4);
    r.idle(1.2);
    expect(len()).toBeCloseTo(l0, 6);
    expect(createMixamoRider(null)).toBeNull();
  });

  it('kit: pelajar/satpam Mixamo bernama mixamo:, jalan/diam/duduk memainkan klip; non-Mixamo diteruskan ke fallback', () => {
    const fb = {
      createStudent: vi.fn(() => ({ fallback: true, group: new THREE.Group() })), createGuard: vi.fn(() => ({ fallback: true })),
      createLod: () => ({ addFrom: vi.fn(), update: vi.fn() }), walk: vi.fn(), idle: vi.fn(), pose: vi.fn(), dispose: vi.fn(),
    };
    const kit = createMixamoKit({ factory: rigFactory(), fallback: fb });
    const h = kit.createStudent(7);
    expect(h.mixamo).toBe(true);
    expect(h.group.children[0].name.startsWith('mixamo:')).toBe(true);
    kit.walk(h, 1);
    expect(h.current?.getClip().name).toBe('walk');
    kit.pose(h, 'sitChairTyping', 1); // klip typing tak ada di aset tiruan → sitChair
    expect(h.current?.getClip().name).toBe('sitChair');
    expect(kit.canSit(h)).toBe(true);
    const old = { fallback: true };
    kit.walk(old, 1);
    expect(fb.walk).toHaveBeenCalledWith(old, 1);
    kit.dispose(h);
    expect(createMixamoKit({ factory: null, fallback: fb }).createStudent(1).fallback).toBe(true);
    expect(createMixamoKit({ factory: rigFactory(), fallback: fb, enabled: () => false }).createGuard(1).fallback).toBe(true);
  });

  it('pickWeighted: deterministik, bobot 0 tak pernah terpilih, bobot besar lebih sering', () => {
    const ids = ['pria1', 'pria4', 'wanita3'];
    let n = 0;
    const counts = { pria1: 0, pria4: 0, wanita3: 0 };
    for (let i = 0; i < 2000; i += 1) { n = (n * 1103515245 + 12345) % 2147483648; counts[pickWeighted(() => n / 2147483648, ids)] += 1; }
    expect(counts.wanita3).toBe(0);
    expect(counts.pria1).toBeGreaterThan(counts.pria4 * 2);
    expect(pickWeighted(() => 0.5, ['wanita3'], STUDENT_WEIGHT)).toBeNull();
  });
});
