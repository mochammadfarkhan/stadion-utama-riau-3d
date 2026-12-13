/**
 * Pantulan lantai sekre (R29 Jalur B10): keramik krem memantulkan isi ruangan — tabung TL, jendela terang, kaki meja,
 * NPC — lewat cermin datar (padanan three/addons/objects/Reflector.js, dipadatkan untuk bidang mendatar y = planeY).
 * - Satu render tambahan scene interior dari kamera bayangan cermin (di bawah lantai) ke target HalfFloat setengah
 *   resolusi bermipmap; dipicu scene.onBeforeRender, jadi memakai kamera yang SAMA dengan render utama (tanpa urutan
 *   sistem). Bahan lantai disembunyikan selama render itu; proyeksi miring memotong semua yang di bawah lantai.
 * - Bahan lantai ditambal lewat onBeforeCompile (pasang): `radiance` pantulan env PBR diganti isi target pantulan
 *   (sudah HDR + berlampu), diburamkan menurut roughness lewat bias mip. BRDF three (fresnel, DFG) tetap yang
 *   menimbang → dekat kaki hampir tak tampak, makin jauh/landai makin jelas (fisik). Hanya normal mendatar di y≈planeY
 *   (plint & dinding tidak) dan roughness < ~0,8 (semen kering tidak, semen basah ya).
 * - Genangan air di lantai (genangan.js) ikut lewat pasang(mat, genangan): ubin gelap, roughness ≈ 0, pantulan diperkuat.
 * - Hanya saat efek interior aktif (preset Sedang/Tinggi): `on` dari update(); mati = tanpa render tambahan.
 * Murni di sisi matematika: updateMirrorCamera (diuji di tests/sekrePantulan.test.js).
 */
import * as THREE from 'three';

export const PANTULAN = Object.freeze({
  skala: 0.5,      // sisi target = skala × buffer gambar (pantulan toh diburamkan)
  lebarMin: 256,
  lebarMaks: 1280,
  clipBias: 0.003, // m: sedikit di bawah lantai agar kaki perabot yang menyentuh lantai tidak terpotong
  gain: 3.5,       // penguat artistik di atas fresnel fisik [INFERENSI: disetel dari bidikan; 1 = fisik, nyaris tak terlihat]
  blur: 3.5,       // level mip per roughness
});

const UP = new THREE.Vector3(0, 1, 0);
const _plane = new THREE.Plane();
const _clip = new THREE.Vector4();
const _q = new THREE.Vector4();
const _pt = new THREE.Vector3();

/**
 * Atur kamera cermin `mirror` dari `camera` untuk bidang datar y = planeY (normal +Y) dan isi `texMatrix`
 * (posisi dunia → UV target pantulan). Proyeksi `mirror` memakai bidang dekat miring (Lengyel) sehingga semua yang
 * di bawah bidang terpotong. false bila kamera tidak di atas bidang (tidak ada yang dipantulkan).
 * @param {THREE.PerspectiveCamera} camera matriks dunianya harus sudah segar
 */
