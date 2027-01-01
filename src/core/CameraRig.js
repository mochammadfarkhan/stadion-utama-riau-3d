import * as THREE from 'three';
import { PovDirector } from './PovDirector.js';
import { bindLookDrag } from './lookDrag.js';
import { CITY, EXIT_KEY, POV_BY_KEY } from './cameraPresets.js';
import {
  ANGLED, angledOffset, clampDistance, decayYawOffset, shouldSnapAngled, stepPosition, stepYaw, wrap as wrapYaw, zoomDistance,
} from './cameraAngled.js';
import {
  THIRD, cameraFloor, decayLook, firstPersonDirection, followYaw, lookAhead, pullInOffset, shouldSnap, speedFov, sweepOffset,
  thirdPersonOffset, wrapAngle,
} from './cameraMath.js';

const FIRST_PERSON_EYE = new THREE.Vector3(0, 1.55, 0.15);
const FOLLOW_SMOOTHING = 6;        // default; dapat diubah lewat rig.followSmoothing
const MOUSE_SENSITIVITY = 0.0022;  // rad/piksel pada sensitivity = 1
const CAMERA_MODES = Object.freeze(['third', 'first', 'angled']);
const ANGLED_ZOOM_RATE = 8; // 1/s: jarak tampil mengejar jarak yang diminta
const PITCH_LIMIT = Math.PI / 2.4;
const FLAT = () => 0;
const FOLLOW_MIN_V = 0.3;   // m/s: sepeda diam → arah kamera tidak dipaksa menyusul
const FOV_RATE = 4;         // 1/s: FOV kecepatan dihaluskan
const FOV_EPS = 0.05;       // derajat: proyeksi diperbarui hanya bila berubah lebih dari ini
const FIRST_ROLL = 0.5;     // orang pertama: cakrawala miring setengah lean

/**
 * CameraRig: kamera pemain third-person (default) atau first-person, ditambah sudut
 * pandang (POV) lewat PovDirector. Selalu SATU kamera yang sama, sehingga rantai
 * post-processing, label, dan bayangan tidak perlu diganti saat pindah POV.
 * Mouse mengatur pandangan pemain, atau orbit saat POV aktif: default SERET di kanvas (kursor tetap terlihat,
 * lookDrag.js); pointer lock hanya bila `kunciKursor` (setelan camera.kunciKursor, mode lama).
 */
export class CameraRig {
  constructor(camera, domElement) {
    this.camera = camera;
    this.dom = domElement;
    this.mode = 'third';
    this.yawOffset = 0;
    /** Yaw kamera dunia milik rig (jalan kaki relatif kamera): null = ikut arah sepeda + yawOffset. */
    this.freeYaw = null;
    this.pitch = 0.12;
    this._idle = 0;                          // detik sejak input lihat terakhir (kembali ke belakang sepeda setelah jeda)
    this._snap = true;                       // loncat ke pose ideal pada frame berikutnya (awal, ganti mode, teleport)
    this.obstacleTest = null;                // (x, z) => bool bebas; dipakai menarik kamera dari dinding
    this.locked = false;
    /** Mode lama: true = requestLock() mengunci pointer (kursor hilang). Default false: kursor selalu terlihat. */
    this.kunciKursor = false;
    this.sensitivity = 1;                    // pengali MOUSE_SENSITIVITY (settings camera.sensitivity)
    this.followSmoothing = FOLLOW_SMOOTHING; // 1/s (settings camera.followSmoothing)
    this.distanceScale = 1; // pengali jarak orang ketiga (mis. traktor lebih besar dari sepeda)
    this.lookHeight = THIRD.lookHeight;    // tinggi titik pandang (truk/bus: lebih tinggi)
    this.elevation = THIRD.baseElevation;  // elevasi dasar orang ketiga (truk/bus: melihat melewati atap)
    this._thirdCfg = THIRD;  // THIRD menurut tiga nilai di atas (dibuat ulang hanya saat berubah)
    this._followYaw = null;  // arah kamera orang ketiga: menyusul arah sepeda (followYaw), tidak dikunci
    this._fovShown = null;   // FOV kecepatan yang sedang tampil
    /** Kurangi gerakan (aksesibilitas): FOV kecepatan & titik pandang ke depan mati. */
    this.reduceMotion = false;
    this.invertY = false;    // balik sumbu Y (settings camera.invertY)
    this.touchSensitivity = 1;
    this.padSensitivity = 1;
    this.userFov = camera.fov;               // FOV pengaturan; mode angled memakai ANGLED.fov
    this.angledDistance = ANGLED.defaultDistance; // jarak kamera 3/4 (m), diminta pemain/pengaturan
    this.angledLockYaw = false;              // true: yaw hanya berubah lewat input pemain (settings camera.angledLockYaw)
    this._angledShown = ANGLED.defaultDistance;
    this._angledYaw = 0;                     // yaw tampil kamera (mengejar arah sepeda dengan lag)
    this._angledOffset = 0;                  // offset yaw manual (drag / tombol putar)
    this._angledIdle = 0;
    this._prevMode = null;
    this._angledTarget = new THREE.Vector3();
    this.lodPoint = new THREE.Vector3().copy(camera.position); // titik jarak LOD: pemain (angled) atau kamera
    this.director = new PovDirector(camera);
    this._heightAt = FLAT;                   // tanah (M1): fokus/target/lantai kamera relatif heightAt
    /** Titik fokus tampilan: posisi sepeda (mode pemain) atau titik pandang (POV). */
    this.focus = new THREE.Vector3();
    this._source = null;
    this._bike = null;
    this._target = new THREE.Vector3();
    this._desired = new THREE.Vector3();
    this._eye = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._offset = new THREE.Vector3();
    this._playerPose = (out) => this.#writePlayerPose(out);
    this._abort = new AbortController();
    this.#bindPointer();
  }

