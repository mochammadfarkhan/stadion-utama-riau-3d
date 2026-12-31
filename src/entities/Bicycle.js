/**
 * Kendaraan pemain: mesh prosedural sepeda + pengendara Humanoid + binding ke sim/bikePhysics. Punya MODE (panel Garasi,
 * config/kendaraan.js): 'sepeda' (bawaan), 'jalan' (pemain berdiri & berjalan, stepWalk), motor & mobil (entities/
 * Kendaraan.js; mobil perlu setArmada), 'traktor' (model GLB dari setTractorModel). State {x,z,yaw,v} sama untuk semua
 * mode, jadi kamera, cerita, collider, dan perjalanan cepat tetap membaca `ents.bike.state`. Saat jalan kaki, item
 * hotbar tampil di tangan kanan (setHeldItem) dan useItem(style) memutar animasi pakai (pemain diam selama animasi).
 *
 * Kontrol (ctx.input: core/Input.js): W/ArrowUp kayuh, S/ArrowDown rem/mundur,
 * A/ArrowLeft & D/ArrowRight belok, ShiftLeft/Right sprint, Space bel.
 *
 * Konvensi arah: yaw = rotation.y, maju = (sin yaw, 0, cos yaw) (model menghadap +Z).
 * steer > 0 = belok kiri (yaw bertambah). Sim memberi lean negatif saat belok kiri,
 * jadi lean dipakai langsung sebagai rotation.z rangka (condong ke dalam tikungan).
 * Terrain (M1): y grup = heightAt(x, z); pitch grup = −atan(grade) dihaluskan (urutan Euler YXZ:
 * yaw lalu pitch lokal); grade searah hadap masuk ke sim (stepBike opsi grade).
 */
import * as THREE from 'three';
import { BIKE } from '../config/constants.js';
import { createBikeState, stepBike, slideResponse } from '../sim/bikePhysics.js';
import { createHumanoid, animateCycling, animateWalk, animateIdle, animateUseItem, useItemTilt } from './Humanoid.js';
import { stepWalk } from '../sim/walkPhysics.js';
import { FOOT } from '../config/kebun.js';
import { KENDARAAN_BY_ID } from '../config/kendaraan.js';
import { findFit, resolveFootprint } from '../sim/footprint.js';
import { createVehicleModels } from './Kendaraan.js';
import { BIKE_GEO, createBicycleMesh } from './Bicycle.mesh.js';
import { createBell } from './Bicycle.bell.js';
import { clamp } from './util.js';
import { getMixamoFactory } from './Mixamo.js';
import { createMixamoRider } from './Mixamo.rider.js';

const STEER_VISUAL_RAD = BIKE.steerMax ?? 0.6; // batas visual sudut setang (rad)
const RIDER_SEAT_LIFT = 0.03;    // pinggul sedikit di atas sadel
const MAX_DT = 0.05;
const FOOT_TURN_RATE = 10;  // rad/s: badan berputar ke arah gerak
const FOOT_FACE_MIN_V = 0.2; // m/s: di bawah ini badan tidak diputar
const SUBSTEP_DT = 0.033;   // fps rendah: fisika dibagi sub-langkah ≤ 33 ms
const MAX_SUBSTEPS = 4;     // batas total 4 × 0,05 = 0,2 s per frame
const PITCH_SMOOTHING = 8;       // 1/s, pitch rangka mengikuti lereng
const USE_DURATION = Object.freeze({ cangkul: 0.65, gembor: 0.9, raih: 0.55 }); // detik animasi pakai item
const USE_HIT = Object.freeze({ cangkul: 0.62, gembor: 0.45, raih: 0.5 });        // fraksi durasi saat efek terjadi

