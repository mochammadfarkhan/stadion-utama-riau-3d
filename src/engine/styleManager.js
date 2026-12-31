import * as THREE from 'three';
import {
  ANGLED_SHADOW_EXTENT, ATMOSPHERE, AUTO_QUALITY, GRADING, KARTUN_SHADOW_EXTENT, LOWPOLY_EXCLUDE, LOWPOLY_SAVINGS, NIGHT_DESAT, STYLES,
} from '../config/lowpoly.js';
import { GRADING_REALISTIS, LIGHT_REALISTIS, REALISTIS } from '../config/realistis.js';
import { createAutoQuality, effectsAtLevel, leafCardsAtLevel, stepAutoQuality } from './autoQuality.js';
import { createContactShadows } from './contactShadows.js';
import { updateOcclusionFade } from './occlusionFade.js';
import { applyStyleSwap, pickSwapMaterial } from './pbrSwap.js';
import { gradingParams } from './gradingParams.js';
import { encodeFogFar, installFogScatter } from './fogScatter.js';
import { lightByHour } from './lightByHour.js';
import { deriveStyleFactors, setStyleState, styleState } from './styleState.js';
import { effectiveTerrainQuality, resolveTerrainQuality } from './terrainQuality.js';

installFogScatter(ATMOSPHERE.scatterPower); // sebelum material pertama dikompilasi (tidak berefek selama fogFar positif)

const SCAN_INTERVAL = 1.5; // detik antar penelusuran material baru (region/distrik/model yang dimuat kemudian)
/** Mode realistis dilepas auto-turun sebanyak ini = tetap mati sampai setelan diubah (dunia tidak berganti rupa berulang). */
const REAL_MAX_DROPS = 2;
const SHADOW_SIZES = Object.freeze({ mati: 0, rendah: 1024, sedang: 2048, tinggi: 4096 });

/**
 * Pengali saturasi grading per jam (murni): siang 1; malam (ambient gaya ditinggikan, hemiMul ≥ NIGHT_DESAT.from) diredam
 * sampai 1 − NIGHT_DESAT.amount, supaya rumput malam tidak hijau-hitam jenuh seperti plastik.
 * @param {{hemiMul?: number}} L hasil lightByHour
 */
export function nightSaturation(L) {
  const h = L?.hemiMul;
  if (!Number.isFinite(h)) return 1;
  const t = Math.min(1, Math.max(0, (h - NIGHT_DESAT.from) / (NIGHT_DESAT.to - NIGHT_DESAT.from)));
  return 1 - NIGHT_DESAT.amount * t;
}

/** Nama material masuk daftar kecuali (kaca, air, langit, ...)? */
export function isExcludedName(name, list = LOWPOLY_EXCLUDE) {
  const n = String(name ?? '').toLowerCase();
  return list.some((k) => n.includes(k));
}

/** Material yang boleh diubah (PBR/Lambert/Phong; ShaderMaterial buatan sendiri dilewati). */
export function isStylable(mat) {
  return Boolean(mat && (mat.isMeshStandardMaterial || mat.isMeshLambertMaterial || mat.isMeshPhongMaterial));
}

/**
 * Terapkan gaya ke satu material (idempoten; `stash` WeakMap menyimpan nilai asli agar bisa kembali ke 'asli').
 * facet: flatShading (kecuali nama di daftar kecuali). kartun/facet: anisotropi 1 dan tanpa normal map kecil.
 * @returns {boolean} true bila ada perubahan yang butuh recompile
 */
