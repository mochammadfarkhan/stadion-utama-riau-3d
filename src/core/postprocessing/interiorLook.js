import { tintVector } from './gradingShader.js';

/**
 * Tampilan pasca-proses khusus interior (R29 Jalur B) memakai pass yang SUDAH ADA (grading, bloom, CityAoPass,
 * outline) + BerkasSinarPass (berkas sinar volumetrik, R29 B12; mati di luar interior). Saat masuk: keadaan eksterior dipotret sekali; tiap frame interior menulis uniform
 * saja (tanpa kompilasi shader); saat keluar: potret dipulihkan persis (styleManager tidak perlu tahu).
 *
 * look = { grading:{saturation,contrast,strength,highlight,shadow,satKnee?,satCeil?,vignette?},
 *          bloom:{intensity,threshold}|null, ao:{radius,intensity,power,bias,strength,tint,...}|null,
 *          outline:{color,intensity,fadeStart,fadeEnd}|null,
 *          berkas?:{kepadatan,gain,g,waktu,kotak:{min,max},matahari,sorot}|null }   // BerkasSinarPass (pass baru, mati di luar)
 */

const GRADE_KEYS = ['saturation', 'contrast', 'strength', 'satKnee', 'satCeil', 'vignette', 'bloomIntensity'];
const OUTLINE_KEYS = ['uIntensity', 'uFadeStart', 'uFadeEnd'];

/** Potret keadaan pass yang disentuh tampilan interior. */
export function snapshotPost(post) {
  const g = post.gradingPass;
  const u = g.uniforms;
  const ao = post.cityAoPass.uniforms;
  const ol = post.outlinePass.uniforms;
  return {
    grading: { enabled: g.enabled, ...Object.fromEntries(GRADE_KEYS.map((k) => [k, u[k].value])), highlight: u.highlight.value.clone(), shadow: u.shadow.value.clone() },
    bloom: { enabled: post.bloomPass.enabled, threshold: post.bloomPass.extract.material.uniforms.threshold.value },
    ao: {
      enabled: post.cityAoPass.enabled, radius: ao.uRadius.value, intensity: ao.uIntensity.value, power: ao.uPower.value, bias: ao.uBias.value,
      strength: ao.uStrength.value, tint: ao.uTint.value.clone(), fadeStart: ao.uFadeStart.value, fadeEnd: ao.uFadeEnd.value,
      minPx: ao.uMinPx.value, maxPx: ao.uMaxPx.value, blurDepth: ao.uBlurDepth.value,
    },
    outline: { enabled: post.outlinePass.enabled, color: ol.uColor.value.clone(), ...Object.fromEntries(OUTLINE_KEYS.map((k) => [k, ol[k].value])) },
    berkas: { enabled: post.berkasPass.enabled },
  };
}

/** Pulihkan potret snapshotPost. */
export function restorePost(post, s) {
  const g = post.gradingPass;
  g.enabled = s.grading.enabled;
  for (const k of GRADE_KEYS) g.uniforms[k].value = s.grading[k];
  g.uniforms.highlight.value.copy(s.grading.highlight);
  g.uniforms.shadow.value.copy(s.grading.shadow);
  post.bloomPass.enabled = s.bloom.enabled;
  post.bloomPass.extract.material.uniforms.threshold.value = s.bloom.threshold;
  const ao = post.cityAoPass;
  ao.enabled = s.ao.enabled;
  ao.setLook({ ...s.ao, tint: undefined });
  ao.uniforms.uTint.value.copy(s.ao.tint);
  ao.uniforms.uFadeStart.value = s.ao.fadeStart;
  ao.uniforms.uFadeEnd.value = s.ao.fadeEnd;
  ao.uniforms.uMinPx.value = s.ao.minPx;
  ao.uniforms.uMaxPx.value = s.ao.maxPx;
  const ol = post.outlinePass;
  ol.enabled = s.outline.enabled;
  ol.uniforms.uColor.value.copy(s.outline.color);
  for (const k of OUTLINE_KEYS) ol.uniforms[k].value = s.outline[k];
  post.berkasPass.pakai(null); // lepas referensi lampu interior
  post.berkasPass.enabled = s.berkas.enabled;
}

/** Terapkan tampilan interior (hanya tulis uniform + enabled). */
export function applyInteriorLook(post, look) {
  const g = post.gradingPass;
  const u = g.uniforms;
  const gr = look.grading;
  g.enabled = Boolean(gr);
  if (gr) {
    u.saturation.value = gr.saturation;
    u.contrast.value = gr.contrast;
    u.strength.value = gr.strength;
    u.satKnee.value = gr.satKnee ?? 1;
    u.satCeil.value = gr.satCeil ?? 1;
    u.vignette.value = gr.vignette ?? 0;
    tintVector(gr.highlight, u.highlight.value);
    tintVector(gr.shadow, u.shadow.value);
  }
  const b = look.bloom;
  post.bloomPass.enabled = Boolean(b && gr);
  u.bloomIntensity.value = b && gr ? b.intensity : 0;
  if (b) post.bloomPass.extract.material.uniforms.threshold.value = b.threshold;
  const ao = post.cityAoPass;
  ao.enabled = Boolean(look.ao);
  if (look.ao) {
    ao.setLook(look.ao);
    ao.uniforms.uFadeStart.value = look.ao.fadeStart ?? 8;
    ao.uniforms.uFadeEnd.value = look.ao.fadeEnd ?? 14;
    ao.uniforms.uMinPx.value = look.ao.minPx ?? 2;
    ao.uniforms.uMaxPx.value = look.ao.maxPx ?? 64;
  }
  const ol = post.outlinePass;
  if (look.outline) { // parameter saja: nyala/mati tetap ikut setelan Garis tepi (Rendah mati)
    ol.uniforms.uColor.value.set(look.outline.color);
    ol.uniforms.uIntensity.value = look.outline.intensity;
    ol.uniforms.uFadeStart.value = look.outline.fadeStart;
    ol.uniforms.uFadeEnd.value = look.outline.fadeEnd;
  }
  post.berkasPass.enabled = post.berkasPass.pakai(look.berkas); // berkas sinar ray-marching; null/tanpa lampu menyala = lewati
}