/** Baca keyboard + sumbu analog (gamepad/joystick layar) menjadi perintah sim {pedal, steer, sprint}. steer positif = kiri. */
export function readCommand(input) {
  if (!input) return { pedal: 0, steer: 0, sprint: false };
  const down = (c) => input.isDown(c);
  const pedal = (down('KeyW') || down('ArrowUp') ? 1 : 0) - (down('KeyS') || down('ArrowDown') ? 1 : 0);
  const steer = (down('KeyA') || down('ArrowLeft') ? 1 : 0) - (down('KeyD') || down('ArrowRight') ? 1 : 0);
  const sprint = down('ShiftLeft') || down('ShiftRight');
  const ay = input.axis?.('moveY') ?? 0;
  const ax = input.axis?.('moveX') ?? 0;
  return {
    pedal: clamp(ay !== 0 ? ay : pedal, -1, 1),
    steer: clamp(ax !== 0 ? -ax : steer, -1, 1), // moveX positif = kanan
    sprint,
  };
}

function isStateFinite(s) {
  return Number.isFinite(s.x) && Number.isFinite(s.z) && Number.isFinite(s.yaw) && Number.isFinite(s.v);
}

export class Bicycle {
  /** @type {THREE.Group} */
  group;
  /** State fisika terakhir (immutable; objek baru tiap frame). */
  state;
  #parts;
  #rider;
  #riderGeo;
  #bell = createBell();
  #collider = null;
  #cfg;
  #posVec = new THREE.Vector3();
  #terrain = null;
  #groundY = 0;
  #pitch = 0;
  #mode = 'sepeda';
  #tractor = null; // {group, seat:THREE.Vector3, spin(angle)}
  #models = createVehicleModels(); // motor & mobil
  #model = null;                   // model motor/mobil yang sedang dipakai
  #probe = null;                   // collider titik {isWalkable, penetration} untuk badan panjang
  #riderShown = true;              // false = kamera orang pertama
  #eye = { x: 0, y: 0, z: 0 };     // mata motor (ikut condong), dipakai ulang
  #braking = false;
  #held = null; // {object, carry, work, shoulder} item di tangan kanan (hanya tampil saat jalan kaki)
  #use = null;  // {style, t, dur, onHit} animasi pakai item yang sedang berjalan; onHit dipanggil saat "kena"
  #walkPhase = 0; // detik-langkah (animateWalk: 1 siklus/detik pada ±1,4 m/s)
  #idleT = 0;
  #dt = 0; // detik frame terakhir (animasi model motor/mobil)