export function styleMaterial(mat, style, stash, exclude = LOWPOLY_EXCLUDE, realistis = false) {
  if (!isStylable(mat)) return false;
  if (mat.userData?.pbr) return false; // material PBR (tanah splat, jalan) menangani gayanya sendiri lewat pbrSwap
  let orig = stash.get(mat);
  if (!orig) {
    orig = { flat: Boolean(mat.flatShading), normalMap: mat.normalMap ?? null, aniso: mat.map?.anisotropy ?? null };
    stash.set(mat, orig);
  }
  const lowpoly = style !== 'asli' && !realistis; // mode realistis: normal map kecil & anisotropi tetap dipakai
  const wantFlat = style === 'facet' && !isExcludedName(mat.name, exclude) ? true : orig.flat;
  const wantNormal = lowpoly ? null : orig.normalMap;
  let changed = false;
  if (Boolean(mat.flatShading) !== wantFlat) { mat.flatShading = wantFlat; changed = true; }
  if ((mat.normalMap ?? null) !== wantNormal) { mat.normalMap = wantNormal; changed = true; }
  if (mat.map && orig.aniso !== null) mat.map.anisotropy = lowpoly ? 1 : realistis ? Math.max(8, orig.aniso) : orig.aniso;
  if (changed) mat.needsUpdate = true;
  return changed;
}

/**
 * Manajer gaya grafis terpusat. Mengikuti 'graphics.gayaGrafis' + mode kamera: material (scan berkala menangkap
 * region/distrik/model yang dimuat kemudian), grading, atmosfer, bayangan, LOD (styleState), contact shadow.
 */
