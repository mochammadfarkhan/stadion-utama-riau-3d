/**
 * Karakter + animasi Mixamo (jalur karakter buatan sendiri dihentikan 2026-11-29). FBX Mixamo dikonversi oleh
 * assets-src/blender/karakter/mixamo_convert.py → public/models/mixamo/ (manifest.json, <id>.glb, <id>-hijab.glb, anim.glb).
 * Rangka Mixamo (65 tulang "mixamorig:*"; GLTFLoader membuang ':' sehingga "mixamorigHips") BEDA dari 13 pivot Humanoid,
 * jadi aktor ini berdiri sendiri: SkeletonUtils.clone + AnimationMixer, dengan pola Orang.js. Antarmuka: group, parts
 * (jangkar properti), play(peran, t, dt), dispose().
 *
 * Kontrak aset: karakter menghadap +Z, meter, kaki di y=0, mesh "body" (+ "hijab" pada varian hijab); anim.glb berisi
 * klip per PERAN (MIXAMO_ROLES): track putar semua tulang + posisi Hips (absolut pada kerangka anim; di sini diskalakan
 * ke tinggi pinggul tiap karakter). Satu orang = 1 SkinnedMesh badan (+1 hijab); bahan Lambert agar gaya & biaya sama
 * dengan karakter lain.
 */
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { skipMatrixWhenHidden } from '../engine/hiddenSkip.js';
import { loopTime } from './Orang.js';
import { enableSkinnedCulling } from './skinnedCull.js';

export const MIXAMO_DIR = 'models/mixamo/';
export const MIXAMO_ROLES = Object.freeze(['idle', 'walk', 'run', 'sitChair', 'sitFloor', 'typing', 'talk', 'drink', 'guitar', 'lie', 'sitTalk', 'write']);
/** Laju gerak nominal klip "In Place" (m/s) untuk menyamakan langkah dengan laju pemain terukur dari ayunan kaki klip pria1 (tumpu 0,79/2,27; panjang langkah 0,98/1,75) lalu dibulatkan [INFERENSI]. */
export const MIXAMO_SPEED = Object.freeze({ walk: 0.9, run: 2 });
const CROSSFADE_S = 0.25;
/** Jangkar properti: nama bagian → tulang Mixamo (tanpa awalan). Jangkar berorientasi searah badan (lihat makeAnchor). */
const ANCHOR_BONES = Object.freeze({
  hips: 'Hips', spine: 'Spine1', head: 'Head', handR: 'RightHand', handL: 'LeftHand', footR: 'RightFoot', footL: 'LeftFoot',
});

/** "mixamorig:Hips" / "mixamorigHips" → "Hips". */
export const boneKey = (name) => String(name ?? '').replace(/^mixamorig:?/, '');

/** "mixamorigHips.quaternion" → { node, prop } (titik terakhir memisahkan properti). */
export function splitTrack(name) {
  const i = name.lastIndexOf('.');
  return i < 0 ? { node: name, prop: '' } : { node: name.slice(0, i), prop: name.slice(i + 1) };
}

/**
 * Klip bersama → klip untuk satu karakter: track putar semua tulang + posisi Hips dikali `scale` (tinggi pinggul
 * karakter ÷ tinggi pinggul kerangka anim); posisi tulang lain dan skala dibuang (panjang tulang beda antar karakter).
 * Murni; diekspor untuk tes.
 */
