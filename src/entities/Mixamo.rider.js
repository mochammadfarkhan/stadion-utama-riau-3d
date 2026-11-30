/**
 * Pengendara/pemain dunia terbuka berkarakter Mixamo untuk `Bicycle` (menggantikan Humanoid prosedural).
 * Mixamo tidak punya klip bersepeda/berkebun, jadi:
 *  - duduk di sadel (sepeda/traktor): pose dihitung per frame lewat FK/IK pada tulang Mixamo (cycle): kaki 2-tulang
 *    mengikuti pedal, tangan memegang setang, badan condong;
 *  - jalan/diam: klip Mixamo (walk/idle);
 *  - pakai item (cangkul/gembor/raih) dan item dipanggul: sudut sendi prosedural (use / carry), niat gerak sama dengan
 *    Humanoid.anim.js (sudut sendi: negatif = maju).
 * Konvensi ruang karakter: +Y atas, +Z depan, +X kiri karakter.
 */
import * as THREE from 'three';
import { MIXAMO_SPEED } from './Mixamo.js';

export const RIDER_MIXAMO = 'pria1';
/** Pinggul Mixamo ditaruh sedikit di atas sadel (tulang pinggul = pusat panggul, bokong ±8 cm di bawahnya). */
const SEAT_EXTRA = 0.08;
/** Titik pegangan setang relatif pinggul-di-sadel (m): ±x, naik dari sadel, maju dari sadel. [INFERENSI dari BIKE_GEO] */
const GRIP = Object.freeze({ x: 0.2, y: 0.02, z: 0.6 });
const PEDAL_X = 0.11;

const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
const DOWN = new THREE.Vector3(0, -1, 0);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const SIDES = Object.freeze({
  L: { shoulder: 'LeftShoulder', arm: 'LeftArm', fore: 'LeftForeArm', hand: 'LeftHand', up: 'LeftUpLeg', leg: 'LeftLeg', foot: 'LeftFoot', toe: 'LeftToeBase', sx: 1 },
  R: { shoulder: 'RightShoulder', arm: 'RightArm', fore: 'RightForeArm', hand: 'RightHand', up: 'RightUpLeg', leg: 'RightLeg', foot: 'RightFoot', toe: 'RightToeBase', sx: -1 },
});

/**
 * @param {ReturnType<import('./Mixamo.js').createMixamoFactory>} factory
 * @param {string} [id]
 * @returns {object|null} pengendara; antarmuka dipakai Bicycle (group, parts, mixamo, cycle/walk/idle/use/carry)
 */
