/**
 * Pratinjau kota (POV 'kota', tombol K): kamera helikopter isometrik di atas kota. Selama aktif, isi berat diganti
 * bentuk dasar murah: region streaming dilepas (tinggal proxy-nya), stadion persistent disembunyikan dan diganti
 * proxy satu mesh, entitas (sepeda, penonton, pelari) disembunyikan. Kabut dilonggarkan dan near/far kamera
 * mengikuti jarak agar kota tidak tertutup kabut/terpotong. Semua dipulihkan saat keluar.
 * Sistem 'cityPreview' (fase camera) mengikuti `rig.povId`, jadi tombol K, menu panel, dan Digit0/V semuanya bekerja.
 * Ringan (2026-12-31): kamera diam → 30 fps; peta bayangan dipakai ulang selama tak ada yang berubah; sistem & matriks
 * benda tersembunyi (entitas, minimap, stadion asli) dijeda. Semua dipulihkan saat keluar.
 */
import { CITY } from '../core/cameraPresets.js';
import { FPS_CAP } from '../config/quality.js';
import { nightFactor } from '../city/facade.js';
import { applyPlacement } from './mountRegion.js';
import { buildStadionProxy } from '../regions/stadion/proxy.js';
import { createCityLabels } from '../ui/CityLabels.js';
import { captureScreenshot, screenshotFilename } from '../ui/Screenshot.js';
import { createCityControls } from '../ui/CityControls.js';
import { TOUR, tourRoute, createTour, advanceHour } from './cityTour.js';

const FOG_PREVIEW = 9000;      // m: jarak kabut selama pratinjau (setelan "Jarak kabut" hanya sampai 2000)
const FOG_PER_DISTANCE = 30;     // fogDistance ≈ 30 × jarak kamera: kota di layar jernih, hanya cakrawala jauh yang berkabut (arah seni 2026-11-16)
const MAX_PREVIEW_PIXEL_RATIO = 1.5;
const LOW_TIER_PIXEL_RATIO = 1;     // GPU lemah (tier rendah, mis. iGPU): bloom + tilt-shift di resolusi penuh terlalu berat
const LOW_PRESET_PIXEL_RATIO = 1.25; // preset Rendah dipilih pemain: layar 150–200% tidak perlu resolusi penuh
const IDLE_AFTER_S = 1.5;           // kamera diam selama ini → batas FPS turun (yang bergerak hanya mobil & kereta kecil)
const IDLE_FPS = 30;
const SHADOW_KEEP_S = 2;            // peta bayangan dipakai ulang selama kamera/matahari diam; disegarkan tiap sekian detik
const HIDDEN_SKIP_MIN = 16;         // subpohon tersembunyi sebesar ini tidak dihitung matriksnya
const SHADOW_EXTENT_RANGE = Object.freeze([200, 700]); // setengah lebar frustum bayangan (m): ikut jarak kamera agar bangunan di layar bersayangan
const LABEL_ZOOM = 0.4;       // zoom saat terbang ke landmark
const NEAR_RANGE = Object.freeze([0.3, 120]);
/** Gaya maket sore emas (pilihan user 2026-11-13): jam, tilt-shift kuat (pita tajam di tengah), bloom. */
const MAKET = Object.freeze({ hour: 16.75, band: 0.3, falloff: 0.32, radiusScale: 1.3 }); // pita tajam lebar (arah seni 2026-11-16): blur hanya di tepi atas/bawah
/** Grading khusus pratinjau kota (arah seni 2026-11-16, gambar target user): hangat, jenuh, kontras tegas; dipulihkan saat keluar. */
// B1 2026-11-29: bayangan 0x46679a (biru tua, ×1,6 kanal biru) membuat bayangan & parkir terbaca biru-tua jenuh → ungu netral lembut.
const KOTA_GRADE = Object.freeze({ saturation: 1.35, contrast: 1.14, strength: 0.36, highlight: 0xffd49a, shadow: 0x7b7290, satKnee: 0.62, satCeil: 0.93, vignette: 0.2 });
const GRADE_KEYS = Object.freeze(['saturation', 'contrast', 'strength', 'satKnee', 'satCeil', 'vignette', 'highlight', 'shadow']);
/** Bayangan sudut skala kota (CityAoPass); mati di kualitas rendah. */
// Nilai hasil 3 putaran bidikan (2026-11-26): intensity < 3 tak terlihat, 8 terlalu gelap + berbintik; bias 0,0008 menjaga atap datar tetap terang.
const KOTA_AO = Object.freeze({ radius: 12, intensity: 5, power: 1.2, bias: 0.0008, strength: 0.8, samples: 24 });
/** Kolam cahaya PJU (TimeOfDay.lights.js, cakram 18 m) terbaca polkadot krem dari kamera Kota: dipindah ke lapisan tak terlihat
 *  selama pratinjau; halo bohlam kecil (NightHalos) tetap jadi titik cahaya hangat. Dipindai ulang berkala (set lampu baru). */
