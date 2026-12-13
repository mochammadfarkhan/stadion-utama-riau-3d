/**
 * Cahaya sekre (spec §8.2):
 * - TL 2 tabung (PointLight tanpa bayangan + tabung emisif) menyala otomatis 17:30–06:00; saklar membalik keadaan
 *   sampai batas otomatis berikutnya; kedip starter singkat saat menyala dari saklar/otomatis.
 * - Cahaya langit lewat jendela nako & pintu (SpotLight tanpa bayangan) mengikuti preset jam game, redup saat hujan.
 * - Sinar matahari langsung (DirectionalLight, SATU-SATUNYA penebar bayangan → bayangan bilah nako & teralis di
 *   lantai) mengikuti azimut/elevasi matahari game; hanya muncul bila sinarnya lolos lewat ujung selasar
 *   (windowSunFactor). Debu melayang di cahaya jendela.
 * - Env map RoomEnvironment (PMREM) untuk kilap keramik/kaca; exposure interior lewat setExposure (App).
 * Jumlah lampu & castShadow tetap sepanjang hidup interior (tanpa kompilasi ulang shader); "mati" = intensitas 0,
 * peta bayangan tidak diperbarui saat tidak ada sinar (shadow.autoUpdate = false).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { sunFromHour, lightingPreset } from '../../sim/dayCycle.js';
import { directionFromAngles } from '../../world/Lighting.js';
import { makeRng } from '../../entities/util.js';
import { SELASAR, WINDOW, WINDOW_CENTER, DOOR, TL_POS, ROOM } from './data.js';
import { sekreLook } from './look.js';

export const TL_ON_FROM = 17.5;
export const TL_ON_UNTIL = 6;
const TL_INTENSITY = 3.2; // R29 B8: 1,1 → 3,2 (malam didominasi LED ungu + langit biru); dulu 9 saat draw ber-cahaya gagal; // dulu 9: disetel saat draw ber-cahaya gagal (GL mismatch); dinding+ubin putih memantul, 1,1 cd cukup
const WINDOW_SPOT = 16;
const DOOR_SPOT = 12;
const FLICKER_S = 0.6;
const MOTES = 80;
const UP = new THREE.Vector3(0, 1, 0);
const WHITE = new THREE.Color(0xffffff);
const LED_COLOR = 0x8a3cff;
const HANGAT = new THREE.Color(0xffc896);
/**
 * Sinar sore artistik [INFERENSI] (rujukan visual user, bukan fisika): selasar beratap menghalangi matahari langsung
 * di hampir semua jam, jadi 15:00–17:30 sebuah SpotLight hangat dari selasar (di bawah atap) menyorot masuk lewat
 * jendela & pintu dengan cookie bergaris bilah tirai dan bayangan asli: garis cahaya jatuh di lantai, meja, dinding,
 * dan orang. Ruangan diredupkan agar kontras.
 */
export const SOROT_SORE = Object.freeze({ pos: [-1.6, 3.35, -4.6], target: [-2.1, 0.4, -2.0], intensity: 140 });
function createSorotSore() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, 512, 64);
  g.fillStyle = '#fff';
  for (let x = 0; x < 512; x += 16) g.fillRect(x + 5, 0, 9, 64); // bilah tirai vertikal → garis cahaya
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const spot = new THREE.SpotLight(0xffc48a, 0, 14, Math.PI / 5, 0.4, 2);
  spot.name = 'sorot-sore';
  spot.map = tex;
  spot.position.set(...SOROT_SORE.pos);
  spot.target.position.set(...SOROT_SORE.target);
  spot.castShadow = true;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.bias = -0.0008;
  spot.shadow.camera.near = 0.5;
  spot.shadow.camera.far = 14;
  spot.shadow.needsUpdate = true; // lihat catatan matahari-jendela: peta bayangan tidak boleh null
  return spot;
}
export const soreFactor = (h) => smoothstep(14.6, 15.4, wrapHour(h)) * (1 - smoothstep(17.1, 17.7, wrapHour(h)));
/** TL putih-kekuningan (rujukan foto: tabung TL 'warm white' sekre) [INFERENSI]. */
const TL_WARNA = 0xfff0d8;
/**
 * Eksposur interior (R29 B8), murni: siang 0,76 (dinding putih tidak terbakar), malam bertolak dari 0,7 dan naik saat
 * TL mati (mata beradaptasi ke gelap: LED + cahaya selasar tetap terbaca).
 */