  #bindPointer() {
    const { signal } = this._abort;
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.dom;
    }, { signal });
    document.addEventListener('mousemove', (e) => {
      if (this.director.isCity) { // pratinjau kota: seret = geser peta (tanpa pointer lock)
        if (e.buttons) this.lookBy(e.movementX, e.movementY);
        return;
      }
      // Mode 3/4: yaw hanya lewat DRAG (tombol mouse ditahan), tidak perlu pointer lock.
      if (this.#angledActive) {
        if (e.buttons) this.lookBy(e.movementX, 0);
        return;
      }
      if (this.locked) this.lookBy(e.movementX, e.movementY); // mode lama (kunciKursor)
    }, { signal });
    // Orang ketiga/pertama/POV: seret yang dimulai di kanvas (Kota & 3/4 memakai jalur e.buttons di atas).
    bindLookDrag(this.dom, (dx, dy) => this.lookBy(dx, dy), signal, () => !this.director.isCity && !this.#angledActive);
    this.dom.addEventListener('wheel', (e) => {
      if (this.#angledActive) this.setAngledDistance(zoomDistance(this.angledDistance, e.deltaY));
      else this.director.zoomBy(e.deltaY);
    }, { signal, passive: true });
  }

  /**
   * Geser arah lihat dalam satuan "piksel mouse": dipakai mouse (pointer lock), drag sentuh,
   * dan stick kanan gamepad. Di POV diteruskan ke PovDirector.
   * @param {number} dx @param {number} dy @param {number} [scale=1] pengali kepekaan (sentuh > mouse)
   */
  lookBy(dx, dy, scale = 1, source = 'mouse') {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (this.invertY) dy = -dy;
    const device = source === 'touch' ? this.touchSensitivity : source === 'pad' ? this.padSensitivity : this.sensitivity;
    const k = MOUSE_SENSITIVITY * device * scale;
    if (this.director.isCity) { // piksel layar → meter di titik pandang
      const h = Math.max(1, this.dom.clientHeight || 720);
      this.director.panDrag(dx * scale, dy * scale, (2 * this.director.cityDistance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / h);
      return;
    }
    if (this.director.mode === 'pov') {
      this.director.look(dx * k, dy * k);
      return;
    }
    if (this.mode === 'angled') {
      this.rotateAngled(-dx * k);
      return;
    }
    this._idle = 0;
    if (this.freeYaw !== null) this.freeYaw = wrapAngle(this.freeYaw - dx * k);
    else this.yawOffset = wrapAngle(this.yawOffset - dx * k);
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * k, -PITCH_LIMIT, PITCH_LIMIT);
  }

  /** Pratinjau kota (tombol K): geser `forward`/`right` (−1..1 per detik × dt, sebanding jarak) dan putar `turn` (−1..1). */
  moveCity(forward, right, turn, dt) {
    const d = this.director;
    if (!d.isCity) return;
    if (forward || right) {
      const step = d.cityDistance * CITY.panRate * dt;
      d.panBy(forward * step, right * step);
    }
    if (turn) d.look(-turn * CITY.yawRate * dt, 0);
  }

  get #angledActive() { return this.mode === 'angled' && !this.director.active; }

  /** Putar yaw kamera 3/4 sebesar `delta` rad. */
  rotateAngled(delta) {
    if (!Number.isFinite(delta)) return;
    this._angledYaw = wrapYaw(this._angledYaw + delta);
    this._angledOffset = wrapYaw(this._angledOffset + delta);
    this._angledIdle = 0;
  }

  /** Atur jarak kamera 3/4 (dijepit 10-45 m). */
  setAngledDistance(d) {
    this.angledDistance = clampDistance(d);
  }

  /** Pasang layanan terrain ({heightAt}); null = datar. Diteruskan ke PovDirector (pose POV relatif tanah). */
  setTerrain(terrain) {
    this._heightAt = typeof terrain?.heightAt === 'function' ? terrain.heightAt : FLAT;
    this.director.setHeightAt(this._heightAt === FLAT ? null : this._heightAt);
  }

  /** Pasang uji ruang bebas kamera `(x, z) => boolean` (lihat Collider.isCameraClear); null = tanpa tabrakan. */
  setObstacleTest(fn) { this.obstacleTest = typeof fn === 'function' ? fn : null; }

  /** Sesudah pemain dipindahkan (perjalanan cepat): kamera di belakang arah hadap baru, bukan arah lama. */
  recenter(yaw) {
    this.yawOffset = 0;
    if (this.freeYaw !== null && Number.isFinite(yaw)) this.freeYaw = wrapAngle(yaw);
    this._snap = true;
  }

  /** True saat kamera orang pertama sedang dipakai (bukan POV): rider disembunyikan agar kamera tidak di dalam kepala. */
  get firstPersonView() { return this.mode === 'first' && !this.director.active; }

  /** Lepas semua listener (dipanggil saat aplikasi dibongkar). */
  dispose() {
    this._abort.abort();
  }

  /** Kunci pointer (mode lama). kunciKursor false: tidak berbuat apa-apa, kursor tetap terlihat. */
  requestLock() {
    if (!this.kunciKursor) return;
    try {
      const p = this.dom.requestPointerLock?.();
      p?.catch?.(() => { this.locked = false; }); // ditolak (mis. iframe): tetap third-person
    } catch {
      this.locked = false;
    }
  }

  toggleMode() {
    this.setMode(this.mode === 'third' ? 'first' : 'third');
    return this.mode;
  }

  /** C: nyalakan/matikan mode 3/4; mematikan kembali ke mode sebelumnya (third bila belum ada). */
  toggleAngled() {
    if (this.mode === 'angled') this.setMode(this._prevMode && this._prevMode !== 'angled' ? this._prevMode : 'third');
    else this.setMode('angled');
    return this.mode;
  }

  /** Set mode kamera pemain ('third' | 'first'); mode tak dikenal diabaikan. */
  setMode(mode) {
    if (!CAMERA_MODES.includes(mode) || mode === this.mode) return;
    this._prevMode = this.mode;
    this.mode = mode;
    this.yawOffset = 0;
    this._angledOffset = 0;
    this._angledIdle = 0;
    this.#applyBaseFov();
    this.pitch = mode === 'first' ? 0 : 0.12;
    this._idle = 0;
    this._snap = true;
  }

  /** FOV dasar (settings camera.fov); dipakai kamera pemain & dipulihkan setelah POV. */
  setBaseFov(fov) {
    this.userFov = fov;
    this.#applyBaseFov();
  }

  #applyBaseFov() {
    const fov = this.mode === 'angled' ? ANGLED.fov : this.userFov;
    this.director.setBaseFov(fov);
    this._fovShown = fov;
    if (this.director.active) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Sumber posisi entitas untuk POV (lihat core/povSource.js). Harus punya `bike`
   * (getter state sepeda) dan fungsi ball/runner/vendor.
   */
  attachSource(source) {
    this._source = source;
  }

  get previousMode() { return this._prevMode; }
  get povId() { return this.director.povId; }
  get povLabel() { return this.director.label; }
  /** True bila kontrol sepeda harus dibekukan (POV aktif yang tidak mengendalikan sepeda). */
  get freezesBike() { return this.director.freezesBike; }

  /**
   * Tangani tombol POV: Digit1..7 masuk POV (tekan lagi: pindah subjek bila POV punya
   * banyak subjek, selain itu keluar), Digit0 keluar. Mengembalikan label untuk toast
   * atau string kosong bila keluar; null bila tombol bukan milik POV.
   */
  handlePovKey(code) {
    if (code === EXIT_KEY) return this.exitPov() ? 'Kembali ke pemain' : null;
    const def = POV_BY_KEY[code];
    if (!def || !this._source) return null;
    const d = this.director;
    if (d.povId === def.id) {
      if (!def.cycle) return this.exitPov() ? 'Kembali ke pemain' : null;
      const count = this.#subjectCount(def.id);
      d.setSubject((d.subject + 1) % Math.max(1, count));
      return `${d.label} ${(d.subject % Math.max(1, count)) + 1}/${count}`; // POV region: label POV subjek
    }
    return d.enter(def, this._source, 0) ? d.label : null;
  }

  #subjectCount(id) {
    const s = this._source;
    if (id === 'pelari') return s.runnerCount?.() ?? 1;
    if (id === 'pedagang') return s.vendorCount?.() ?? 1;
    if (id === 'region') return s.regionPovCount?.() ?? 1;
    return 1;
  }

  /** Keluar POV; `instant` (perjalanan cepat): tanpa transisi, kamera pemain melompat ke posenya. */
  exitPov({ instant = false } = {}) {
    const was = this.director.mode === 'pov';
    this.director.exit({ instant });
    if (was && instant) this._snap = true;
    return was;
  }

  /**
   * @param {{x:number,z:number,yaw:number}} bike
   * @param {number} dt
   * @param {number} [time] detik sejak mulai (untuk POV orbit)
   */
  update(bike, dt, time = 0) {
    if (!bike || !Number.isFinite(bike.x) || !Number.isFinite(bike.z) || !Number.isFinite(bike.yaw)) return; // state rusak: pertahankan kamera
    this._bike = bike;
    this.focus.set(bike.x, this._heightAt(bike.x, bike.z), bike.z);
    if (this.director.active && this._source) {
      const handled = this.director.update(dt, time, this._source, this._playerPose);
      const f = this.director.focus;
      if (this.director.active) this.focus.set(f.x, this._heightAt(f.x, f.z), f.z);
      if (handled) { this.#syncLodPoint(); return; }
    }
    if (this.mode === 'first') { this._followYaw = bike.yaw; this.#updateFirst(bike, dt); }
    else if (this.mode === 'angled') this.#updateAngled(bike, dt);
    else this.#updateThird(bike, dt);
    this.#syncLodPoint();
  }

  /** Jarak LOD (humanoid dll): mode 3/4 memakai POSISI PEMAIN (kamera 24 m dari pemain salah memilih LOD), selain itu kamera. */
  #syncLodPoint() {
    if (this.mode === 'angled' && !this.director.active) this.lodPoint.copy(this.focus);
    else this.lodPoint.copy(this.camera.position);
  }

  /**
   * Jalan kaki luar ruang: kamera memegang yaw dunianya sendiri (badan berputar ke arah gerak tanpa memutar kamera).
   * Mati: offset diambil dari posisi kamera sekarang, lalu kembali pelan ke belakang sepeda (decayLook).
   */
  setFreeYaw(on) {
    const bikeYaw = this._bike?.yaw ?? 0;
    if (on && this.freeYaw === null) {
      this.freeYaw = wrapAngle(bikeYaw + this.yawOffset);
      this.yawOffset = 0;
    } else if (!on && this.freeYaw !== null) {
      this.yawOffset = wrapAngle(this.freeYaw - bikeYaw);
      this.freeYaw = null;
    }
  }

  /** Yaw kamera dunia (arah "maju" untuk jalan kaki). */
  get cameraYaw() { return this.freeYaw ?? (this._followYaw ?? this._bike?.yaw ?? 0) + this.yawOffset; }

  /** Pose pemain ideal (tanpa smoothing) untuk transisi kembali dari POV. */
  #writePlayerPose(out) {
    const bike = this._bike;
    if (this.mode === 'first') this.#poseFirst(bike, this._desired, this._target);
    else if (this.mode === 'angled') this.#poseAngled(bike, this._desired, this._target);
    else this.#poseThird(bike, this._desired, this._target);
    out.px = this._desired.x; out.py = this._desired.y; out.pz = this._desired.z;
    out.tx = this._target.x; out.ty = this._target.y; out.tz = this._target.z;
  }

  #poseFirst(bike, outPos, outTarget) {
    const own = bike.eye; // titik mata kendaraan (kursi sopir / motor); tanpa itu mata bawaan
    const eye = this._eye.copy(own ?? FIRST_PERSON_EYE);
    if (!own && Number.isFinite(bike.eyeHeight)) eye.y = bike.eyeHeight; // traktor: mata lebih tinggi
    else if (own) eye.y += own.z * -Math.sin(bike.pitch ?? 0); // hidung naik di tanjakan: mata ikut
    eye.applyAxisAngle(THREE.Object3D.DEFAULT_UP, bike.yaw);
    outPos.set(bike.x + eye.x, this._heightAt(bike.x, bike.z) + eye.y, bike.z + eye.z);
    const d = firstPersonDirection(this.freeYaw ?? bike.yaw + this.yawOffset, this.pitch);
    outTarget.set(outPos.x + d.x, outPos.y + d.y, outPos.z + d.z);
  }

  /** Pose orang ketiga ideal: orbit konstan di sekitar titik pandang, sudah ditarik dari dinding. */
  #poseThird(bike, outPos, outTarget) {
    const ahead = this.reduceMotion ? 0 : lookAhead(bike.v ?? 0); // titik pandang sedikit di depan saat melaju
    outTarget.set(bike.x + Math.sin(bike.yaw) * ahead, this._heightAt(bike.x, bike.z) + this.lookHeight, bike.z + Math.cos(bike.yaw) * ahead);
    const yaw = this.freeYaw ?? (this._followYaw ?? bike.yaw) + this.yawOffset;
    const cfg = this.#thirdCfg(); // jarak traktor dihitung SEBELUM uji dinding (dulu dikalikan sesudahnya → masuk dinding)
    // Terhalang dinding: geser sudut orbit ke posisi bebas terdekat; bila semua terhalang, tarik mendekat.
    const safe = (this.obstacleTest && sweepOffset(outTarget, yaw, this.pitch, this.obstacleTest, { cfg }))
      || this.#pullIn(outTarget, thirdPersonOffset(yaw, this.pitch, cfg));
    outPos.set(outTarget.x + safe.x, outTarget.y + safe.y, outTarget.z + safe.z);
  }

  /** Pose 3/4 ideal (tanpa smoothing): titik pandang = pemain, kamera di belakang yaw tampil. Tanpa pull-in dinding. */
  #poseAngled(bike, outPos, outTarget) {
    outTarget.set(bike.x, this._heightAt(bike.x, bike.z) + ANGLED.lookHeight, bike.z);
    const o = angledOffset(this._angledYaw, this.angledDistance);
    outPos.set(outTarget.x + o.x, outTarget.y + o.y, outTarget.z + o.z);
  }

  #updateAngled(bike, dt) {
    const goalTarget = this._target.set(bike.x, this._heightAt(bike.x, bike.z) + ANGLED.lookHeight, bike.z);
    const cam = this.camera.position;
    const snap = this._snap || shouldSnapAngled(
      this._angledTarget.x - goalTarget.x, this._angledTarget.y - goalTarget.y, this._angledTarget.z - goalTarget.z,
    );
    this._angledIdle += dt;
    this._angledOffset = decayYawOffset(this._angledOffset, dt, this._angledIdle);
    const yawGoal = this.angledLockYaw ? this._angledYaw : bike.yaw + this._angledOffset;
    if (snap) {
      this._angledTarget.copy(goalTarget);
      this._angledYaw = wrapYaw(yawGoal);
      this._angledShown = this.angledDistance;
      this._snap = false;
    } else {
      const t = stepPosition(this._angledTarget, goalTarget, dt);
      this._angledTarget.set(t.x, t.y, t.z);
      if (!this.angledLockYaw) this._angledYaw = stepYaw(this._angledYaw, yawGoal, dt);
      this._angledShown += (this.angledDistance - this._angledShown) * (1 - Math.exp(-ANGLED_ZOOM_RATE * dt));
    }
    const o = angledOffset(this._angledYaw, this._angledShown);
    const cx = this._angledTarget.x + o.x;
    const cz = this._angledTarget.z + o.z;
    cam.set(cx, Math.max(cameraFloor(this._heightAt(cx, cz)), this._angledTarget.y + o.y), cz);
    this.camera.lookAt(this._angledTarget);
  }

  /** THIRD dengan radius × distanceScale dan elevasi kendaraan; objek baru hanya saat berubah. */
  #thirdCfg() {
    const radius = THIRD.radius * this.distanceScale;
    if (this._thirdCfg.radius !== radius || this._thirdCfg.baseElevation !== this.elevation) {
      this._thirdCfg = Object.freeze({ ...THIRD, radius, baseElevation: this.elevation });
    }
    return this._thirdCfg;
  }

  /** FOV pengaturan + FOV kecepatan (dihaluskan); proyeksi diperbarui hanya bila berubah > FOV_EPS. */
  #applySpeedFov(v, dt) {
    const goal = this.reduceMotion ? this.userFov : speedFov(this.userFov, v ?? 0);
    const shown = this._fovShown ?? this.camera.fov;
    const next = shown + (goal - shown) * (1 - Math.exp(-FOV_RATE * Math.max(0, dt)));
    this._fovShown = next;
    if (Math.abs(this.camera.fov - next) > FOV_EPS) {
      this.camera.fov = next;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Arah orang ketiga menyusul arah sepeda; loncat saat snap; diam → tidak dipaksa. */
  #updateFollowYaw(bike, dt) {
    if (this._followYaw === null || this._snap || this.mode !== 'third') this._followYaw = bike.yaw;
    else if (Math.abs(bike.v ?? 1) >= FOLLOW_MIN_V) this._followYaw = followYaw(this._followYaw, bike.yaw, dt);
  }

  #pullIn(target, offset) {
    return this.obstacleTest ? pullInOffset(target, offset, this.obstacleTest) : offset;
  }

  #updateFirst(bike, dt = 0) {
    this.#poseFirst(bike, this.camera.position, this._target);
    this.camera.lookAt(this._target);
    if (Number.isFinite(bike.lean) && bike.lean !== 0) this.camera.rotateZ(-bike.lean * FIRST_ROLL); // cakrawala miring saat belok
    this.#applySpeedFov(bike.v, dt);
    this._snap = false;
  }

  #updateThird(bike, dt) {
    this.#updateFollowYaw(bike, dt);
    this.#applySpeedFov(bike.v, dt);
    // Kamera kembali ke belakang sepeda hanya setelah input lihat berhenti (tidak melawan mouse/jari/stick).
    this._idle += dt;
    if (this.freeYaw === null) this.yawOffset = decayLook(this.yawOffset, dt, this._idle);
    this.#poseThird(bike, this._desired, this._target);
    const cam = this.camera.position;
    if (this._snap || shouldSnap(cam.x - this._desired.x, cam.y - this._desired.y, cam.z - this._desired.z)) {
      cam.copy(this._desired); // awal / ganti mode / teleport: loncat, jangan terbang menembus bangunan
      this._snap = false;
    } else {
      // kendaraan kencang: penghalusan dipercepat agar kamera tidak tertinggal lebih dari ±2 m
      const rate = Math.max(this.followSmoothing, Math.abs(bike.v ?? 0) * 0.45);
      cam.lerp(this._desired, 1 - Math.exp(-rate * dt));
    }
    // Posisi hasil smoothing bisa menyilang sudut dinding: periksa ulang terhadap titik pandang.
    const offset = this._offset.set(cam.x - this._target.x, cam.y - this._target.y, cam.z - this._target.z);
    const safe = this.#pullIn(this._target, offset);
    const cx = this._target.x + safe.x;
    const cz = this._target.z + safe.z;
    cam.set(cx, Math.max(cameraFloor(this._heightAt(cx, cz)), this._target.y + safe.y), cz); // lantai = tanah di bawah kamera
    this.camera.lookAt(this._target);
  }
}
