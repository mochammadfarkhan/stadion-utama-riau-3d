/**
 * NPC sekre (spec §8.2, katalog C01–C09): anggota dari data.js (almamater biru langit / kaus), 3–6 hadir menurut
 * activitySchedule pada jam game yang sama dengan eksterior. Tiap NPC = satu aktor SkinnedMesh (1 draw call badan):
 * karakter Mixamo (src/entities/Mixamo.js; wanita = varian berhijab berwarna menurut data) bila asetnya termuat,
 * selain itu Humanoid prosedural lama (tanpa topi & sepatu, rambut gelap, hijab lengan panjang). Penugasan dihitung
 * ulang hanya saat periode jadwal berganti; pose/klip + idle halus tiap frame (fase berbeda per NPC). Properti:
 * gelas (drinkCup), spidol (writeBoard), gitar (guitarStrum: dipindah dari dinding ke NPC).
 */
import * as THREE from 'three';
import { createHumanoid } from '../../entities/Humanoid.js';
import { applyPose } from '../../entities/Humanoid.poses.js';
import { bakeSkinnedHumanoid } from '../../entities/Humanoid.skinned.js';
import { randomAlmamaterOutfit, randomCasualOutfit } from '../../entities/Humanoid.outfits.js';
import { getMixamoFactory, pickMixamoId, resolvePoseRole } from '../../entities/Mixamo.js';
import { makeRng } from '../../entities/util.js';
import { periodAt, scheduleFor } from '../../sim/activitySchedule.js';
import { NPCS, SLOTS, TALK_SLOTS, SCHEDULE_SEED, NPC_PROFIL, MIXAMO_HOLD, HUMANOID_HOLD } from './data.js';

const HAIR_DARK = Object.freeze([0x1c1410, 0x2b1d14, 0x3b2a1e]);
const SOCKS = Object.freeze([null, 0x2b2b2b, 0xf2f2f2]);
const TALK = new Set(TALK_SLOTS);
/** Karakter Mixamo yang bukan anggota UKM (helm pekerja, jas dokter, polisi): tidak dipakai NPC sekre. */
const SEKRE_SKIP = new Set(['pria2', 'pria4', 'wanita3']);
/** Tinggi pusat badan telentang di atas lantai (m) untuk cadangan rebahan tanpa klip [INFERENSI; ±setengah tebal dada]. */
const LIE_FALLBACK_Y = 0.13;
/** Karakter jadi kiriman user (Humanoid.preset.js) per anggota; hanya dipakai bila aset Mixamo tak termuat. */
export const NPC_PRESET = Object.freeze({});

/** Pakaian NPC Humanoid (deterministik per seed data). */
export function npcOutfit(def) {
  const rng = makeRng(def.seed);
  const base = def.outfit === 'almamater' ? randomAlmamaterOutfit(rng) : randomCasualOutfit(rng);
  const sock = SOCKS[Math.floor(rng() * SOCKS.length)];
  const hairColor = HAIR_DARK[Math.floor(rng() * HAIR_DARK.length)];
  const berhijab = def.hijab != null;
  return {
    ...base,
    hat: null,
    vest: null,
    hijab: berhijab ? def.hijab : null,
    hair: berhijab ? null : (def.rambut ?? 'buzz'),
    hairColor,
    shoes: sock ?? base.skin,
    preset: NPC_PRESET[def.id] ?? null,
    ...(berhijab ? { longSleeve: true, bottom: base.bottom === 'shorts' ? 'pants' : base.bottom } : {}),
  };
}

/**
 * Aktor = antarmuka seragam untuk dua jenis karakter: { group, hand (induk gelas/spidol), guitarParent, holds, pose(poseId, t, dt), dispose() }.
 * @param {object} def anggota (data.js)
 */
function humanoidActor(def) {
  const humanoid = createHumanoid(npcOutfit(def));
  const skin = bakeSkinnedHumanoid(humanoid);
  return {
    kind: 'humanoid',
    group: humanoid.group,
    hand: humanoid.parts.handR,
    guitarParent: humanoid.parts.spine,
    holds: HUMANOID_HOLD,
    pose(poseId, t) {
      applyPose(humanoid, poseId, t);
      skin.sync();
    },
    dispose() { skin.dispose(); },
  };
}

/**
 * Karakter Mixamo: pria = pria bergantian menurut urutan roster; wanita = karakter ber-varian hijab (warna hijab dari data).
 * null bila tak ada karakter yang cocok (pemanggil jatuh ke Humanoid).
 */