export function interiorExposure(day, tl) {
  const d = clamp01(day);
  return 0.7 + 0.06 * d + 0.3 * (1 - d) * (1 - clamp01(tl));
}
/** Adaptasi halus menuju target (±1,5/detik, ~0,7 s); prev null = langsung (layar masih hitam saat masuk). */
export function stepExposure(prev, target, dt) {
  if (!Number.isFinite(prev)) return target;
  return prev + (target - prev) * Math.min(1, Math.max(0, dt) * 1.5);
}
/** Kelompok cahaya yang di-bake terpisah ke atlas GI (R29 B13); GI linear terhadap intensitas, jadi bobot runtime = intensitas / nominal. */
export const GI_GRUP = Object.freeze(['sore', 'langit', 'tl', 'led']);
const LED_INTENSITY = 2; // 16 → 7 menyapu seluruh ruang ungu setelah draw ber-cahaya diperbaiki; 3 = aksen, TL tetap penerang utama

/** Empat batang tipis menempel di sudut dinding-plafon (persegi hw × hd), satu geometri. */
function mergeStrips(hw, hd, y) {
  const g = [];
  for (const s of [-1, 1]) {
    g.push(new THREE.BoxGeometry(hw * 2, 0.025, 0.025).translate(0, y, s * hd));
    g.push(new THREE.BoxGeometry(0.025, 0.025, hd * 2).translate(s * hw, y, 0));
  }
  const out = mergeGeometries(g, false);
  for (const x of g) x.dispose();
  return out;
}

const wrapHour = (h) => (Number.isFinite(h) ? ((h % 24) + 24) % 24 : 0);
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** TL menyala otomatis 17:30–06:00 (spec §8.2). */
export function tlAutoOn(hour) {
  const h = wrapHour(hour);
  return h >= TL_ON_FROM || h < TL_ON_UNTIL;
}

/** Arah ke matahari dalam koordinat ruang (ruang diputar roomYaw terhadap dunia, konvensi yaw entitas). */
export function sunLocalDirection(hour, { azimuthOffsetDeg = 0, roomYaw = 0 } = {}, out = new THREE.Vector3()) {
  const sun = sunFromHour(hour);
  directionFromAngles(sun.elevationDeg, sun.azimuthDeg + azimuthOffsetDeg, out);
  return out.applyAxisAngle(UP, -roomYaw);
}

/**
 * 0..1: sinar dari pusat jendela menuju matahari keluar lewat ujung selasar yang terbuka sebelum menabrak atap
 * selasar atau dinding deret seberang. Selasar tanpa atap: cukup lewat di atas dinding seberang. Murni.
 * @param {{x:number,y:number,z:number}} dir arah ke matahari (ruang-lokal)
 */
export function windowSunFactor(dir, s = SELASAR, w = WINDOW_CENTER) {
  if (!dir || !(dir.y > 0.02) || !(dir.z < -0.02)) return 0;
  const tWall = (s.zSeberang - w.z) / dir.z;
  if (!s.beratap && w.y + dir.y * tWall > s.tinggiAtap) return 1;
  const tRoof = s.beratap ? (s.tinggiAtap - w.y) / dir.y : Infinity;
  const xEnd = dir.x > 0 ? s.ujungKanan : s.ujungKiri;
  const tEnd = Math.abs(dir.x) > 1e-4 ? (xEnd - w.x) / dir.x : Infinity;
  return smoothstep(-0.3, 0.3, Math.min(tWall, tRoof) - tEnd);
}