const POOL_NAME = 'kolamCahayaPJU';
const HIDDEN_LAYER = 31;
const POOL_SCAN_S = 3;
const AUDIO_STEP_S = 0.25;        // jeda pembaruan volume suara (setLevel memakai rampa, tak perlu tiap frame)
const PHOTO_SCALE = 2;          // foto Kota: resolusi ×2 (label & bar disembunyikan lewat body.is-photo)
const INTRO_ZOOM = 9;          // intro terbang: mulai dari ketinggian ini lalu menukik ke stadion
const INTRO_END_ZOOM = 0.9;
const HINT = 'Kota isometrik: WASD/seret geser · Q/Z putar · roda zoom (jauhkan untuk seluruh peta) · K keluar';
/** Sistem yang tak ada hasilnya di layar selama pratinjau: entitas disembunyikan, minimap ditutup CSS. */
export const isPausedInPreview = (id) => id === 'minimap' || id.startsWith('entities.');

/** Batas FPS saat kamera diam: tidak lebih tinggi dari IDLE_FPS maupun pilihan pemain (0 = tanpa batas). */
export function idleFrameCap(userFps, idle) {
  return idle && (userFps === 0 || userFps > IDLE_FPS) ? IDLE_FPS : userFps;
}

/**
 * Lewati perhitungan matriks dunia subpohon besar yang tersembunyi (stadion asli, entitas region): three tetap menghitung
 * ribuan matriks tersembunyi tiap frame. Yang tampil lagi dihitung seperti biasa.
 * @returns {{scan(root: import('three').Object3D): void, restore(): void}} restore: pulihkan dan hitung ulang semuanya
 */
export function createHiddenMatrixSkip(min = HIDDEN_SKIP_MIN) {
  const patched = new Map(); // objek → updateMatrixWorld milik sendiri sebelumnya (undefined = dari prototipe)
  const size = (o, limit) => {
    let n = 1;
    for (const c of o.children) { n += size(c, limit - n); if (n >= limit) break; }
    return n;
  };
  const visit = (o) => {
    if (o.visible) { for (const c of o.children) visit(c); return; }
    if (patched.has(o) || size(o, min) < min) return;
    const run = o.updateMatrixWorld;
    patched.set(o, Object.hasOwn(o, 'updateMatrixWorld') ? run : undefined);
    o.updateMatrixWorld = function skipWhenHidden(force) { if (this.visible) run.call(this, force); };
  };
  return {
    scan: visit,
    restore() {
      for (const [o, own] of patched) {
        if (own) o.updateMatrixWorld = own; else delete o.updateMatrixWorld;
        o.updateMatrixWorld(true);
      }
      patched.clear();
    },
  };
}

/**
 * @param {{app: object, rig: object, regions: object, time: object, store: object, hud: {toast: Function},
 *   city?: {setPreview(on: boolean): void}|null, lighting?: {userData: object}|null,
 *   landmarks?: Array<{id: string, label: string, x: number, z: number}>, stadionId: string, stadionPlacement: object, hide: Array<{visible: boolean}>}} opts
 *   hide: objek yang disembunyikan selama pratinjau (entitas dunia & entitas region)
 */