export function updateMirrorCamera(camera, mirror, texMatrix, planeY = 0, clipBias = PANTULAN.clipBias) {
  if (!camera.isPerspectiveCamera) return false;
  const e = camera.matrixWorld.elements;
  if (!(e[13] > planeY + 0.02)) return false;
  const k = 2 * planeY;
  mirror.position.set(e[12], k - e[13], e[14]);
  mirror.up.set(e[4], -e[5], e[6]); // sumbu Y kamera, dicerminkan
  mirror.lookAt(e[12] - e[8], k - (e[13] - e[9]), e[14] - e[10]); // titik sasaran (maju = −Z kamera), dicerminkan
  mirror.far = camera.far;
  mirror.updateMatrixWorld(true);
  mirror.projectionMatrix.copy(camera.projectionMatrix);
  mirror.projectionMatrixInverse.copy(camera.projectionMatrixInverse);

  texMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
    .multiply(mirror.projectionMatrix)
    .multiply(mirror.matrixWorldInverse);

  // bidang dekat miring: http://www.terathon.com/lengyel/Lengyel-Oblique.pdf (sama dengan Reflector.js)
  _plane.setFromNormalAndCoplanarPoint(UP, _pt.set(0, planeY, 0)).applyMatrix4(mirror.matrixWorldInverse);
  _clip.set(_plane.normal.x, _plane.normal.y, _plane.normal.z, _plane.constant);
  const p = mirror.projectionMatrix.elements;
  _q.set((Math.sign(_clip.x) + p[8]) / p[0], (Math.sign(_clip.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
  _clip.multiplyScalar(2 / _clip.dot(_q));
  p[2] = _clip.x;
  p[6] = _clip.y;
  p[10] = _clip.z + 1 - clipBias;
  p[14] = _clip.w;
  return true;
}

const fmt = (v) => (Number.isInteger(v) ? `${v}.0` : String(v));

/** Sebelum lights_physical_fragment: kerataan lantai (gnDatar) + keadaan genangan (nol bila tanpa genangan). */
const DATAR = /* glsl */`
float gnInti = 0.0;
vec2 gnRiak = vec2(0.0);
float gnDatar = smoothstep(0.94, 0.99, dot(normalize(normal), normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)))
  * (1.0 - smoothstep(0.03, 0.06, abs(vPantulW.y - PANTUL_Y)));
`;

const FRAG = /* glsl */`
#if defined( RE_IndirectSpecular )
  {
    float cermin = gnDatar * (1.0 - smoothstep(0.45, 0.8, material.roughness)) * uPantulOn;
    vec4 pc = uPantulM * vec4(vPantulW + vec3(gnRiak.x, 0.0, gnRiak.y), 1.0);
    vec3 pantul = texture2D(tPantul, pc.xy / pc.w, material.roughness * PANTUL_BLUR).rgb;
    radiance = mix(radiance, pantul * uPantulGain * (1.0 + 0.5 * gnInti), cermin);
  }
#endif
`;

/** Setelah lights_fragment_end: bintik sorot lampu titik pada air terlalu tajam (pantulan tabung sudah dari target). */
const REDAM = /* glsl */`
reflectedLight.directSpecular *= 1.0 - 0.9 * gnInti;
`;

const NOOP = Object.freeze({ pasang: (mat) => mat, update() {}, tanpa: (fn) => fn(), dispose() {}, get aktif() { return false; } });

/**
 * @param {{renderer: THREE.WebGLRenderer|null, scene: THREE.Scene, planeY?: number}} o renderer null → pengendali kosong
 */
export function createPantulanLantai({ renderer, scene, planeY = 0 }) {
  if (!renderer) return NOOP;
  const rt = new THREE.WebGLRenderTarget(512, 288, {
    type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
  });
  rt.texture.name = 'sekre:pantulan-lantai';
  rt.texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const mirror = new THREE.PerspectiveCamera();
  const texMatrix = new THREE.Matrix4();
  const U = {
    tPantul: { value: rt.texture },
    uPantulM: { value: texMatrix },
    uPantulOn: { value: 0 },
    uPantulGain: { value: PANTULAN.gain },
  };
  const lantai = []; // bahan yang disembunyikan selama render pantulan
  const size = new THREE.Vector2();
  const lastMatrix = new THREE.Matrix4();
  let on = false;
  let busy = false; // sedang di dalam render pantulan, atau dijeda (tanpa)
  let tag = 0;
  let lastTag = -1;

  function fit() {
    renderer.getDrawingBufferSize(size);
    const w = THREE.MathUtils.clamp(Math.round((size.x * PANTULAN.skala) / 32) * 32, PANTULAN.lebarMin, PANTULAN.lebarMaks);
    const h = Math.max(64, Math.round((w * size.y) / Math.max(1, size.x) / 8) * 8);
    if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
  }

  scene.onBeforeRender = (r, scn, camera) => {
    if (!on || busy || scn.overrideMaterial) return; // sudah di dalam render pantulan / pass normal GTAO, dsb.
    if (tag === lastTag && camera.matrixWorld.equals(lastMatrix)) return; // pass lain pada frame & kamera yang sama
    fit();
    if (!updateMirrorCamera(camera, mirror, texMatrix, planeY)) {
      U.uPantulOn.value = 0;
      return;
    }
    mirror.layers.mask = camera.layers.mask;
    const prevTarget = r.getRenderTarget();
    const prevAuto = r.autoClear;
    busy = true;
    for (const m of lantai) m.visible = false;
    try {
      r.setRenderTarget(rt);
      r.autoClear = true;
      r.render(scn, mirror);
    } finally {
      for (const m of lantai) m.visible = true;
      r.autoClear = prevAuto;
      r.setRenderTarget(prevTarget);
      busy = false;
    }
    lastTag = tag;
    lastMatrix.copy(camera.matrixWorld);
    U.uPantulOn.value = 1;
  };

  return {
    /**
     * Tambal bahan lantai (MeshStandardMaterial) agar memantulkan target pantulan. Panggil sebelum render pertama.
     * @param {{uniforms:object, glslPars:string, glslBasah:string}|null} [genangan] dari genangan.js: bintik air di lantai
     */
    pasang(mat, genangan = null) {
      lantai.push(mat);
      const prev = mat.onBeforeCompile;
      mat.onBeforeCompile = (shader, r) => {
        prev?.call(mat, shader, r);
        Object.assign(shader.uniforms, U, genangan?.uniforms);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vPantulW;')
          .replace('#include <project_vertex>', '#include <project_vertex>\nvPantulW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>
uniform sampler2D tPantul;
uniform mat4 uPantulM;
uniform float uPantulOn;
uniform float uPantulGain;
varying vec3 vPantulW;
#define PANTUL_Y ${fmt(planeY)}
#define PANTUL_BLUR ${fmt(PANTULAN.blur)}
${genangan?.glslPars ?? ''}`)
          .replace('#include <lights_physical_fragment>', `${DATAR}${genangan?.glslBasah ?? ''}\n#include <lights_physical_fragment>`)
          .replace('#include <lights_fragment_end>', `${FRAG}\n#include <lights_fragment_end>\n${REDAM}`);
      };
      const key = mat.customProgramCacheKey.bind(mat);
      mat.customProgramCacheKey = () => `${key()}|pantul-${planeY}-${PANTULAN.blur}${genangan ? '-genangan' : ''}`;
      mat.needsUpdate = true;
      return mat;
    },
    /** Sekali per frame (fase world): `aktif` = efek interior menyala (preset Sedang/Tinggi). */
    update(aktif) {
      tag += 1;
      on = Boolean(aktif);
      if (!on) U.uPantulOn.value = 0;
    },
    /** Jalankan fn (mis. tangkapan probe kubus) tanpa render pantulan & dengan lantai tak memantul (targetnya sudut kamera lain). */
    tanpa(fn) {
      const was = U.uPantulOn.value;
      const wasBusy = busy;
      U.uPantulOn.value = 0;
      busy = true;
      try {
        return fn();
      } finally {
        busy = wasBusy;
        U.uPantulOn.value = was;
      }
    },
    get aktif() { return on && U.uPantulOn.value > 0; },
    dispose() {
      scene.onBeforeRender = () => {};
      rt.dispose();
    },
  };
}