function createMotes() {
  const rnd = makeRng(81);
  const pos = new Float32Array(MOTES * 3);
  for (let i = 0; i < MOTES; i += 1) {
    pos.set([WINDOW.x - 0.6 + rnd() * 1.2, 0.8 + rnd() * 1.4, -2.9 + rnd() * 1.9], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const motes = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xfff1d6, size: 0.012, transparent: true, opacity: 0, depthWrite: false }));
  motes.name = 'debu-jendela';
  return motes;
}

/**
 * @param {{renderer?: THREE.WebGLRenderer|null, scene: THREE.Scene}} opts
 */
export function createSekreLighting({ renderer = null, scene }) {
  const group = new THREE.Group();
  group.name = 'cahaya-sekre';
  const hemi = new THREE.HemisphereLight(0xdfe8f5, 0x6b4a3a, 0.2);
  const tl = TL_POS.map((p) => {
    const l = new THREE.PointLight(TL_WARNA, 0, 0, 2); // putih-kekuningan (R29 B8; dulu 0xf2f6ff kebiruan)
    l.position.set(p.x, p.y - 0.15, p.z);
    return l;
  });
  const windowSpot = new THREE.SpotLight(0xffffff, 0, 0, Math.PI / 3, 0.85, 2);
  windowSpot.position.set(WINDOW_CENTER.x, 1.95, -3.5);
  windowSpot.target.position.set(-0.6, 0, 0.6);
  const doorSpot = new THREE.SpotLight(0xffffff, 0, 0, Math.PI / 3.2, 0.9, 2);
  doorSpot.position.set((DOOR.x0 + DOOR.x1) / 2, 2.0, -3.6);
  doorSpot.target.position.set(1.0, 0, 0);
  const sun = new THREE.DirectionalLight(0xffffff, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -4.5, right: 4.5, top: 4.5, bottom: -4.5, near: 0.5, far: 30 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0005;
  sun.shadow.radius = 2;
  sun.shadow.blurSamples = 8;
  sun.shadow.autoUpdate = false;
  sun.target.position.set(WINDOW_CENTER.x, 0, -1.0);
  // WAJIB: render peta bayangan SEKALI walau sinar mati. Peta yang belum pernah dirender (shadow.map null) membuat
  // three r186 mengikat DepthTexture kosong tanpa compareFunction ke sampler2DShadow larik → GL_INVALID_OPERATION,
  // SEMUA draw bahan ber-cahaya dibuang (dulu: ruangan putih pudar di siang, hitam di malam).
  sun.shadow.needsUpdate = true;
  sun.name = 'matahari-jendela';
  const laptopGlow = new THREE.PointLight(0x9cc4ff, 0, 3, 2);
  laptopGlow.position.set(1.5, 1.05, 1.2);
  const motes = createMotes();
  const sorot = createSorotSore();
  // LED ungu suasana malam (foto 2, 3): strip emisif keliling plafon ruang utama + satu PointLight ungu
  const ledMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
  ledMat.name = 'sekre:led-ungu';
  const hw = ROOM.w / 2 - 0.03;
  const hd = ROOM.d / 2 - 0.03;
  const ledY = ROOM.h - 0.06;
  const led = new THREE.Mesh(mergeStrips(hw, hd, ledY), ledMat);
  led.name = 'led-ungu';
  const ledLight = new THREE.PointLight(LED_COLOR, 0, 0, 2);
  ledLight.position.set(0, ROOM.h - 0.4, 0);
  group.add(hemi, ...tl, windowSpot, windowSpot.target, doorSpot, doorSpot.target, sun, sun.target, laptopGlow, motes, led, ledLight, sorot, sorot.target);

  let envRT = null;
  if (renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    envRT = pmrem.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    pmrem.dispose();
    scene.environment = envRT.texture;
  }

  let override = null; // null = ikut jadwal otomatis; true/false = ditimpa saklar
  let lastAuto = null;
  let flicker = 0;
  let on = false;
  let t = 0;
  let exposure = null; // eksposur adaptasi mata (dihaluskan); null = frame pertama langsung ke target
  let tlLevel = 0; // tingkat TL terakhir (termasuk kedip starter), untuk bobot GI
  const dir = new THREE.Vector3();
  const tint = new THREE.Color();

  return {
    group,
    get tlOn() { return on; },
    /** Saklar: balik keadaan TL sekarang; berlaku sampai batas otomatis berikutnya (17:30 / 06:00). */
    toggleSwitch() {
      override = !on;
      on = override;
      if (on) flicker = FLICKER_S;
      return on;
    },
    /**
     * @param {number} dt
     * @param {{hour:number, preset:object, azimuthOffsetDeg?:number, roomYaw?:number, rain?:number,
     *   laptopActive?:boolean, tlMaterial?:THREE.Material, screenMaterial?:THREE.Material, setExposure?:(v:number)=>void,
     *   setLook?:(look:object)=>void, fx?:boolean}} s fx = efek interior (AO/bloom/sinar; mati di preset Rendah)
     */
    update(dt, s) {
      const d = Number.isFinite(dt) ? Math.max(0, dt) : 0;
      t += d;
      const auto = tlAutoOn(s.hour);
      if (auto !== lastAuto) {
        if (lastAuto !== null) {
          override = null;
          if (auto) flicker = FLICKER_S;
        }
        lastAuto = auto;
      }
      on = override ?? auto;
      flicker = Math.max(0, flicker - d);
      const level = on ? (flicker > 0 && Math.sin(flicker * 47) < 0.3 ? 0.08 : 1) : 0;
      for (const l of tl) l.intensity = TL_INTENSITY * level;
      tlLevel = level;
      if (s.tlMaterial) {
        s.tlMaterial.emissiveIntensity = 0.15 + 2.6 * level;
        s.tlMaterial.emissive.setHex(TL_WARNA);
      }

      const p = s.preset;
      const day = smoothstep(-4, 12, sunFromHour(s.hour).elevationDeg);
      const rain = clamp01(s.rain ?? 0);
      const wet = 1 - 0.55 * rain;
      hemi.intensity = (0.05 + 0.4 * p.hemiIntensity * day) * wet + 0.05 * level;
      hemi.color.setHex(p.hemiSky);
      tint.setHex(p.sunColor).lerp(WHITE, 0.55);
      windowSpot.color.copy(tint);
      doorSpot.color.copy(tint);
      windowSpot.intensity = WINDOW_SPOT * day * wet;
      doorSpot.intensity = DOOR_SPOT * day * wet;

      sunLocalDirection(s.hour, { azimuthOffsetDeg: s.azimuthOffsetDeg ?? 0, roomYaw: s.roomYaw ?? 0 }, dir);
      const sore = soreFactor(s.hour) * (1 - clamp01(rain * 2));
      const beam = windowSunFactor(dir) * day * (1 - clamp01(rain * 2));
      sorot.intensity = SOROT_SORE.intensity * sore * day;
      sorot.shadow.autoUpdate = sorot.intensity > 0.01;
      const redup = 1 - 0.65 * sore;
      hemi.intensity *= redup;
      hemi.color.lerp(HANGAT, 0.6 * sore); // grading hangat sore
      windowSpot.intensity *= redup;
      doorSpot.intensity *= redup;
      sun.intensity = p.sunIntensity * 0.9 * beam;
      sun.color.setHex(p.sunColor);
      sun.position.copy(sun.target.position).addScaledVector(dir, 12);
      sun.shadow.autoUpdate = beam > 0.01;

      motes.material.opacity = (0.15 + 0.5 * beam + 0.6 * sore) * day * wet;
      motes.position.y = 0.04 * Math.sin(t * 0.3);
      const night = 1 - day;
      ledLight.intensity = LED_INTENSITY * night;
      ledMat.color.setHex(LED_COLOR).multiplyScalar(0.15 + 2.2 * night); // > 1 malam: strip LED ikut bloom (R29 B5)
      const laptop = Boolean(s.laptopActive);
      laptopGlow.intensity = laptop ? (level > 0.5 ? 0.25 : 0.9) : 0;
      if (s.screenMaterial) s.screenMaterial.emissiveIntensity = laptop ? 1.4 : 0;
      if (scene.background?.isColor) scene.background.setHex(p.fogColor).multiplyScalar(0.6 + 0.4 * wet);
      scene.environmentIntensity = (0.05 + 0.25 * day * wet + 0.04 * level) * (1 - 0.8 * sore);
      exposure = stepExposure(exposure, interiorExposure(day, level), d);
      s.setExposure?.(exposure);
      const look = sekreLook({ day, sore, tl: level, rain, fx: s.fx !== false });
      if (look.berkas) Object.assign(look.berkas, { waktu: t, matahari: sun, sorot }); // R29 B12: BerkasSinarPass membaca peta bayangan kedua lampu
      s.setLook?.(look);
    },
    /**
     * Bobot tiap kelompok cahaya GI (0..1; 1 = intensitas nominal saat di-bake). Hemisfer/env tidak ikut: itu ambien
     * langit murah yang tetap dihitung real-time. Dipakai giSekre untuk mencampur atlas probe.
     */
    giBobot(out = {}) {
      out.sore = clamp01(sorot.intensity / SOROT_SORE.intensity);
      out.langit = clamp01(windowSpot.intensity / WINDOW_SPOT);
      out.tl = clamp01(tlLevel);
      out.led = clamp01(ledLight.intensity / LED_INTENSITY);
      return out;
    },
    /**
     * HANYA alat bake (tools/bake/sekreGi.mjs): nyalakan SATU kelompok pada intensitas nominal, matikan semua lampu lain
     * (hemisfer, env, matahari, laptop). Langit memakai warna latar siang sebagai pemancar. Sinkron: tak ada frame di antara
     * karena App.update yang akan menimpa nilai ini.
     * @param {'sore'|'langit'|'tl'|'led'} grup
     */
    siapkanBake(grup, { tlMaterial = null } = {}) {
      const g = (nama) => grup === nama;
      hemi.intensity = 0;
      scene.environmentIntensity = 0;
      sun.intensity = 0;
      laptopGlow.intensity = 0;
      for (const l of tl) l.intensity = g('tl') ? TL_INTENSITY : 0;
      if (tlMaterial) {
        tlMaterial.emissive.setHex(TL_WARNA);
        tlMaterial.emissiveIntensity = g('tl') ? 0.15 + 2.6 : 0;
      }
      windowSpot.color.setHex(0xfff6ea);
      doorSpot.color.setHex(0xfff6ea);
      windowSpot.intensity = g('langit') ? WINDOW_SPOT : 0;
      doorSpot.intensity = g('langit') ? DOOR_SPOT : 0;
      sorot.intensity = g('sore') ? SOROT_SORE.intensity : 0;
      sorot.shadow.autoUpdate = true; // peta bayangan sorot harus ikut dirender ulang di dalam bake
      sorot.shadow.needsUpdate = true;
      ledLight.intensity = g('led') ? LED_INTENSITY : 0;
      ledMat.color.setHex(LED_COLOR).multiplyScalar(g('led') ? 0.15 + 2.2 : 0);
      if (scene.background?.isColor) scene.background.setHex(g('langit') ? lightingPreset(12).fogColor : 0x000000);
    },
    /** Lepas sumber daya di luar pohon scene: peta bayangan & env map. */
    dispose() {
      sun.shadow.dispose();
      sorot.shadow.dispose();
      sorot.map?.dispose();
      if (envRT && scene.environment === envRT.texture) scene.environment = null;
      envRT?.dispose();
    },
  };
}
