/**
 * Kit NPC kampus berbasis karakter Mixamo (src/entities/Mixamo.js): antarmuka sama dengan createOrangKit
 * (createStudent/createGuard/createLod/walk/idle/pose/clearPose/canSit/dispose), jadi districts/unri/students.js dan
 * guards.js tidak berubah. NPC yang bukan Mixamo (cadangan Orang/Humanoid) diteruskan ke `fallback`.
 * Satu orang = SATU SkinnedMesh badan (+1 mesh hijab untuk wanita berhijab): ±1–2 draw call.
 */
import { MIXAMO_SPEED, resolvePoseRole, siapkanKlip } from './Mixamo.js';
import { makeRng } from './util.js';

/** Ambang LOD (m): klip tiap frame ≤ near, tiap 3 frame di antaranya, disembunyikan di luar far. */
export const MIXAMO_LOD = Object.freeze({ near: 35, far: 160 });
/** Peluang wanita berhijab [INFERENSI; mahasiswi kampus Riau] dan warna hijab/kaos. */
export const HIJAB_CHANCE = 0.75;
export const HIJAB_COLORS = Object.freeze([0xffffff, 0x2c3e50, 0x8e44ad, 0x16a085, 0xc0392b, 0xd4a373, 0x34495e, 0xe8b4b8]);
export const SHIRT_COLORS = Object.freeze([0xffffff, 0x6fa8dc, 0xe06666, 0x93c47d, 0xf6b26b, 0x8e7cc3, 0xffd966, 0x76a5af]);
/** Peran klip untuk pose duduk di bangku diskusi (students.js: sitChairTyping / drinkCup). */
const SEAT_ROLE = Object.freeze({ sitChairTyping: ['typing', 'sitChair'], drinkCup: ['sitTalk', 'sitChair'] });
/** Laju langkah nominal NPC (students.js memberi fase t × laju/1,35) → kecepatan klip jalan Mixamo. */
const WALK_RATE = 1.35 / MIXAMO_SPEED.walk;

const pick = (rng, list) => list[Math.floor(rng() * list.length) % list.length];
/** Karakter satpam (polisi wanita); bukan mahasiswa. Tanpa itu satpam = pria urutan abjad terakhir. */
export const GUARD_ID = 'wanita3';
/** Bobot kemunculan mahasiswa per id (default 1): berpakaian khusus (helm pekerja, jas dokter, lansia) lebih jarang. */
export const STUDENT_WEIGHT = Object.freeze({ pria1: 3, pria3: 3, pria2: 0.7, pria4: 0.7, wanita1: 3, wanita2: 0.8, [GUARD_ID]: 0 });

/** Pilih id berbobot dari rng (deterministik); null bila semua bobot 0. Diekspor untuk tes. */
export function pickWeighted(rng, ids, weights = STUDENT_WEIGHT) {
  const w = ids.map((id) => weights[id] ?? 1);
  let r = rng() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < ids.length; i += 1) {
    r -= w[i];
    if (r < 0 && w[i] > 0) return ids[i];
  }
  return ids.filter((_, i) => w[i] > 0).pop() ?? null;
}

/**
 * @param {{factory: object|null, fallback: object, enabled?: () => boolean}} opts factory = createMixamoFactory(...)
 */
export function createMixamoKit({ factory, fallback, enabled = () => true }) {
  const use = () => Boolean(factory) && enabled();
  const tick = (h) => { // di luar near: pose diperbarui tiap 3 panggilan (hemat CPU skinning)
    if (!h.group.userData.orangJauh) return true;
    h.skip = (h.skip + 1) % 3;
    return h.skip === 0;
  };
  const roleOf = (h, roles) => roles.find((r) => h.has(r)) ?? 'idle';

  return Object.freeze({
    get aktif() { return use(); },
    createStudent(seed) {
      if (!use()) return fallback.createStudent(seed);
      const rng = makeRng(seed);
      const wanita = factory.ids('w').length > 0 && rng() < 0.45;
      const id = pickWeighted(rng, factory.ids(wanita ? 'w' : 'p'));
      const opts = wanita && factory.hasHijab(id) && rng() < HIJAB_CHANCE
        ? { hijab: pick(rng, HIJAB_COLORS), tintColor: pick(rng, SHIRT_COLORS) }
        : { tintColor: pick(rng, SHIRT_COLORS) };
      // hijab sudah memakai warna sendiri; kaos berwarna hanya untuk badan tanpa hijab pewarna
      if (opts.hijab != null) delete opts.tintColor;
      const h = id ? factory.create(id, opts) : null;
      if (!h) return fallback.createStudent(seed);
      h.variant = rng() < 0.25 ? 'telepon' : '';
      return h;
    },
    /** Generator: ikat klip yang umum dipakai mahasiswa, satu klip per langkah. */
    * siapkan(h) {
      if (!h.mixamo) return;
      for (const role of ['walk', 'idle', 'sitChair']) {
        siapkanKlip(h, role);
        yield;
      }
    },
    createGuard(seed) {
      if (!use()) return fallback.createGuard(seed);
      const pria = factory.ids('p');
      const id = factory.has(GUARD_ID) ? GUARD_ID : pria[pria.length - 1];
      return (id && factory.create(id, id === GUARD_ID ? {} : { tintColor: 0x9aa7b8 })) ?? fallback.createGuard(seed);
    },
    createLod() {
      const old = fallback.createLod();
      const list = [];
      return {
        addFrom(group) {
          if (group.children[0]?.name?.startsWith('mixamo:')) list.push(group);
          else old.addFrom(group);
        },
        update(camPos) {
          old.update(camPos);
          const n2 = MIXAMO_LOD.near * MIXAMO_LOD.near;
          const f2 = MIXAMO_LOD.far * MIXAMO_LOD.far;
          for (const g of list) {
            if (!g.parent) continue;
            const d2 = g.position.distanceToSquared(camPos);
            g.children[0].visible = d2 <= f2;
            g.userData.orangJauh = d2 > n2;
          }
        },
        forEachNear: old.forEachNear?.bind(old),
      };
    },
    walk(h, t) {
      if (!h.mixamo) return fallback.walk(h, t);
      if (!tick(h)) return;
      h.play('walk', t * WALK_RATE);
    },
    idle(h, t) {
      if (!h.mixamo) return fallback.idle(h, t);
      if (!tick(h)) return;
      h.play(h.variant === 'telepon' && h.has('talk') ? 'talk' : 'idle', t);
    },
    pose(h, poseId, t) {
      if (!h.mixamo) return fallback.pose(h, poseId, t);
      if (!tick(h)) return;
      h.play(roleOf(h, SEAT_ROLE[poseId] ?? [resolvePoseRole(poseId, (r) => h.has(r)) ?? 'idle']), t);
    },
    canSit: (h) => (h.mixamo ? true : fallback.canSit?.(h) ?? true),
    clearPose(h) { if (!h.mixamo) fallback.clearPose?.(h); },
    dispose(h) { if (h.mixamo) h.dispose(); else fallback.dispose(h); },
  });
}