  /**
   * @param {{x?:number, z?:number, yaw?:number, frameColor?:number, withBasket?:boolean,
   *   rider?:object, cfg?:object}} opts
   */
  constructor(opts = {}) {
    const { x = 0, z = 0, yaw = 0, frameColor, withBasket = true, rider = {}, cfg = BIKE } = opts;
    this.#cfg = cfg;
    this.state = createBikeState({ x, z, yaw });
    const mesh = createBicycleMesh({ frameColor, withBasket });
    this.group = mesh.group;
    this.group.name = 'bicycle';
    this.group.rotation.order = 'YXZ'; // yaw dulu, lalu pitch lereng di sumbu X lokal
    this.#parts = mesh.parts;
    this.#rider = this.#mountRider(rider);
    this.#riderGeo = {
      crankR: BIKE_GEO.crankR,
      bbY: BIKE_GEO.bb.y - (BIKE_GEO.saddle.y + RIDER_SEAT_LIFT),
      bbZ: BIKE_GEO.bb.z - BIKE_GEO.saddle.z,
    };
    this.#applyVisual();
  }

  get mode() { return this.#mode; }
  /** Definisi kendaraan aktif (config/kendaraan.js). */
  get def() { return KENDARAAN_BY_ID[this.#mode]; }
  /** Pitch rangka mengikuti lereng (rad). */
  get pitch() { return this.#pitch; }
  get hasTractor() { return this.#tractor !== null; }
  get hasArmada() { return this.#models.armada !== null; }
  /** Tinggi mata orang pertama (m di atas tanah): traktor dari titik duduk modelnya. */
  get eyeHeight() {
    if (this.#mode === 'traktor') return Number.isFinite(this.#tractor?.seat?.y) ? this.#tractor.seat.y + 0.75 : 1.9;
    return this.#model?.eyeHeight ?? 1.55;
  }

  /** Titik mata orang pertama di ruang kendaraan (+Z maju, +X kiri); null = bawaan kamera + eyeHeight. */
  get eye() {
    const def = this.def;
    if (def.jenis === 'mobil') return def.mata;
    if (def.jenis !== 'motor' || !this.#model) return null;
    const lean = this.state.lean ?? 0; // mata ikut rangka yang condong (poros di tanah)
    const h = this.#model.eyeHeight;
    this.#eye.x = -Math.sin(lean) * h * 0.9;
    this.#eye.y = Math.cos(lean) * h;
    return this.#eye;
  }

  /** Data armada mobil (shared/kendaraan/armada.js, dimuat malas oleh app/garasi.js). */
  setArmada(armada) { this.#models.setArmada(armada); }

  /** Siapkan model motor/mobil (tersembunyi) untuk pemanasan shader & lampu malam; null bila mode tanpa model. */
  prepare(mode) {
    const m = this.#models.get(mode);
    if (m && !m.root.parent) {
      m.root.visible = false;
      this.group.add(m.root);
    }
    return m?.root ?? null;
  }

  /** Collider titik dunia untuk badan panjang: {isWalkable, penetration}. */
  setProbe(world) { this.#probe = world ?? null; }

  /** Tempat terdekat yang muat untuk `mode` (posisi sekarang bila muat); null = tidak cukup ruang. */
  fitSpot(mode) {
    const probes = this.#models.get(mode)?.probes;
    const { x, z, yaw } = this.state;
    return probes && this.#probe ? findFit({ x, z, yaw }, probes, this.#probe) : { x, z, yaw };
  }

  /** Pindahkan (berhenti) ke titik pilihan fitSpot. */
  place({ x, z, yaw }) {
    this.state = { ...this.state, x, z, yaw, v: 0 };
    this.#collider?.(x, z); // collider stateful mencatat posisi baru
    this.#groundY = this.#terrain ? this.#terrain.heightAt(x, z) : 0;
    this.#applyVisual();
  }

  /** Sesudah teleport: geser kendaraan panjang keluar dari dinding (tidak ada tempat: biarkan). */
  fit() {
    const spot = this.fitSpot(this.#mode);
    if (spot) this.place(spot);
  }

  /** Model traktor (GLB): {group, seat:Vector3 (titik duduk lokal), spin(angle)}. Dipasang tersembunyi. */
  setTractorModel(model) {
    if (this.#tractor) this.group.remove(this.#tractor.group);
    this.#tractor = model ?? null;
    if (model) this.group.add(model.group);
    this.#applyMode();
  }

  /** Ganti mode (berhenti dulu). Traktor/mobil hanya bila modelnya sudah dimuat. Kembalikan mode aktif. */
  setMode(mode) {
    const def = KENDARAAN_BY_ID[mode];
    if (!def || (mode === 'traktor' && !this.#tractor) || (def.jenis === 'mobil' && !this.hasArmada)) return this.#mode;
    this.#mode = mode;
    this.state = { ...this.state, v: 0, vx: 0, vz: 0, steer: 0, lean: 0 };
    this.#braking = false;
    this.#applyMode();
    this.#applyVisual();
    return mode;
  }

  /** Pasang item di tangan kanan (null = tangan kosong). Objek dipakai ulang; yang lama dilepas dari tangan. */
  setHeldItem(item) {
    if (this.#held?.object === item?.object) return;
    this.#held?.object.removeFromParent();
    this.#held = item ?? null;
    if (item) {
      this.#rider.parts.handR.add(item.object);
      item.object.rotation.set(item.carry, 0, 0);
      item.object.visible = this.#mode === 'jalan';
    }
  }

  /** Sedang memutar animasi pakai item (aksi berikutnya ditahan). */
  get busy() { return this.#use !== null; }

  /** Gaya animasi pakai yang sedang berjalan (null = tidak ada) dan fasenya 0..1 (untuk efek partikel). */
  get useStyle() { return this.#use?.style ?? null; }
  get usePhase() { return this.#use ? this.#use.t / this.#use.dur : 0; }

  /**
   * Putar animasi pakai item: 'cangkul' | 'gembor' | 'raih'. Hanya saat jalan kaki; pemain diam selama animasi.
   * onHit dipanggil sekali saat ayunan kena (USE_HIT), atau langsung bila animasi tidak bisa diputar / dibatalkan.
   */
  useItem(style, onHit = null) {
    if (this.#mode !== 'jalan' || this.#use) {
      onHit?.();
      return false;
    }
    this.#use = { style, t: 0, dur: USE_DURATION[style] ?? 0.5, onHit };
    this.state = { ...this.state, v: 0 };
    return true;
  }

  /** Jalankan efek aksi yang tertunda (sekali). */
  #fireHit() {
    const fn = this.#use?.onHit;
    if (this.#use) this.#use.onHit = null;
    fn?.();
  }

  /** Pindahkan pengendara ke sadel / tanah / kursi traktor sesuai mode; tampilkan mesh yang sesuai. */
  #applyMode() {
    const r = this.#rider;
    if (!r) return;
    const hip = r.parts.body.userData.baseY;
    this.#parts.frame.visible = this.#mode === 'sepeda';
    if (this.#held) this.#held.object.visible = this.#mode === 'jalan';
    if (this.#mode !== 'jalan' && this.#use) { // ganti kendaraan di tengah ayunan: efek tetap terjadi
      this.#fireHit();
      this.#use = null;
    }
    if (this.#tractor) this.#tractor.group.visible = this.#mode === 'traktor';
    this.prepare(this.#mode);
    if (this.#model) this.#model.root.visible = false;
    this.#model = this.#models.get(this.#mode);
    if (this.#model) this.#model.root.visible = true;
    this.#showRider();
    if (this.#mode === 'sepeda') {
      this.#parts.saddleMount.add(r.group);
      r.group.position.set(0, RIDER_SEAT_LIFT - hip, 0);
    } else if (this.#mode === 'traktor') {
      this.#tractor.group.add(r.group);
      r.group.position.set(this.#tractor.seat.x, this.#tractor.seat.y + RIDER_SEAT_LIFT - hip, this.#tractor.seat.z);
    } else {
      this.group.add(r.group);
      r.group.position.set(0, 0, 0);
    }
  }

  /** Pasang Humanoid di sadel (pinggul tepat di atas sadel). */
  #mountRider(riderOpts) {
    const rider = createMixamoRider(getMixamoFactory()) ?? createHumanoid({
      skin: 0xc68642, shirt: 0x1abc9c, pants: 0x2b2b44, hair: 0x1a1210,
      height: 1.7, hat: 0xffffff, ...riderOpts,
    });
    rider.group.position.set(0, RIDER_SEAT_LIFT - rider.parts.body.userData.baseY, 0); // tinggi pinggul per avatar
    this.#parts.saddleMount.add(rider.group);
    return rider;
  }

  /**
   * Pasang fungsi collider `(x, z) → {x, z}` yang mengembalikan posisi valid.
   * Dipanggil setelah tiap langkah fisika.
   */
  setCollider(fn) { this.#collider = typeof fn === 'function' ? fn : null; }

  /**
   * Pasang layanan terrain ({heightAt, gradeAlong}); null = datar. Tinggi tanah langsung diperbarui
   * (teleport/perjalanan cepat tidak menunggu frame berikutnya).
   */
  setTerrain(terrain) {
    this.#terrain = terrain && typeof terrain.heightAt === 'function' ? terrain : null;
    this.#groundY = this.#terrain ? this.#terrain.heightAt(this.state.x, this.state.z) : 0;
    this.#applyVisual();
  }

  /** Tinggi tanah di bawah sepeda (m). */
  get groundY() { return this.#groundY; }

  /** Tampilkan/sembunyikan pengendara (disembunyikan di kamera orang pertama: kamera berada di kepalanya). */
  setRiderVisible(visible) {
    this.#riderShown = Boolean(visible);
    this.#showRider();
  }

  /** Motor punya pengendara sendiri, mobil tertutup: karakter pemain hanya tampil di mode lain. */
  #showRider() {
    this.#rider.group.visible = this.#riderShown && !this.#model;
    this.#model?.setFirstPerson(!this.#riderShown);
  }

  /** Bunyikan bel / klakson (Space). */
  ring() {
    this.onRing?.();
    return this.#bell.ring(this.def.jenis);
  }

  /** Arahkan bel ke AudioBus bersama (kanal 'bell'); null = konteks sendiri. */
  setAudioBus(bus) { this.#bell.setAudioBus(bus); }

  get position() { return this.#posVec.set(this.state.x, this.#groundY, this.state.z); }
  get yaw() { return this.state.yaw; }
  get speedKmh() { return Math.abs(this.state.v) * 3.6; }

  /**
   * @param {number} dt detik
   * @param {{bikePos?:THREE.Vector3, time:number, input?:import('../core/Input.js').Input}} ctx
   */
  update(dt, ctx = {}) {
    const total = clamp(Number.isFinite(dt) ? dt : 0, 0, MAX_DT * MAX_SUBSTEPS);
    const n = Math.max(1, Math.min(MAX_SUBSTEPS, Math.ceil(total / SUBSTEP_DT)));
    const sub = Math.min(MAX_DT, total / n);
    const step = Math.min(total, MAX_DT); // animasi & tanah: sekali per frame
    const cmd = this.#use ? { pedal: 0, steer: 0, sprint: false } : readCommand(ctx.input); // diam saat pakai item
    if (ctx.input?.consumePress?.('Space')) this.ring();
    this.#braking = cmd.pedal < 0 && this.state.v > 0.5;
    this.#dt = step;
    const t = this.#terrain;
    for (let i = 0; i < n && sub > 0; i += 1) { // sub-langkah: laju dunia benar walau fps < 20
      const grade = t ? t.gradeAlong(this.state.x, this.state.z, this.state.yaw) : 0;
      const next = this.#mode === 'jalan'
        ? this.#stepFoot(cmd, sub, ctx.cameraYaw)
        : stepBike(this.state, cmd, sub, { grade, cfg: this.#mode === 'sepeda' ? this.#cfg : this.def.fisika });
      const prev = this.state;
      this.state = isStateFinite(next) ? this.#resolveCollision(next, prev, sub) : this.state;
    }
    this.#updateGround(step);
    this.#walkPhase += step * (this.state.v ?? 0) / 1.4;
    this.#idleT += step;
    if (this.#use) {
      const u = this.#use;
      u.t += step;
      if (u.t >= u.dur * (USE_HIT[u.style] ?? 0.5)) this.#fireHit();
      if (u.t >= u.dur) this.#use = null;
    }
    this.#applyVisual();
  }

  /** Jalan kaki relatif kamera (stepWalk, sama dengan interior): W searah kamera, A/D menyamping; badan menghadap arah gerak. */
  #stepFoot(cmd, dt, cameraYaw) {
    const s = this.state;
    const w = stepWalk({ x: s.x, z: s.z, yaw: s.yaw, vx: s.vx ?? 0, vz: s.vz ?? 0 },
      { forward: cmd.pedal, strafe: -cmd.steer, run: cmd.sprint, yaw: Number.isFinite(cameraYaw) ? cameraYaw : s.yaw }, dt, null, FOOT);
    const v = Math.hypot(w.vx, w.vz);
    let yaw = s.yaw;
    if (v > FOOT_FACE_MIN_V) {
      const diff = Math.atan2(Math.sin(Math.atan2(w.vx, w.vz) - yaw), Math.cos(Math.atan2(w.vx, w.vz) - yaw));
      yaw += clamp(diff, -FOOT_TURN_RATE * dt, FOOT_TURN_RATE * dt);
    }
    return { ...s, x: w.x, z: w.z, vx: w.vx, vz: w.vz, v, yaw, steer: 0, lean: 0 };
  }

  /** Badan panjang: hidung/sisi/buntut tidak boleh menembus. Mentok total = berhenti, serempet = melambat. */
  #resolveBody(s, prev, dt) {
    const probes = this.#model?.probes;
    if (!probes || !this.#probe) return s;
    const r = resolveFootprint(prev, s, probes, this.#probe);
    if (!r.hit) return s;
    const stuck = r.x === prev.x && r.z === prev.z;
    return { ...s, x: r.x, z: r.z, yaw: r.yaw, v: stuck ? 0 : s.v * (1 - Math.min(1, 4 * dt)) };
  }

  /** Terapkan collider eksternal; bila posisi digeser: menyusur dinding (slideResponse), bukan berhenti. */
  #resolveCollision(next, prev, dt) {
    const s = this.#resolveBody(next, prev, dt);
    if (!this.#collider) return s;
    const c = this.#collider(s.x, s.z);
    if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.z)) return s;
    if (c.x === s.x && c.z === s.z) return s;
    const r = slideResponse(s.v, s.yaw, { dx: s.x - prev.x, dz: s.z - prev.z }, { dx: c.x - prev.x, dz: c.z - prev.z }, dt);
    return { ...s, x: c.x, z: c.z, v: r.v, yaw: r.yaw };
  }

  /** Tinggi tanah & pitch rangka (−atan(grade), dihaluskan) dari terrain di posisi baru. */
  #updateGround(dt) {
    const t = this.#terrain;
    if (!t) return;
    const s = this.state;
    this.#groundY = t.heightAt(s.x, s.z);
    const target = this.#mode === 'jalan' ? 0 : -Math.atan(t.gradeAlong(s.x, s.z, s.yaw)); // pejalan tetap tegak
    this.#pitch += (target - this.#pitch) * Math.min(1, PITCH_SMOOTHING * dt);
  }

  /** Salin state ke transform mesh & pose pengendara. */
  #applyVisual() {
    const s = this.state;
    const p = this.#parts;
    this.group.position.set(s.x, this.#groundY, s.z);
    this.group.rotation.y = s.yaw;
    this.group.rotation.x = this.#pitch;
    if (this.#mode !== 'sepeda') return this.#applyOtherMode(s);
    p.frame.rotation.z = s.lean ?? 0;           // sim: lean negatif saat belok kiri (+X)
    p.steer.rotation.y = clamp(s.steer ?? 0, -STEER_VISUAL_RAD, STEER_VISUAL_RAD); // steer sudah radian
    p.wheelF.rotation.x = s.wheelSpin ?? 0;
    p.wheelR.rotation.x = s.wheelSpin ?? 0;
    p.crankL.rotation.x = s.pedalAngle ?? 0;
    p.crankR.rotation.x = (s.pedalAngle ?? 0) + Math.PI;
    this.#cycle(s.pedalAngle ?? 0);
  }

  /** Pose bersepeda/duduk di sadel (pengendara Humanoid atau Mixamo). */
  #cycle(pedal) {
    if (this.#rider.mixamo) this.#rider.cycle(pedal, this.#riderGeo);
    else animateCycling(this.#rider, pedal, this.#riderGeo);
  }

  /** Motor/mobil, pose jalan/diam, atau duduk di traktor + putaran roda traktor. */
  #applyOtherMode(s) {
    if (this.#model) {
      this.#model.update(this.#dt, { v: s.v, lean: s.lean ?? 0, braking: this.#braking, steer: s.steer ?? 0 });
      return;
    }
    if (this.#mode === 'traktor') {
      this.#tractor?.spin(s.wheelSpin ?? 0);
      this.#cycle(0);
      return;
    }
    const use = this.#use;
    const r = this.#rider;
    if (use) (r.mixamo ? r.use(use.t / use.dur, use.style) : animateUseItem(r, use.t / use.dur, use.style));
    else if (Math.abs(s.v ?? 0) < 0.15) (r.mixamo ? r.idle(this.#idleT) : animateIdle(r, this.#idleT));
    else (r.mixamo ? r.walk(this.#walkPhase) : animateWalk(r, this.#walkPhase));
    const held = this.#held;
    if (!held) return;
    if (held.shoulder && !use) { // dipanggul: lengan kanan ditekuk ke pundak, menimpa ayunan lengan jalan/diam
      if (r.mixamo) r.carry();
      else {
        this.#rider.parts.shoulderR.rotation.set(-0.25, 0, -0.12);
        this.#rider.parts.elbowR.rotation.x = -1.9;
      }
    }
    const ph = use ? use.t / use.dur : 0;
    const k = !use ? 0 : ph < 0.15 ? ph / 0.15 : ph > 0.85 ? (1 - ph) / 0.15 : 1; // bawa → posisi kerja → bawa
    held.object.rotation.x = held.carry + (held.work - held.carry) * k + (use ? useItemTilt(ph, use.style) : 0);
  }

  dispose() {
    this.#bell.dispose();
    this.#models.dispose();
  }
}