export function createMixamoRider(factory, id = RIDER_MIXAMO) {
  const h = factory?.create(id);
  if (!h) return null;
  const { root, bones } = h;
  const rest = new Map();
  for (const [k, b] of bones) rest.set(k, b.quaternion.clone());
  const hips = bones.get('Hips');
  const hipsRest = hips.position.clone();
  root.updateMatrixWorld(true);
  const pos = (k) => root.worldToLocal(bones.get(k).getWorldPosition(new THREE.Vector3()));
  const dist = (a, b) => pos(a).distanceTo(pos(b));
  const hipsY = pos('Hips').y;
  const len = {};
  for (const s of Object.values(SIDES)) {
    len[s.arm] = dist(s.arm, s.fore); len[s.fore] = dist(s.fore, s.hand);
    len[s.up] = dist(s.up, s.leg); len[s.leg] = dist(s.leg, s.foot);
  }
  const _q = new THREE.Quaternion();
  const _qp = new THREE.Quaternion();
  const _qr = new THREE.Quaternion();
  const _a = new THREE.Vector3();
  const _b = new THREE.Vector3();

  const resetPose = () => {
    for (const [k, b] of bones) b.quaternion.copy(rest.get(k));
    hips.position.copy(hipsRest);
    root.updateWorldMatrix(true, true);
  };

  /** Putar tulang (di sekitar kepalanya) sehingga arah tulang→anak sejajar dirChar (ruang karakter). */
  const aim = (key, childKey, dirChar) => {
    const bone = bones.get(key);
    if (!bone || !bones.get(childKey)) return; // rangka tanpa tulang itu (mis. jari kaki): lewati
    root.getWorldQuaternion(_qr);
    bone.getWorldPosition(_a);
    bones.get(childKey).getWorldPosition(_b);
    _b.sub(_a).normalize();
    _q.setFromUnitVectors(_b, _a.copy(dirChar).normalize().applyQuaternion(_qr));
    bone.getWorldQuaternion(_qp);
    _q.multiply(_qp);
    bone.parent.getWorldQuaternion(_qp).invert();
    bone.quaternion.copy(_qp.multiply(_q));
    bone.updateWorldMatrix(false, true);
  };

  /** Putar tulang di sumbu X ruang karakter sebesar angle (positif = condong ke depan). */
  const lean = (key, angle) => {
    const bone = bones.get(key);
    root.getWorldQuaternion(_qr);
    _q.setFromAxisAngle(X.clone().applyQuaternion(_qr), angle);
    bone.getWorldQuaternion(_qp);
    _q.multiply(_qp);
    bone.parent.getWorldQuaternion(_qp).invert();
    bone.quaternion.copy(_qp.multiply(_q));
    bone.updateWorldMatrix(false, true);
  };

  /** Arah segmen anggota badan dari sudut sendi Humanoid: abduksi z (rad, + = ke +X) lalu putar sumbu X sebesar angle. */
  const limbDir = (angle, abduct = 0) => DOWN.clone().applyAxisAngle(Z, abduct).applyAxisAngle(X, angle);

  /** Pose sudut sendi (kerangka Humanoid.anim: negatif = depan): spine, head, shL/shR(+z), elL/elR, hipL/hipR(+z), kneeL/kneeR, bob. */
  const poseAngles = (p) => {
    resetPose();
    hips.position.y = hipsRest.y + (p.bob ?? 0);
    root.updateWorldMatrix(true, true);
    const sp = p.spine ?? 0;
    lean('Spine', sp * 0.3); lean('Spine1', sp * 0.35); lean('Spine2', sp * 0.35);
    lean('Head', p.head ?? 0);
    for (const [side, s] of Object.entries(SIDES)) {
      const sh = p[`sh${side}`] ?? 0;
      const shz = p[`sh${side}z`] ?? 0.1 * s.sx;
      aim(s.arm, s.fore, limbDir(sh, shz));
      aim(s.fore, s.hand, limbDir(sh + (p[`el${side}`] ?? 0), shz));
      const hp = p[`hip${side}`] ?? 0;
      const hz = p[`hip${side}z`] ?? 0;
      aim(s.up, s.leg, limbDir(hp, hz));
      aim(s.leg, s.foot, limbDir(hp + (p[`knee${side}`] ?? 0), hz));
      aim(s.foot, s.toe, new THREE.Vector3(0, -0.2, 1)); // telapak kembali mendatar
    }
  };

  /** Siku/lutut ke titik E bidang S–T (IK 2-tulang); pole = arah tekuk. Mengembalikan {E, T} (T disesuaikan ke jangkauan). */
  const twoBone = (S, T, l1, l2, pole) => {
    const d = clamp(S.distanceTo(T), Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3);
    const u = T.clone().sub(S).normalize();
    const c = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
    const v = pole.clone().sub(u.clone().multiplyScalar(pole.dot(u)));
    if (v.lengthSq() < 1e-8) v.set(0, 0, 1).sub(u.clone().multiplyScalar(u.z));
    v.normalize();
    const E = S.clone().addScaledVector(u, l1 * c).addScaledVector(v, l1 * Math.sqrt(1 - c * c));
    return { E, T: S.clone().addScaledVector(u, d) };
  };

  const ikLimb = (a, b, c, target, pole) => {
    const { E, T } = twoBone(pos(a), target, len[a], len[b], pole);
    aim(a, b, E.clone().sub(pos(a)));
    aim(b, c, T.clone().sub(pos(b)));
  };

  const rider = {
    mixamo: true,
    id,
    actor: h,
    group: h.group,
    parts: { ...h.parts, body: { userData: { baseY: hipsY - SEAT_EXTRA } }, shoulderR: null, elbowR: null },
    /** Duduk di sadel/traktor; pedal: sudut kayuh (rad), geo: {crankR, bbY, bbZ} relatif pinggul versi Humanoid. */
    cycle(pedal = 0, geo = {}) {
      const crankR = geo.crankR ?? 0.17;
      const bbY = (geo.bbY ?? -0.58) - SEAT_EXTRA;
      const bbZ = geo.bbZ ?? 0.28;
      resetPose();
      lean('Spine', 0.16); lean('Spine1', 0.17); lean('Spine2', 0.17);
      lean('Head', -0.4);
      const H = pos('Hips');
      for (const [side, s] of Object.entries(SIDES)) {
        const sgn = side === 'L' ? -1 : 1; // pedal kiri di bawah saat pedal = 0 (L: −crankR·cos, R: +crankR·cos)
        const pedalPos = new THREE.Vector3(s.sx * PEDAL_X, H.y + bbY + sgn * crankR * Math.cos(pedal), H.z + bbZ + sgn * crankR * Math.sin(pedal));
        ikLimb(s.up, s.leg, s.foot, pedalPos, new THREE.Vector3(s.sx * 0.15, 0, 1));
        aim(s.foot, s.toe, new THREE.Vector3(0, -0.15, 1));
      }
      root.updateWorldMatrix(true, true);
      for (const s of Object.values(SIDES)) {
        const grip = new THREE.Vector3(s.sx * GRIP.x, H.y + SEAT_EXTRA + GRIP.y, H.z + GRIP.z);
        ikLimb(s.arm, s.fore, s.hand, grip, new THREE.Vector3(s.sx * 0.7, -1, -0.2));
      }
      this.orientHand();
    },
    walk(phase) {
      h.play('walk', phase * 1.4 / MIXAMO_SPEED.walk);
      this.orientHand();
    },
    idle(t) {
      h.play('idle', t);
      this.orientHand();
    },
    /** Pakai item kebun (animasi sudut sendi, phase 0..1). */
    use(phase, style) {
      const ph = clamp(phase, 0, 1);
      const lerp = (a, b, t) => a + (b - a) * clamp(t, 0, 1);
      const easeOut = (t) => 1 - (1 - clamp(t, 0, 1)) ** 2;
      const p = { shLz: 0.1, shRz: -0.1 };
      if (style === 'cangkul') {
        const arm = ph < 0.45 ? lerp(-0.5, -2.7, easeOut(ph / 0.45)) : ph < 0.65 ? lerp(-2.7, -0.3, (ph - 0.45) / 0.2) : lerp(-0.3, -0.5, (ph - 0.65) / 0.35);
        const strike = ph < 0.45 ? 0 : ph < 0.65 ? (ph - 0.45) / 0.2 : 1 - (ph - 0.65) / 0.35;
        Object.assign(p, { shR: arm, shL: arm, elR: -0.25, elL: -0.25, shLz: -0.15, shRz: 0.15, spine: 0.08 + 0.35 * strike, head: -0.2 * strike,
          hipL: -0.25 * strike, hipR: -0.25 * strike, kneeL: 0.45 * strike, kneeR: 0.45 * strike, bob: -0.12 * strike });
      } else if (style === 'gembor') {
        const k = Math.sin(ph * Math.PI);
        Object.assign(p, { shR: -0.5 - 0.5 * k, elR: -0.45, shL: 0.05, elL: -0.2, spine: 0.1 + 0.12 * k, head: 0.15 * k });
      } else {
        const k = Math.sin(ph * Math.PI);
        Object.assign(p, { spine: 0.6 * k, head: -0.35 * k, shR: -0.25 - 1.0 * k, elR: -0.2, shL: -0.1 * k, elL: -0.3,
          hipL: -0.45 * k, hipR: -0.45 * k, kneeL: 0.8 * k, kneeR: 0.8 * k, bob: -0.3 * k });
      }
      poseAngles(p);
      this.orientHand();
    },
    /** Item dipanggul: lengan kanan ditekuk ke pundak (menimpa klip jalan/diam). */
    carry() {
      const s = SIDES.R;
      aim(s.arm, s.fore, limbDir(-0.25, -0.12));
      aim(s.fore, s.hand, limbDir(-0.25 - 1.9, -0.12));
      this.orientHand();
    },
    /** Jangkar tangan kanan mengikuti kemiringan lengan bawah (sumbu X) seperti handR Humanoid: item punya sudut `carry` yang sama. */
    orientHand() {
      const a = this.parts.handR;
      if (!a) return;
      const f = pos(SIDES.R.fore);
      const t = pos(SIDES.R.hand).sub(f);
      const theta = Math.atan2(-t.z, -t.y);
      root.getWorldQuaternion(_qr);
      const target = _q.setFromAxisAngle(X, theta).premultiply(_qr);
      bones.get(SIDES.R.hand).getWorldQuaternion(_qp).invert();
      a.quaternion.copy(_qp.multiply(target));
    },
    dispose() { h.dispose(); },
  };
  return rider;
}