export function createStyleManager({ store, app, scene, lighting, rig, time = null, crowd = null, bike, terrain, streamLoadRadius = 1000, frameHooks = [] }) {
  const stash = new WeakMap();
  const applied = new WeakMap(); // material -> gaya yang sudah diterapkan
  const appliedSwap = new WeakMap(); // objek ber-pbrSwap -> "gaya:kualitas" yang terpasang
  const appliedHook = new WeakMap(); // material ber-styleHook (PBR dunia: dinding/atap/kit) -> "gaya:kualitas"
  let rawQuality = 'tinggi';
  let qualityTimer = 0;
  const contact = createContactShadows({ heightAt: terrain.heightAt });
  scene.add(contact.mesh);
  const sun = lighting?.userData?.sun ?? null;
  const tint = new THREE.Color();
  const asliShadowRadius = sun?.shadow?.radius ?? 1.5;
  const asliNormalBias = sun?.shadow?.normalBias ?? 0.05;
  const asliBias = sun?.shadow?.bias ?? -0.0004;
  const skyMieAsli = lighting?.userData?.skyUniforms?.mieCoefficient?.value ?? 0.006;
  let style = 'asli';
  let quality = createAutoQuality(AUTO_QUALITY);
  let gradeKey = '';
  let realDrops = 0; // berapa kali auto-turun melepas mode realistis (lihat REAL_MAX_DROPS)
  let scanTimer = 0;
  let needScan = true;
  let lookChanged = false; // mode realistis baru dinyalakan/dimatikan: siapkan shader sebelum render berikutnya

  const scan = () => {
    const swapKey = `${style}:${styleState.terrainQuality}`;
    const matKey = styleState.realistis ? `${style}+realistis` : style;
    scene.traverse((o) => {
      if (o.userData?.pbrSwap && appliedSwap.get(o) !== swapKey) { // material per gaya/kualitas tanah (kartun/facet = PBR)
        // Tunda penukaran sampai shader material tujuan siap (kompilasi dimulai di latar); objek tetap memakai
        // material lama sementara itu → tidak ada frame yang membeku menunggu kompilasi (rencana performa Fase 2).
        const next = pickSwapMaterial(o.userData.pbrSwap, style, styleState.terrainQuality);
        if (next !== o.material && app?.materialReadyFor && !app.materialReadyFor(o, next)) {
          needScan = true;
        } else {
          applyStyleSwap(o, style, styleState.terrainQuality);
          appliedSwap.set(o, swapKey);
        }
      }
      const m = o.material;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m]) {
        if (mat.userData?.styleHook && appliedHook.get(mat) !== swapKey) { // PBR dunia: nyalakan/matikan uniform + muat tekstur malas
          mat.userData.styleHook(style, styleState.terrainQuality);
          appliedHook.set(mat, swapKey);
        }
        if (applied.get(mat) === matKey) continue;
        styleMaterial(mat, style, stash, LOWPOLY_EXCLUDE, styleState.realistis);
        applied.set(mat, matKey);
      }
    });
    needScan = false;
  };

  /** Grading per jam (split-toning) x kekuatan pengguna; hanya menulis uniform saat jam/kekuatan berubah. */
  const applyGrade = (force = false) => {
    const cfg = styleState.realistis ? GRADING_REALISTIS : GRADING[style];
    if (!cfg) { app.setGrading?.(null); return; }
    const k = Number(store.get('graphics.gradingStrength') ?? 1);
    const L = lightByHour(time?.hour ?? 12, styleState.realistis ? LIGHT_REALISTIS : undefined);
    const ns = nightSaturation(L);
    const key = `${style}|${styleState.realistis}|${k}|${Math.round(L.split * 200)}|${Math.round(ns * 100)}`;
    if (!force && key === gradeKey) return;
    gradeKey = key;
    const g = gradingParams(cfg, L.split, k);
    g.saturation *= ns;
    app.setGrading?.(g);
  };

  /** Bloom/tilt-shift = (diminta pengguna) DAN (gaya bukan asli) DAN (level auto-turun mengizinkan). */
  const applyEffects = () => {
    const lowpoly = style !== 'asli';
    const fx = effectsAtLevel(quality.level, { bloom: store.get('graphics.bloom'), tiltShift: store.get('graphics.tiltShift') });
    // Mode realistis (preset Tinggi, gaya kartun): konsumen membaca styleState / onStyleState. Auto-turun hanya melepas efek beratnya.
    const realistis = style === 'kartun' && store.get('graphics.realistis') === true;
    const realistisBerat = realistis && leafCardsAtLevel(quality.level) && realDrops < REAL_MAX_DROPS;
    const switched = realistis !== styleState.realistis;
    setStyleState({ realistis, realistisBerat });
    if (switched) {
      needScan = true;
      lookChanged = true;
      applySun();
      applyGrade(true);
    }
    app.setRealistis?.(realistisBerat);
    app.setOutline?.(store.get('graphics.outline') && !realistis); // garis tepi = ciri kartun
    app.setBloom?.(lowpoly && fx.bloom);
    app.setTiltShift?.(lowpoly && fx.tiltShift);
    // kartu daun pohon (hanya kartun): dipangkas paling akhir oleh auto-turun kualitas, atau dimatikan pengguna
    setStyleState({ leafCards: style === 'kartun' && leafCardsAtLevel(quality.level, store.get('graphics.kartuDaun') !== false) });
  };

  /** Matahari & bayangan yang bergantung gaya/mode realistis. */
  const applySun = () => {
    const real = styleState.realistis;
    const asli = style === 'asli';
    time?.setElevationScale?.(asli ? 1 : real ? REALISTIS.sunElevationScale : ATMOSPHERE.sunElevationScale);
    if (sun?.shadow) {
      sun.shadow.radius = asli ? asliShadowRadius : real ? REALISTIS.shadowRadius : ATMOSPHERE.shadowRadius;
      // sore hari: tanpa normalBias jalan bergaris (acne)
      sun.shadow.normalBias = asli ? asliNormalBias : real ? REALISTIS.shadowNormalBias : ATMOSPHERE.shadowNormalBias;
      sun.shadow.bias = real ? REALISTIS.shadowBias : asliBias;
    }
    const whole = asli ? lighting?.userData?.shadowExtentDefault : real ? REALISTIS.shadowExtent : KARTUN_SHADOW_EXTENT;
    lighting?.userData?.setShadowExtent?.(rig.mode === 'angled' ? ANGLED_SHADOW_EXTENT : whole);
  };

  /** Atmosfer realistis: nilai absolut di atas TimeOfDay/Weather; hujan = mendung (matahari & bayangan hilang, kabut abu-abu). */
  const applyRealistic = (hour) => {
    const L = lightByHour(hour, LIGHT_REALISTIS);
    const data = lighting?.userData;
    const rain = data?.rainIntensity ?? 0;
    const wet = Math.min(1, rain / REALISTIS.stormFull);
    const f = scene.fog;
    if (f) {
      f.near = Math.min(f.near, REALISTIS.fogNear);
      f.color.setHex(L.fogColor);
      const lum = 0.2126 * f.color.r + 0.7152 * f.color.g + 0.0722 * f.color.b;
      f.color.lerp(tint.setRGB(...REALISTIS.rainFog).multiplyScalar(lum), wet);
      if (scene.background?.isColor) scene.background.copy(f.color);
      f.far = encodeFogFar(f.far, L.haze * (1 - wet));
    }
    const hemi = data?.hemi;
    if (hemi) {
      hemi.intensity *= L.hemiMul * (1 + (REALISTIS.rainHemiMul - 1) * wet);
      hemi.color.setHex(L.hemiSky).lerp(tint.setHex(REALISTIS.rainHemiSky), wet);
      hemi.groundColor.setHex(L.hemiGround).lerp(tint.setHex(REALISTIS.rainHemiGround), wet);
    }
    if (sun) {
      sun.intensity *= L.sunMul * (1 - REALISTIS.rainSunCut * wet);
      sun.color.setHex(L.sunColor);
      sun.shadow.intensity *= 1 - REALISTIS.rainShadowCut * wet;
    }
    if (data?.defaults) scene.environmentIntensity = data.defaults.envIntensity * L.envMul;
    app.renderer.toneMappingExposure *= L.expMul;
    if (data) Object.assign(data, { look: L, lookHour: hour }); // dibaca langit realistis (world/Lighting)
  };

  /** Atmosfer gaya kartun/facet: tabel LIGHT_BY_HOUR ditumpuk di atas preset dasar. */
  const applyCartoon = (hour) => {
    const L = lightByHour(hour);
    if (scene.fog) {
      const f = scene.fog;
      f.near *= ATMOSPHERE.fogScale;
      f.color.lerp(tint.setHex(L.fogColor), ATMOSPHERE.fogColorMix);
      if (scene.background?.isColor) scene.background.copy(f.color);
      f.far = encodeFogFar(f.far * ATMOSPHERE.fogScale, L.haze); // negatif = hamburan kabut ke matahari (fogScatter)
    }
    const hemi = lighting?.userData?.hemi;
    if (hemi) {
      hemi.intensity *= L.hemiMul;
      if (L.hemiMul < 1) scene.environmentIntensity *= L.hemiMul; // env map ikut turun: sisi teduh benar-benar teduh
      hemi.color.lerp(tint.setHex(L.hemiSky), 0.85);
      hemi.groundColor.lerp(tint.setHex(L.hemiGround), 0.85);
    }
    if (sun) {
      sun.intensity *= L.sunMul;
      sun.color.lerp(tint.setHex(L.sunColor), 0.85);
    }
    app.renderer.toneMappingExposure *= L.expMul;
    time?.setAura?.(ATMOSPHERE.auraBoost, L.sunColor, L.haze);
    const mie = lighting?.userData?.skyUniforms?.mieCoefficient;
    if (mie) mie.value = skyMieAsli + (ATMOSPHERE.skyMie - skyMieAsli) * L.haze;
  };

  const applyEnvironment = () => {
    const angled = rig.mode === 'angled';
    const f = deriveStyleFactors(style, angled, LOWPOLY_SAVINGS);
    const saving = f.lod !== 1;
    setStyleState({ style, angled, ...f });
    gradeKey = '';
    applyGrade(true);
    applyEffects();
    time?.setAura?.(style === 'asli' ? 1 : ATMOSPHERE.auraBoost);
    applySun();
    const mie = lighting?.userData?.skyUniforms?.mieCoefficient;
    if (mie && style === 'asli') mie.value = skyMieAsli;
    app.setPixelCap?.(f.pixelCap);
    app.setAO?.(style === 'asli' ? Boolean(store.get('graphics.ao')) : false);
    app.setVignette?.(style === 'asli' ? Boolean(store.get('graphics.vignette')) : false);
    crowd?.setDensity?.(store.get('graphics.crowdDensity') * f.density);
    time?.setFogLimit?.(streamLoadRadius * f.tileLoad);
    contact.setEnabled(style !== 'asli');
    if (sun?.shadow) { // ukuran peta bayangan: 1024 saat hemat, selain itu pengaturan kualitas
      const size = saving ? LOWPOLY_SAVINGS.shadowMapSize : SHADOW_SIZES[store.get('graphics.shadowQuality')];
      if (size > 0 && sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        sun.shadow.map?.dispose?.();
        sun.shadow.map = null;
        sun.shadow.needsUpdate = true;
      }
    }
  };

  /** Kualitas tanah PBR: pengaturan manual atau otomatis dari resolusi render efektif (histeresis); facet = tanpa normal. */
  const updateTerrainQuality = () => {
    rawQuality = resolveTerrainQuality(store.get('graphics.tanahPbr'), rawQuality, app.pixelRatio ?? 1);
    if (setStyleState({ terrainQuality: effectiveTerrainQuality(style, rawQuality) })) needScan = true;
  };

  const setStyle = (next) => {
    const s = STYLES.includes(next) ? next : 'asli';
    if (s === style && !needScan) return;
    style = s;
    needScan = true;
    scanTimer = 0;
    applyEnvironment();
    updateTerrainQuality();
  };

  const onFx = () => {
    if (!store.get('graphics.bloom') && !store.get('graphics.tiltShift') && style !== 'kartun') quality = createAutoQuality(AUTO_QUALITY);
    applyEffects();
  };
  const unsubs = [
    store.bind('graphics.gayaGrafis', setStyle),
    store.bind('graphics.tanahPbr', updateTerrainQuality),
    store.bind('graphics.bloom', onFx),
    store.bind('graphics.tiltShift', onFx),
    store.bind('graphics.kartuDaun', onFx),
    store.bind('graphics.realistis', () => { realDrops = 0; applyEnvironment(); }),
    store.bind('graphics.gradingStrength', () => applyGrade()),
  ];
  let lastAngled = rig.mode === 'angled';
  applyEnvironment();

  const system = {
    id: 'style',
    phase: 'world',
    update(dt, ctx) {
      const angled = rig.mode === 'angled';
      if (angled !== lastAngled) { lastAngled = angled; applyEnvironment(); }
      qualityTimer -= dt;
      if (qualityTimer <= 0) { qualityTimer = 1; if (style !== 'asli') updateTerrainQuality(); }
      scanTimer -= dt;
      if (lookChanged) {
        lookChanged = false;
        scanTimer = SCAN_INTERVAL;
        scan();
        app.recompile?.();
      }
      if ((needScan || style !== 'asli') && scanTimer <= 0) { scanTimer = SCAN_INTERVAL; scan(); }
      if (style === 'asli') return;
      for (const hook of frameHooks) hook(dt, { hour: time?.hour ?? 12, sun }); // uniform bergaya (mis. air kartun) dari lapisan atas
      // Sesudah TimeOfDay & Weather (urutan pendaftaran): atmosfer gaya ditumpuk tiap frame.
      if (scene.fog && scene.fog.far < 0) return; // sudah ditumpuk (TimeOfDay digerbang): jangan menumpuk dua kali
      if (styleState.realistis) applyRealistic(time?.hour ?? 12);
      else applyCartoon(time?.hour ?? 12);
      applyGrade();
      const nextQuality = stepAutoQuality(quality, ctx?.rawDt ?? dt, AUTO_QUALITY);
      if (nextQuality.level !== quality.level) {
        if (styleState.realistisBerat && !leafCardsAtLevel(nextQuality.level)) realDrops += 1;
        quality = nextQuality;
        applyEffects();
      } else quality = nextQuality;
      contact.update(ctx.focus, bike?.state);
      const st = bike?.state;
      const fadeOn = style !== 'asli' && !rig?.firstPersonView && st;
      updateOcclusionFade(app.camera.position, fadeOn ? { x: st.x, y: terrain.heightAt(st.x, st.z), z: st.z } : null, fadeOn);
    },
    dispose() {},
  };

  return {
    system,
    get style() { return style; },
    contact,
    rescan() { needScan = true; scanTimer = 0; },
    dispose() {
      for (const u of unsubs) u();
      style = 'asli';
      applyEnvironment();
      scan();
      contact.dispose();
    },
  };
}
