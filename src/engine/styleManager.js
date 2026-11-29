import * as THREE from 'three';
import {
  ANGLED_SHADOW_EXTENT, ATMOSPHERE, AUTO_QUALITY, GRADING, KARTUN_SHADOW_EXTENT, LOWPOLY_EXCLUDE, LOWPOLY_SAVINGS, NIGHT_DESAT, STYLES,
} from '../config/lowpoly.js';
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
export function styleMaterial(mat, style, stash, exclude = LOWPOLY_EXCLUDE) {
  if (!isStylable(mat)) return false;
  if (mat.userData?.pbr) return false; // material PBR (tanah splat, jalan) menangani gayanya sendiri lewat pbrSwap
  let orig = stash.get(mat);
  if (!orig) {
    orig = { flat: Boolean(mat.flatShading), normalMap: mat.normalMap ?? null, aniso: mat.map?.anisotropy ?? null };
    stash.set(mat, orig);
  }
  const lowpoly = style !== 'asli';
  const wantFlat = style === 'facet' && !isExcludedName(mat.name, exclude) ? true : orig.flat;
  const wantNormal = lowpoly ? null : orig.normalMap;
  let changed = false;
  if (Boolean(mat.flatShading) !== wantFlat) { mat.flatShading = wantFlat; changed = true; }
  if ((mat.normalMap ?? null) !== wantNormal) { mat.normalMap = wantNormal; changed = true; }
  if (mat.map && orig.aniso !== null) mat.map.anisotropy = lowpoly ? 1 : orig.aniso;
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
  const skyMieAsli = lighting?.userData?.skyUniforms?.mieCoefficient?.value ?? 0.006;
  let style = 'asli';
  let quality = createAutoQuality(AUTO_QUALITY);
  let gradeKey = '';
  let scanTimer = 0;
  let needScan = true;

  const scan = () => {
    const swapKey = `${style}:${styleState.terrainQuality}`;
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
        if (applied.get(mat) === style) continue;
        styleMaterial(mat, style, stash);
        applied.set(mat, style);
      }
    });
    needScan = false;
  };

  /** Grading per jam (split-toning) x kekuatan pengguna; hanya menulis uniform saat jam/kekuatan berubah. */
  const applyGrade = (force = false) => {
    const cfg = GRADING[style];
    if (!cfg) { app.setGrading?.(null); return; }
    const k = Number(store.get('graphics.gradingStrength') ?? 1);
    const L = lightByHour(time?.hour ?? 12);
    const ns = nightSaturation(L);
    const key = `${style}|${k}|${Math.round(L.split * 200)}|${Math.round(ns * 100)}`;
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
    app.setBloom?.(lowpoly && fx.bloom);
    app.setTiltShift?.(lowpoly && fx.tiltShift);
    // kartu daun pohon (hanya kartun): dipangkas paling akhir oleh auto-turun kualitas, atau dimatikan pengguna
    setStyleState({ leafCards: style === 'kartun' && leafCardsAtLevel(quality.level, store.get('graphics.kartuDaun') !== false) });
  };

  const applyEnvironment = () => {
    const angled = rig.mode === 'angled';
    const f = deriveStyleFactors(style, angled, LOWPOLY_SAVINGS);
    const saving = f.lod !== 1;
    setStyleState({ style, angled, ...f });
    gradeKey = '';
    applyGrade(true);
    applyEffects();
    time?.setElevationScale?.(style === 'asli' ? 1 : ATMOSPHERE.sunElevationScale);
    time?.setAura?.(style === 'asli' ? 1 : ATMOSPHERE.auraBoost);
    if (sun?.shadow) sun.shadow.radius = style === 'asli' ? asliShadowRadius : ATMOSPHERE.shadowRadius;
    if (sun?.shadow) sun.shadow.normalBias = style === 'asli' ? asliNormalBias : ATMOSPHERE.shadowNormalBias; // sore hari: tanpa ini jalan bergaris (acne)
    const mie = lighting?.userData?.skyUniforms?.mieCoefficient;
    if (mie && style === 'asli') mie.value = skyMieAsli;
    app.setPixelCap?.(f.pixelCap);
    app.setAO?.(style === 'asli' ? Boolean(store.get('graphics.ao')) : false);
    app.setVignette?.(style === 'asli' ? Boolean(store.get('graphics.vignette')) : false);
    crowd?.setDensity?.(store.get('graphics.crowdDensity') * f.density);
    time?.setFogLimit?.(streamLoadRadius * f.tileLoad);
    contact.setEnabled(style !== 'asli');
    lighting?.userData?.setShadowExtent?.(angled ? ANGLED_SHADOW_EXTENT : style === 'asli' ? lighting.userData.shadowExtentDefault : KARTUN_SHADOW_EXTENT);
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
      if ((needScan || style !== 'asli') && scanTimer <= 0) { scanTimer = SCAN_INTERVAL; scan(); }
      if (style === 'asli') return;
      for (const hook of frameHooks) hook(dt, { hour: time?.hour ?? 12, sun }); // uniform bergaya (mis. air kartun) dari lapisan atas
      // Sesudah TimeOfDay & Weather (urutan pendaftaran): atmosfer gaya ditumpuk tiap frame.
      if (scene.fog && scene.fog.far < 0) return; // sudah ditumpuk (TimeOfDay digerbang): jangan menumpuk dua kali
      const L = lightByHour(time?.hour ?? 12);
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
      applyGrade();
      const nextQuality = stepAutoQuality(quality, ctx?.rawDt ?? dt, AUTO_QUALITY);
      if (nextQuality.level !== quality.level) { quality = nextQuality; applyEffects(); } else quality = nextQuality;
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