export function retargetClip(clip, scale = 1) {
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const tracks = [];
  for (const t of clip.tracks) {
    const { node, prop } = splitTrack(t.name);
    if (prop === 'quaternion') {
      tracks.push(t.clone());
    } else if (prop === 'position' && boneKey(node) === 'Hips') {
      const v = t.values.slice();
      for (let i = 0; i < v.length; i += 1) v[i] *= k;
      tracks.push(new THREE.VectorKeyframeTrack(t.name, t.times.slice(), v));
    }
  }
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

/** Tinggi pinggul "berdiri" kerangka anim: rata-rata y posisi Hips klip idle; cadangan = posisi rest. Murni. */
export function animHipsHeight(clips, restY = 1) {
  const idle = clips.get('idle');
  const tr = idle?.tracks.find((t) => t.name.endsWith('.position') && boneKey(splitTrack(t.name).node) === 'Hips');
  if (tr && tr.values.length >= 3) {
    const n = Math.floor(tr.values.length / 3);
    let sum = 0;
    for (let i = 0; i < n; i += 1) sum += tr.values[i * 3 + 1];
    if (sum / n > 0.3) return sum / n;
  }
  return restY;
}

/** Peran klip menurut poseId NPC sekre: [pilihan setara (dipilih menurut `variant`), cadangan berurutan]. */
export const POSE_ROLES = Object.freeze({
  sitCrossLegged: [['sitFloor'], ['sitChair', 'idle']],
  sitChairTyping: [['typing', 'write'], ['sitChair', 'idle']],
  guitarStrum: [['guitar'], ['sitFloor', 'idle']],
  lieDown: [['lie'], ['idle']],
  writeBoard: [['talk'], ['idle']],
  standTalk: [['talk'], ['idle']],
  drinkCup: [['drink'], ['talk', 'idle']],
});

/**
 * Peran klip yang dipakai untuk poseId bila tersedia: pilihan setara dulu (bergantian menurut `variant`), lalu
 * cadangan; null bila tak satu pun ada. Murni; `has(peran)` = apakah klip termuat.
 */
export function resolvePoseRole(poseId, has, variant = 0) {
  const [prefer, fallback] = POSE_ROLES[poseId] ?? [['idle'], []];
  const ok = prefer.filter(has);
  if (ok.length) return ok[Math.abs(Math.trunc(variant) || 0) % ok.length];
  return fallback.find(has) ?? null;
}

/** Pilih id karakter menurut jenis kelamin ('p'|'w') dan indeks (deterministik). Murni. */
export function pickMixamoId(ids, index = 0) {
  return ids.length ? ids[Math.abs(Math.trunc(index) || 0) % ids.length] : null;
}

/** Lambert dari bahan glTF (peta warna + alphaTest + sisi); `color` menimpa warna dasar. */
function lambertFrom(src, color = null) {
  const m = new THREE.MeshLambertMaterial({ map: src.map ?? null, side: src.side, alphaTest: src.alphaTest ?? 0 });
  if (color != null) m.color.set(color);
  else if (src.color) m.color.copy(src.color);
  m.name = `mixamo:${src.name || 'bahan'}`;
  return m;
}

/**
 * Jangkar di tulang: Object3D anak tulang yang orientasi DUNIA-nya sama dengan root saat pose rest (T-pose), posisinya
 * di titik tulang. Properti ditaruh di jangkar dengan sumbu intuitif (+Y atas, +Z depan, −X kanan karakter) tanpa
 * peduli roll sumbu tulang Mixamo.
 */
function makeAnchor(root, bone, name) {
  root.updateMatrixWorld(true);
  const qBone = bone.getWorldQuaternion(new THREE.Quaternion());
  const qRoot = root.getWorldQuaternion(new THREE.Quaternion());
  const anchor = new THREE.Object3D();
  anchor.name = `jangkar:${name}`;
  anchor.quaternion.copy(qRoot.invert().multiply(qBone)).invert();
  bone.add(anchor);
  return anchor;
}

function actionOf(h, role) {
  let a = h.actions.get(role);
  if (!a) {
    const clip = h.clips.get(role);
    if (!clip) return null;
    a = h.mixer.clipAction(clip);
    a.play();
    a.weight = 0;
    h.actions.set(role, a);
  }
  return a;
}

/** Ikat klip `role` ke rangka sebelum dipakai (ikatan pertama ±2–5 ms per klip; sekaligus untuk banyak orang = sentakan). */
export const siapkanKlip = (h, role) => { actionOf(h, role); };

/** Mainkan klip `role` pada fase t (detik klip), crossfade dari klip sebelumnya; peran tak ada → idle. */
export function playMixamo(h, role, t, dt = 1 / 60) {
  const a = actionOf(h, role) ?? actionOf(h, 'idle');
  if (!a) return false;
  if (h.current !== a) {
    h.prev = h.current;
    h.current = a;
    h.fade = h.prev ? CROSSFADE_S : 0;
  }
  h.fade = Math.max(0, (h.fade ?? 0) - dt);
  const k = h.fade > 0 ? 1 - h.fade / CROSSFADE_S : 1;
  for (const x of h.actions.values()) x.weight = x === a ? k : x === h.prev ? 1 - k : 0;
  a.time = loopTime(t, a.getClip().duration);
  h.mixer.update(0);
  return true;
}

/**
 * Aset termuat: { manifest, anim: Object3D (.animations), karakter: { id: Object3D, "id-hijab": Object3D } }.
 * @returns {object|null} factory, atau null bila aset tak lengkap
 */
export function createMixamoFactory({ manifest, karakter, anim }) {
  const ids = Object.keys(manifest?.karakter ?? {}).filter((id) => karakter?.[id]).sort();
  const rawClips = new Map((anim?.animations ?? []).map((c) => [c.name, c]));
  if (!ids.length || !rawClips.size) return null;
  let animRestY = 1;
  anim.traverse((o) => { if (o.isBone && boneKey(o.name) === 'Hips') animRestY = o.position.y; });
  const animHips = animHipsHeight(rawClips, animRestY);
  const clipCache = new Map();
  const clipsFor = (id, hipsY) => {
    let c = clipCache.get(id);
    if (!c) {
      const scale = hipsY > 0.3 && animHips > 0.3 ? hipsY / animHips : 1;
      c = new Map([...rawClips].map(([role, clip]) => [role, retargetClip(clip, scale)]));
      clipCache.set(id, c);
    }
    return c;
  };
  const mats = new Map();
  const material = (src, key, color = null) => {
    const k = `${src.uuid}|${key}`;
    if (!mats.has(k)) mats.set(k, lambertFrom(src, color));
    return mats.get(k);
  };

  return Object.freeze({
    /** Id karakter (urut abjad), disaring menurut jenis kelamin 'p'|'w' bila diberikan. */
    ids: (g = null) => ids.filter((id) => !g || manifest.karakter[id].g === g),
    has: (id) => ids.includes(id),
    hasHijab: (id) => Boolean(manifest.karakter[id]?.hijab && karakter[`${id}-hijab`]),
    clips: rawClips,
    hasRole: (role) => rawClips.has(role),
    /**
     * @param {string} id
     * @param {{hijab?: number|null, tint?: number|null}} [opts] hijab = warna (hex) → varian berhijab bila ada;
     *   tint = pengali kecerahan badan (0–1) untuk variasi antar NPC; tintColor = warna hex pengali (kaos berwarna).
     */
    create(id, { hijab = null, tint = null, tintColor = null } = {}) {
      const info = manifest.karakter[id];
      const wantHijab = hijab != null && this.hasHijab(id);
      const src = karakter[wantHijab ? `${id}-hijab` : id];
      if (!info || !src) return null;
      const root = cloneSkinned(src);
      root.name = `mixamo:${id}`;
      skipMatrixWhenHidden(root); // 65 tulang: jangan dihitung tiap frame selama tersembunyi
      let skinned = null;
      let hijabMesh = null;
      root.traverse((o) => {
        if (!o.isMesh) return;
        const isHijab = o.name.startsWith('hijab');
        const own = Array.isArray(o.material) ? o.material[0] : o.material;
        if (isHijab) {
          o.material = lambertFrom(own, hijab); // satu bahan per aktor: warna hijab beda tiap NPC
        } else if (tint != null || tintColor != null) {
          o.material = lambertFrom(own, tintColor);
          if (tint != null) o.material.color.multiplyScalar(tint);
        } else {
          o.material = material(own, 'badan'); // dibagi semua aktor karakter yang sama
        }
        o.castShadow = true;
        o.receiveShadow = false;
        if (isHijab) hijabMesh = o;
        else if (o.isSkinnedMesh && !skinned) skinned = o;
      });
      const bones = new Map();
      root.updateMatrixWorld(true);
      root.traverse((o) => {
        if (o.isBone) bones.set(boneKey(o.name), o);
        else if (o.isSkinnedMesh) enableSkinnedCulling(o);
      });
      const hipsY = bones.get('Hips')?.getWorldPosition(new THREE.Vector3()).y ?? info.pinggul ?? animHips;
      const parts = {};
      for (const [part, key] of Object.entries(ANCHOR_BONES)) {
        const b = bones.get(key);
        if (b) parts[part] = makeAnchor(root, b, part);
      }
      const group = new THREE.Group();
      group.add(root);
      const h = {
        mixamo: true, id, g: info.g, group, root, skinned, hijabMesh, bones, parts, clips: clipsFor(id, hipsY),
        mixer: new THREE.AnimationMixer(root), actions: new Map(), current: null, prev: null, fade: 0, skip: 0,
        has(role) { return this.clips.has(role); },
        play(role, t, dt) { return playMixamo(this, role, t, dt); },
        dispose() {
          this.mixer.stopAllAction();
          this.mixer.uncacheRoot(this.root);
          this.skinned?.skeleton.dispose();
          this.group.removeFromParent();
        },
      };
      return h;
    },
  });
}

/**
 * Muat manifest + semua GLB Mixamo (paralel). `loadModel(path)` = pemuat GLB proyek (root.animations terisi);
 * `baseUrl` = import.meta.env.BASE_URL. Manifest tak ada (aset belum dikonversi) → null diam-diam; galat lain → peringatan
 * + null (pemanggil memakai karakter lama).
 */
export async function loadMixamoAssets(loadModel, baseUrl = '/', dir = MIXAMO_DIR) {
  let manifest;
  try {
    const res = await fetch(`${baseUrl}${dir}manifest.json`);
    if (!res.ok) return null;
    manifest = await res.json();
  } catch {
    return null;
  }
  try {
    const files = Object.entries(manifest.karakter ?? {}).flatMap(([id, c]) => [
      [id, c.glb],
      ...(c.hijab ? [[`${id}-hijab`, c.hijab]] : []),
    ]);
    const [anim, ...roots] = await Promise.all([loadModel(`${dir}${manifest.anim}`), ...files.map(([, glb]) => loadModel(`${dir}${glb}`))]);
    return { manifest, anim, karakter: Object.fromEntries(files.map(([key], i) => [key, roots[i]])) };
  } catch (err) {
    console.warn('Aset Mixamo gagal dimuat; memakai karakter lama.', err);
    return null;
  }
}

// Registri factory untuk entitas yang dibuat jauh dari main.js (pemain jalan, NPC interior): main.js mengisinya sekali.
let registered = null;
/** @param {ReturnType<typeof createMixamoFactory>|null} f */
export function setMixamoFactory(f) { registered = f ?? null; }
export function getMixamoFactory() { return registered; }
