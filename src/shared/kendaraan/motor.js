/**
 * Motor + pengendara (semua dari kode, tanpa tekstur). Geometri asli GasPol menghadap -Z; keluaran di sini maju = +Z,
 * alas y = 0, pusat di tengah motor. `lean` = sudut condong rangka (rad) seperti sim/bikePhysics: negatif = belok kiri.
 * createMotor = motor beranimasi (pemain); motorGeometry = satu geometri statis untuk InstancedMesh lalu lintas.
 */
import * as THREE from 'three';
import { createBahanKendaraan } from './bahan.js';
import { BIKE_GEOM, SPEC } from './motor.data.js';
import { setQ, clamp, smooth, vec } from './motor.bentuk.js';
import { wheel, rodaRingan } from './motor.bagian.js';
import { BIKES } from './motor.jenis.js';
import { headAt, riderHead, riderTop, riderLegs } from './motor.pengendara.js';
import { bake, colored, bikeAO, voxels, geser } from './motor.panggang.js';

export const MOTOR_IDS = Object.freeze(['bebek', 'matik', 'sport', 'trail']);
export const MOTOR_COLORS = Object.freeze(['#ff5a36', '#1fb6ff', '#ffd02f', '#2fbf71', '#e8eaed', '#23242b', '#b8322b', '#223a66']);

const LEAN_PENUH = 0.45; // rad condong yang dianggap belok penuh (setang, pinggul, kepala)

let bahan = null;
/** Bahan bersama semua motor; `rem` = lensa lampu belakang saat mengerem. */
const materials = () => (bahan ??= {
  biasa: createBahanKendaraan({ name: 'motor' }),
  rem: createBahanKendaraan({ name: 'motorRem', pijar: 5 }),
});

const cache = new Map();
const cached = (key, build) => {
  let b = cache.get(key);
  if (!b) cache.set(key, (b = build()));
  return b;
};
const cek = (id) => {
  if (!MOTOR_IDS.includes(id)) throw new RangeError(`motor: id tidak dikenal "${id}"`);
  return id;
};
const levelOf = (detail) => (detail === 'low' ? 0 : detail === 'hd' ? 2 : 1);
const rodaVox = (id, wf, wr) => {
  const g = BIKE_GEOM[id];
  return [[wf, [0, g.r, -g.front]], [wr, [0, g.r, -g.rear]]];
};

/** Motor tanpa pengendara, bagian bergerak terpisah. Low: setang menyatu dengan badan. */
function bagianMotor(id, lvl) {
  return cached(`motor|${id}|${lvl}`, () => {
    setQ(lvl);
    const m = BIKES[id](), wf = wheel(id, true), wr = wheel(id, false);
    const low = lvl === 0;
    const ao = bikeAO(low ? null : voxels([[m.body], [m.steer], ...rodaVox(id, wf, wr)]));
    return {
      body: bake([m.body, low ? m.steer : []], ao),
      steer: low ? null : bake([m.steer], ao),
      tail: bake([m.tail]),
      wheelF: bake([wf]),
      wheelR: bake([wr]),
      tailAt: m.tailAt,
    };
  });
}

/** Pengendara terpisah dari motor. Low: satu mesh diam; std/hd: kaki, badan atas (morph merunduk), helm. */
function bagianPengendara(id, lvl) {
  return cached(`rider|${id}|${lvl}`, () => {
    setQ(lvl);
    const legs = riderLegs(id), top = riderTop(id), head = riderHead(id);
    if (lvl === 0) return { legs: bake([legs, top, head], bikeAO(null)), top: null, head: null };
    const m = BIKES[id]();
    const ao = bikeAO(voxels([[m.body], [legs], [m.steer], [top], [head]]));
    const atas = bake([top], ao), tunduk = bake([riderTop(id, 1)], ao);
    atas.morph = { position: tunduk.attrs.position, normal: tunduk.attrs.normal };
    return { legs: bake([legs], ao), top: atas, head: bake([head], ao) };
  });
}

/**
 * @param {string} id salah satu MOTOR_IDS
 * @param {{color?: string, rider?: boolean, detail?: 'low'|'std'|'hd'}} [opts]
 * @returns {{root: THREE.Group, eyeHeight: number, update(dt:number, s?:{v?:number, lean?:number, braking?:boolean}): void,
 *   setRiderVisible(on:boolean): void, dispose(): void}}
 */