export function createCityPreview({ app, rig, regions, time, store, hud, city = null, lighting = null, audioBus = null, tier = () => null, landmarks = [], stadionId, stadionPlacement, hide }) {
  const camera = app.camera;
  const base = { near: camera.near, far: camera.far };
  let active = false;
  let projected = false;
  let proxy = null;
  let saved = null;
  let fogSet = FOG_PREVIEW;
  let styleCap = Infinity; // batas pixel ratio gaya grafis sebelum pratinjau
  let shadowSaved = null;
  let maketSaved = null;       // keadaan sebelum gaya maket (jam, tilt-shift, bloom)
  let gradeSaved = null;       // uniform grading sebelum pratinjau (KOTA_GRADE)
  let sound = null;            // { hum, wind } loop suara ambient
  let audioClock = 0;
  const pools = new Set();      // kolam cahaya yang dipindah lapisan selama pratinjau
  let poolClock = 0;
  const hidePool = (o) => {
    if (o.name !== POOL_NAME || pools.has(o)) return;
    o.layers.set(HIDDEN_LAYER);
    pools.add(o);
  };
  const scanPools = () => { app.scene.traverse(hidePool); };
  const restorePools = () => {
    for (const o of pools) o.layers.set(0);
    pools.clear();
  };
  const light = lighting?.userData ?? {};
  const hiddenSkip = createHiddenMatrixSkip();
  let stillFor = 0;             // detik kamera diam
  let idle = false;             // batas FPS diam terpasang
  const lastCam = [NaN, NaN, NaN];
  let shadowAge = Infinity;     // detik sejak peta bayangan terakhir dirender
  let shadowState = [];         // masukan peta bayangan saat terakhir dirender

  const userFps = () => FPS_CAP[store.get('performance.fpsCap')] ?? 60;
  const setIdle = (on) => {
    if (on === idle) return;
    idle = on;
    app.setFrameCap?.(idleFrameCap(userFps(), on));
  };

  const updateIdle = (dist, dt) => {
    const c = camera.position;
    const moved = !(Math.hypot(c.x - lastCam[0], c.y - lastCam[1], c.z - lastCam[2]) <= dist * 1e-4);
    lastCam[0] = c.x; lastCam[1] = c.y; lastCam[2] = c.z;
    stillFor = moved || lapse || rig.director.transitioning ? 0 : stillFor + dt;
    // jangan turunkan FPS selagi petak masih dimuat: pencicilan muat bekerja per frame
    setIdle(stillFor > IDLE_AFTER_S && (idle || !tilesLoading()));
  };

  const tilesLoading = () => {
    const s = city?.stats?.();
    return Boolean(s && (s.loading > 0 || s.inFlight > 0));
  };

  /**
   * Pratinjau nyaris statis: peta bayangan dirender ulang hanya bila fokus, jarak, matahari, luas bayangan, atau isi
   * kota berubah (atau tiap SHADOW_KEEP_S); selain itu frame bayangan dibatalkan (ctx dibaca App.render sesudahnya).
   */
  const reuseShadow = (dist, dt, ctx) => {
    shadowAge += dt;
    const sun = light.sun;
    if (!ctx?.shadowFrame || !sun) return;
    const state = [
      rig.focus.x, rig.focus.z, dist, light.getShadowExtent?.() ?? 0, city?.group?.children.length ?? 0,
      (sun.position.x - sun.target.position.x) * 10, (sun.position.y - sun.target.position.y) * 10, (sun.position.z - sun.target.position.z) * 10,
    ];
    if (shadowAge < SHADOW_KEEP_S && state.every((v, i) => Math.abs(v - shadowState[i]) < 0.5)) {
      ctx.shadowFrame = false;
      return;
    }
    shadowAge = 0;
    shadowState = state;
  };

  const labels = createCityLabels(document.body, {
    landmarks, onSelect: (l) => rig.director.flyTo(l.x, l.z, LABEL_ZOOM),
  });

  let tour = null;     // pewaktu tur landmark (null = mati)
  let lapse = false;   // time-lapse: jam berjalan cepat
  const controls = createCityControls(document.body, {
    onHour: (h) => time.setHour(h),
    onTour: (on) => { tour = on ? createTour(tourRoute(landmarks)) : null; },
    onLapse: (on) => { lapse = on; },
    onPhoto: () => { captureScreenshot(app, { scale: PHOTO_SCALE, filename: screenshotFilename() }); },
  });

  const stadionGroup = () => regions.handleOf(stadionId)?.region?.group ?? null;

  const ensureProxy = () => {
    if (proxy) return proxy;
    try {
      proxy = buildStadionProxy();
      applyPlacement(proxy.group, stadionPlacement);
      app.scene.add(proxy.group);
    } catch (err) {
      console.error('Proxy stadion gagal dibuat (stadion asli disembunyikan saja):', err);
      proxy = null;
    }
    return proxy;
  };

  /** Gaya maket: jam sore emas, tilt-shift kuat, bloom; keadaan lama disimpan untuk dipulihkan. */
  const applyMaket = () => {
    const tilt = app.post?.tiltPass;
    if (!tilt) return;
    const u = tilt.mix.material.uniforms;
    maketSaved = { hour: time.hour, tilt: tilt.enabled, band: u.band.value, falloff: u.falloff.value, radius: tilt.radius, bloom: app.post.bloomPass?.enabled ?? false };
    time.setHour(MAKET.hour);
    u.band.value = MAKET.band;
    u.falloff.value = MAKET.falloff;
    tilt.radius = maketSaved.radius * MAKET.radiusScale;
    app.setTiltShift?.(true);
    app.setBloom?.(true);
  };

  const restoreMaket = () => {
    if (!maketSaved) return;
    const tilt = app.post.tiltPass;
    const u = tilt.mix.material.uniforms;
    u.band.value = maketSaved.band;
    u.falloff.value = maketSaved.falloff;
    tilt.radius = maketSaved.radius;
    app.setTiltShift?.(maketSaved.tilt);
    app.setBloom?.(maketSaved.bloom);
    time.setHour(maketSaved.hour);
    maketSaved = null;
  };

  /** Grading kota: simpan uniform lama (nilai + warna di-clone), pasang KOTA_GRADE. */
  const applyGrade = () => {
    const pass = app.post?.gradingPass;
    if (!pass || !app.setGrading) return;
    const u = pass.uniforms;
    gradeSaved = { enabled: pass.enabled, values: Object.fromEntries(GRADE_KEYS.map((k) => [k, u[k].value?.clone ? u[k].value.clone() : u[k].value])) };
    app.setGrading(KOTA_GRADE);
  };

  const restoreGrade = () => {
    if (!gradeSaved) return;
    const pass = app.post.gradingPass;
    for (const k of GRADE_KEYS) {
      const v = gradeSaved.values[k];
      if (v?.clone) pass.uniforms[k].value.copy(v); else pass.uniforms[k].value = v;
    }
    pass.enabled = gradeSaved.enabled;
    gradeSaved = null;
  };

  const startSound = () => {
    sound = { hum: audioBus.startCityHum?.({ channel: 'ambience', level: 0 }), wind: audioBus.startWind?.({ channel: 'ambience', level: 0 }) };
  };

  const stopSound = () => {
    sound?.hum?.stop();
    sound?.wind?.stop();
    sound = null;
  };

  /** Volume menurut ketinggian: dekat = dengung kota, tinggi = angin; malam lebih sepi. */
  const updateSound = (dist, dt) => {
    audioClock += dt;
    if (!sound || audioClock < AUDIO_STEP_S) return;
    audioClock = 0;
    const high = Math.min(1, Math.max(0, (dist - 200) / 9000));
    const night = nightFactor(time.hour);
    sound.hum?.setLevel((0.62 * (1 - 0.85 * high) + 0.04) * (1 - 0.45 * night), 0.5);
    sound.wind?.setLevel(0.1 + 0.55 * high, 0.5);
  };

  const enter = () => {
    active = true;
    regions.setHold(true);
    const g = stadionGroup();
    if (g) g.visible = false;
    const p = ensureProxy();
    if (p) p.group.visible = true;
    styleCap = app.pixelCap ?? Infinity;
    saved = { hidden: hide.map((o) => o.visible), fogLimit: time.fogLimit, fogDistance: store.get('sky.fogDistance') };
    for (const o of hide) o.visible = false;
    time.setFogLimit(Infinity);
    time.setFogDistance(FOG_PREVIEW);
    fogSet = FOG_PREVIEW;
    city?.setPreview(true); // semua tile peta dimuat (LOD0), tanah dasar diperluas
    // Resolusi penuh: adegan pratinjau ringan, dan skala render < 1 membuat atap/jalan buram & bergerigi dari atas.
    app.setPixelCap?.(Infinity);
    const preset = store.get('graphics.preset');
    const low = preset === 'rendah' || (preset === 'otomatis' && tier() === 'rendah');
    // Batas bawah = setelan Resolusi render pemain (preset Tinggi 1,25×): di monitor DPR 1 kota ikut di-supersample, tidak dipaksa 1×.
    const wanted = Math.max(window.devicePixelRatio || 1, Number(store.get('graphics.pixelRatio')) || 1);
    const cap = tier() === 'rendah' ? LOW_TIER_PIXEL_RATIO : low ? LOW_PRESET_PIXEL_RATIO : MAX_PREVIEW_PIXEL_RATIO;
    app.setPixelRatio?.(Math.min(wanted, cap));
    app.setAdaptiveResolution?.(false);
    if (store.get('camera.kotaMaket')) applyMaket();
    applyGrade();
    if (!low) app.setCityAo?.(KOTA_AO);
    app.setSystemPause?.(isPausedInPreview);
    hiddenSkip.scan(app.scene);
    stillFor = 0;
    lastCam[0] = NaN;
    shadowAge = Infinity;
    if (store.get('camera.kotaSuara') && audioBus) startSound();
    document.body.classList.add('is-city-preview');
    labels.setVisible(true);
    controls.setVisible(true);
    shadowSaved = light.getShadowExtent?.() ?? null;
    scanPools();
    if (light.clouds) light.clouds.visible = false; // kubah awan (±2,2 km) menutupi kota di luar radiusnya dengan kerudung putih
    hud.toast(HINT, true);
    const home = landmarks.find((l) => l.id === stadionId) ?? landmarks[0];
    if (home && store.get('camera.kotaIntro')) {
      rig.director.zoom = INTRO_ZOOM;
      rig.director.flyTo(home.x, home.z, INTRO_END_ZOOM);
    }
  };

  const exit = () => {
    active = false;
    setIdle(false);
    app.setSystemPause?.(null);
    hiddenSkip.restore();
    regions.setHold(false);
    const g = stadionGroup();
    if (g) g.visible = true;
    if (proxy) proxy.group.visible = false;
    if (saved) {
      hide.forEach((o, i) => { o.visible = saved.hidden[i]; });
      time.setFogLimit(saved.fogLimit);
      time.setFogDistance(saved.fogDistance);
      saved = null;
    }
    city?.setPreview(false);
    document.body.classList.remove('is-city-preview');
    restoreMaket();
    restoreGrade();
    app.setCityAo?.(null);
    stopSound();
    labels.setVisible(false);
    controls.setVisible(false);
    controls.reset();
    tour = null;
    lapse = false;
    restorePools();
    if (light.clouds) light.clouds.visible = true;
    if (shadowSaved != null) { light.setShadowExtent?.(shadowSaved); shadowSaved = null; }
    app.setPixelCap?.(styleCap);
    app.setPixelRatio?.(store.get('graphics.pixelRatio'));
    app.setAdaptiveResolution?.(Boolean(store.get('graphics.adaptiveResolution')));
  };

  /** near/far mengikuti jarak ke titik pandang selama pratinjau & transisinya; default dipulihkan setelah itu. */
  const updateProjection = (dt, ctx) => {
    const engaged = active || (projected && rig.director.transitioning);
    if (!engaged) {
      if (projected) {
        camera.near = base.near; camera.far = base.far; camera.updateProjectionMatrix();
        projected = false;
      }
      return;
    }
    const dist = camera.position.distanceTo(rig.focus);
    const near = Math.min(NEAR_RANGE[1], Math.max(NEAR_RANGE[0], dist * 0.04));
    const far = Math.max(base.far, dist * 3.2);
    if (Math.abs(near - camera.near) / camera.near > 0.02 || Math.abs(far - camera.far) / camera.far > 0.02) {
      camera.near = near; camera.far = far; camera.updateProjectionMatrix();
    }
    projected = true;
    if (active) { // kabut ikut jarak: zoom jauh (seluruh peta) tidak boleh tenggelam dalam kabut
      const fog = Math.max(FOG_PREVIEW, dist * FOG_PER_DISTANCE);
      if (Math.abs(fog - fogSet) / fogSet > 0.05) { fogSet = fog; time.setFogDistance(fog); }
      const extent = Math.min(SHADOW_EXTENT_RANGE[1], Math.max(SHADOW_EXTENT_RANGE[0], dist * 0.55));
      if (Math.abs(extent - (light.getShadowExtent?.() ?? extent)) / extent > 0.1) light.setShadowExtent?.(extent);
      labels.update(camera, dist);
      updateSound(dist, dt);
      updateIdle(dist, dt);
      reuseShadow(dist, dt, ctx);
      poolClock += dt;
      if (poolClock > POOL_SCAN_S) { poolClock = 0; scanPools(); hiddenSkip.scan(app.scene); }
      proxy?.setNight(nightFactor(time.hour)); // lampu sorot proxy stadion menyala malam
      if (lapse) time.setHour(advanceHour(time.hour, dt));
      controls.setHour(time.hour);
      const stop = tour?.step(dt);
      if (stop) rig.director.flyTo(stop.x, stop.z, TOUR.zoom);
    }
  };

  app.addSystem({
    id: 'cityPreview',
    phase: 'camera',
    update: (dt, ctx) => {
      const on = rig.povId === CITY.id;
      if (on !== active) (on ? enter : exit)();
      updateProjection(dt, ctx);
    },
  });

  return {
    get active() { return active; },
    dispose() {
      if (active) exit();
      app.removeSystem('cityPreview');
      labels.dispose();
      controls.dispose();
      stopSound();
      if (proxy) {
        proxy.group.removeFromParent();
        proxy.dispose();
        proxy = null;
      }
    },
  };
}