function mixamoActor(factory, def, index, counts) {
  const wanita = def.hijab != null;
  const g = wanita ? 'w' : 'p';
  const ids = factory.ids(g).filter((id) => !SEKRE_SKIP.has(id) && (!wanita || factory.hasHijab(id)));
  const id = pickMixamoId(ids, counts[g]);
  if (!id) return null;
  const rng = makeRng(def.seed);
  const h = factory.create(id, wanita ? { hijab: def.hijab } : { tint: 0.84 + rng() * 0.16 }); // pria: kecerahan beda tipis
  if (!h) return null;
  counts[g] += 1;
  const hipsH = h.bones.get('Hips')?.getWorldPosition(new THREE.Vector3()).y ?? 0.95;
  return {
    kind: 'mixamo',
    group: h.group,
    hand: h.parts.handR ?? h.group,
    guitarParent: h.parts.hips ?? h.group,
    holds: MIXAMO_HOLD,
    pose(poseId, t, dt) {
      const role = resolvePoseRole(poseId, (r) => h.has(r), index);
      // Klip rebahan tak ada: badan kaku diputar telentang (sumbu sama dengan pose lieDown Humanoid: bodyRx −90°).
      const berbaring = poseId === 'lieDown' && role !== 'lie';
      h.root.rotation.x = berbaring ? -Math.PI / 2 : 0;
      h.root.position.set(0, berbaring ? LIE_FALLBACK_Y : 0, berbaring ? hipsH : 0); // putar di pinggul: pinggul tetap di titik slot
      h.play(role ?? 'idle', t, dt);
    },
    dispose() { h.dispose(); },
  };
}

const applyHold = (o, hold) => {
  o.position.fromArray(hold.pos);
  o.rotation.set(hold.rot[0], hold.rot[1], hold.rot[2], 'XYZ');
};

/**
 * @param {{props:{makeCup():THREE.Object3D, makeMarker():THREE.Object3D, holdGuitar(parent:THREE.Object3D, hold?:{pos:number[],rot:number[]}):void, restGuitar():void},
 *   seed?:number, slots?:typeof SLOTS, roster?:typeof NPCS}} opts
 */
export function createSekreNpcs({ props, seed = SCHEDULE_SEED, slots = SLOTS, roster = NPCS, profiles = NPC_PROFIL }) {
  const group = new THREE.Group();
  group.name = 'npc-sekre';
  const slotById = new Map(slots.map((s) => [s.id, s]));
  const mixamo = getMixamoFactory();
  const counts = { p: 0, w: 0 };
  const npcs = roster.map((def, i) => {
    const actor = (mixamo && mixamoActor(mixamo, def, i, counts)) || humanoidActor(def);
    actor.group.name = def.id;
    actor.group.visible = false;
    const cup = props.makeCup();
    applyHold(cup, actor.holds.cup);
    cup.visible = false;
    const marker = props.makeMarker();
    applyHold(marker, actor.holds.marker);
    marker.visible = false;
    actor.hand.add(cup, marker);
    group.add(actor.group);
    return { def, actor, cup, marker, slot: null, phase: i * 1.37 };
  });
  let periodId = null;
  let t = 0;

  function assign(hour) {
    for (const n of npcs) {
      n.slot = null;
      n.actor.group.visible = false;
      n.cup.visible = false;
      n.marker.visible = false;
    }
    let guitarist = null;
    for (const a of scheduleFor(hour, seed, slots, npcs.map((n) => n.def.id), profiles)) {
      const n = npcs.find((m) => m.def.id === a.npcId);
      const slot = slotById.get(a.slotId);
      if (!n || !slot) continue;
      n.slot = { ...slot, poseId: a.poseId };
      n.actor.group.position.set(slot.x, 0, slot.z);
      n.actor.group.rotation.y = slot.yaw;
      n.actor.group.visible = true;
      n.cup.visible = a.poseId === 'drinkCup';
      n.marker.visible = a.poseId === 'writeBoard';
      if (a.poseId === 'guitarStrum') guitarist = n;
    }
    if (guitarist) props.holdGuitar(guitarist.actor.guitarParent, guitarist.actor.holds.guitar);
    else props.restGuitar();
  }

  return {
    group,
    /** @param {number} dt @param {number} hour jam game */
    update(dt, hour) {
      const step = Number.isFinite(dt) ? dt : 0;
      t += step;
      const id = periodAt(hour).id;
      if (id !== periodId) {
        periodId = id;
        assign(hour);
      }
      for (const n of npcs) {
        if (!n.slot) continue;
        n.actor.pose(n.slot.poseId, t + n.phase, step);
      }
    },
    /** Lingkaran penghalang pemain (collider ruang). */
    blockers() {
      return npcs.filter((n) => n.slot).map((n) => ({ x: n.slot.x, z: n.slot.z, r: n.slot.block }));
    },
    /** Jumlah NPC yang sedang rapat/ngobrol (volume gumaman). */
    get talkers() { return npcs.filter((n) => n.slot && TALK.has(n.slot.id)).length; },
    isActive(slotId) { return npcs.some((n) => n.slot?.id === slotId); },
    /** Ringkasan (dev/E2E): siapa di mana. */
    get active() {
      return npcs.filter((n) => n.slot).map((n) => ({ id: n.def.id, nama: n.def.nama, slotId: n.slot.id, poseId: n.slot.poseId }));
    },
    dispose() {
      props.restGuitar();
      for (const n of npcs) n.actor.dispose();
    },
  };
}