export function createMotor(id, { color = MOTOR_COLORS[0], rider = true, detail = 'std' } = {}) {
  cek(id);
  const lvl = levelOf(detail), M = materials(), g = BIKE_GEOM[id], S = SPEC[id];
  const P = bagianMotor(id, lvl);

  const root = new THREE.Group(), frame = new THREE.Group(), model = new THREE.Group();
  root.name = `motor:${id}`;
  model.rotation.y = Math.PI; // geometri maju -Z → +Z
  frame.add(model);
  root.add(frame);
  const mesh = (parent, base, material = M.biasa) => {
    const m = new THREE.Mesh(colored(base, color), material);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  mesh(model, P.body);
  const tail = mesh(model, P.tail);
  const wheelR = mesh(model, P.wheelR);
  wheelR.position.set(0, g.r, -g.rear);

  const steer = new THREE.Group(), pivot = vec(S.steer), poros = new THREE.Vector3(0, g.r, -g.front);
  steer.position.copy(pivot);
  model.add(steer);
  if (P.steer) mesh(steer, P.steer).position.copy(pivot).negate();
  const wheelF = mesh(steer, P.wheelF);
  wheelF.position.copy(poros).sub(pivot);
  const sumbuSetang = pivot.clone().sub(poros).normalize();

  // pengendara: dibuat saat pertama kali terlihat
  const orang = new THREE.Group(), badan = new THREE.Group(), hip = vec(S.rider.hip);
  const neck = new THREE.Group(), neck0 = new THREE.Vector3(), neck1 = new THREE.Vector3();
  let top = null;
  model.add(orang);
  badan.position.copy(hip);
  orang.add(badan);
  function pasangPengendara() {
    const R = bagianPengendara(id, lvl);
    mesh(orang, R.legs);
    if (!R.top) return;
    top = mesh(badan, R.top);
    top.position.copy(hip).negate();
    top.updateMorphTargets();
    const h0 = headAt(id, 0), h1 = headAt(id, 1);
    neck0.copy(vec([0, h0[1] - 0.12, h0[2]]));
    neck1.copy(vec([0, h1[1] - 0.12, h1[2]]));
    mesh(neck, R.head).position.copy(neck0).negate();
    neck.position.copy(neck0).sub(hip);
    badan.add(neck);
  }
  let terpasang = false;
  function setRiderVisible(on) {
    if (on && !terpasang) { pasangPengendara(); terpasang = true; }
    orang.visible = Boolean(on);
  }
  setRiderVisible(rider);

  let spin = 0, turn = 0, roll = 0, pitch = 0, tuck = 0, time = 0;
  function update(dt = 0, { v = 0, lean = 0, braking = false } = {}) {
    time += dt;
    const k = Math.min(1, dt * 8);
    frame.rotation.z = lean;
    // putaran roda dibatasi supaya jari-jari tidak terlihat mundur
    const W = 17;
    spin = (spin - W * Math.tanh(v / g.r / W) * dt) % (Math.PI * 2);
    wheelF.rotation.x = spin;
    wheelR.rotation.x = spin;
    const l = clamp(lean / LEAN_PENUH, -1, 1), speed = clamp(Math.abs(v) / 40, 0, 1); // l: negatif = kiri
    turn += (l - turn) * k;
    if (lvl > 0) steer.quaternion.setFromAxisAngle(sumbuSetang, -turn * (0.12 - 0.07 * speed));
    roll += (l - roll) * Math.min(1, dt * 6);
    pitch += ((braking ? 0.028 : 0) - pitch) * k;
    // makin kencang makin merunduk; mengerem = tegak lagi
    tuck += ((braking ? 0 : smooth(0.25, 0.85, speed)) - tuck) * Math.min(1, dt * 4);
    if (top) {
      top.morphTargetInfluences[0] = tuck;
      // kepala tetap tegak & menoleh ke arah belok
      neck.position.lerpVectors(neck0, neck1, tuck).sub(hip);
      neck.rotation.set(-tuck * (id === 'sport' ? 0.14 : 0.24), -roll * 0.2, roll * 0.22);
      badan.rotation.set(pitch, 0, -roll * 0.065);
      badan.position.set(hip.x + roll * 0.03, hip.y + Math.sin(time * 31) * 0.0025 * speed, hip.z);
    }
    tail.material = braking ? M.rem : M.biasa;
  }

  return {
    root,
    eyeHeight: g.eye,
    update,
    setRiderVisible,
    /** Geometri & bahan dipakai bersama (cache), jadi cukup dilepas dari scene. */
    dispose() {
      root.removeFromParent();
      root.clear();
    },
  };
}

/**
 * Satu geometri gabungan statis (maju +Z) + bahan bersama untuk InstancedMesh lalu lintas. Di-cache per kunci.
 * Warna sudah di verteks: jangan setColorAt (akan mewarnai ban & krom juga); warna lain = InstancedMesh lain.
 * @returns {{geometry: THREE.BufferGeometry, material: THREE.Material}}
 */
export function motorGeometry(id, color = MOTOR_COLORS[0], { rider = true, detail = 'low' } = {}) {
  cek(id);
  const lvl = levelOf(detail);
  const base = cached(`statik|${id}|${lvl}|${Boolean(rider)}`, () => {
    setQ(lvl);
    const m = BIKES[id](), g = BIKE_GEOM[id], roda = lvl === 0 ? rodaRingan : wheel;
    const list = [
      m.body, m.steer, m.tail,
      geser(roda(id, true), 0, g.r, -g.front), geser(roda(id, false), 0, g.r, -g.rear),
      rider ? [riderLegs(id), riderTop(id), riderHead(id)] : [],
    ];
    const b = bake(list, bikeAO(lvl === 0 ? null : voxels([[list]])));
    for (const a of [b.attrs.position.array, b.attrs.normal.array]) { // putar π: maju +Z
      for (let i = 0; i < a.length; i += 3) { a[i] = -a[i]; a[i + 2] = -a[i + 2]; }
    }
    return b;
  });
  return { geometry: colored(base, color), material: materials().biasa };
}
