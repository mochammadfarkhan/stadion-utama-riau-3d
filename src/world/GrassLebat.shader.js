import * as THREE from 'three';
import { WIND_UNIFORMS, WIND_GLSL_UNIFORMS, WIND_GLSL_FUNC } from './shaders/windState.js';

/**
 * Material rumput lebat: MeshStandardMaterial (cahaya, bayangan, env, kabut sama dengan tanah) yang dipatch.
 * Posisi dunia bilah dihitung di vertex shader: petak statis sisi uPatch dibungkus (mod) mengikuti uCentre,
 * tinggi tanah + faktor rumput dari tekstur masker. Tidak ada unggah buffer saat pemain bergerak.
 * Mesh pemakai WAJIB ber-matrixWorld identitas (objek = dunia).
 */
const VERT_DECL = /* glsl */ `
${WIND_GLSL_UNIFORMS}
${WIND_GLSL_FUNC}
attribute vec2 aCell;   // posisi dalam petak (0..uPatch)
attribute vec4 aRand;
uniform sampler2D uMask;
uniform vec3 uMaskRect; // x0, z0, 1/sisi
uniform float uBaseY;
uniform float uPatch;
uniform vec2 uCentre;
uniform vec3 uPlayer;
uniform vec4 uBand;     // muncul a→b, hilang c→d (m dari kamera)
uniform vec3 uBlade;    // tinggi min, tinggi maks, lebar pangkal
uniform float uSpread;
uniform vec3 uGround;
varying vec3 vBlade;
varying float vTip;

float gHash(vec2 p) { p = mod(p, 289.0); return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

// position = (sisi -0.5..0.5, t 0..1, nomor bilah)
const VERT_BODY = /* glsl */ `
vec3 gPos;
vec3 objectNormal;
{
  float side = position.x;
  float t = position.y;
  float id = position.z;
  vec2 root = mod(aCell - uCentre + 0.5 * uPatch, uPatch) + uCentre - 0.5 * uPatch;
  float r1 = fract(aRand.x + id * 0.618);
  float r2 = fract(aRand.y + id * 0.414);
  float ang = aRand.z * 6.2832 + id * 2.4;
  root += vec2(cos(ang), sin(ang)) * uSpread * (0.25 + 0.75 * r2);
  vec2 muv = (root - uMaskRect.xy) * uMaskRect.z;
  vec2 m = texture2D(uMask, muv).rg;
  float inside = step(abs(muv.x - 0.5), 0.497) * step(abs(muv.y - 0.5), 0.497);
  float grassy = smoothstep(0.3, 0.75, m.g) * inside;
  float low = smoothstep(0.0, 0.95, m.g); // lapangan (faktor < 1) dipangkas lebih pendek
  float d = distance(root, cameraPosition.xz);
  // penipisan per bilah: ambang jarak diacak sehingga tidak ada garis batas
  float appear = smoothstep(uBand.x, uBand.y, d + (r1 - 0.5) * 5.0);
  if (uBand.y <= 0.0) appear = 1.0;
  float gone = smoothstep(uBand.z, uBand.w, d + (r1 - 0.5) * (uBand.w - uBand.z) * 0.8);
  float clump = gNoise(root * 0.55) * 0.65 + gNoise(root * 2.1 + 19.0) * 0.35;
  float h = mix(uBlade.x, uBlade.y, clamp(clump * 1.5 - 0.25 + (r2 - 0.5) * 0.7, 0.0, 1.0));
  h *= 1.0 + step(0.965, aRand.w) * step(0.55, gNoise(root * 0.23 + 7.0)) * 0.8; // rumpun tinggi sesekali
  h *= grassy * low * appear * (1.0 - gone);

  vec2 pd = root - uPlayer.xz;
  float pl = length(pd);
  float press = (1.0 - smoothstep(0.25, 0.95, pl)) * step(abs(uPlayer.y - (uBaseY + m.r)), 2.5);
  float yaw = aRand.z * 17.0 + id * 2.11 + r1 * 3.0;
  vec2 face = vec2(cos(yaw), sin(yaw));
  vec2 across = vec2(-face.y, face.x);
  float lean = (0.18 + 0.55 * r1 * r1) * h;
  float width = uBlade.z * (1.0 - 0.82 * t * t) * (1.0 + d * 0.1) * step(0.004, h);
  vec2 xz = root + across * side * width + face * lean * t * t;
  float y = uBaseY + m.r - 0.01 + h * (t - 0.18 * t * t * (0.4 + r1));
  vec3 wind = windOffset(vec3(root.x, 0.0, root.y), t * t) * h * 0.55;
  wind.xz += uWindDir * sin(uWindTime * 3.1 + root.x * 2.3 + root.y * 1.7 + id) * 0.012 * t * t * step(0.004, h);
  xz += wind.xz + pd / max(pl, 0.05) * press * t * h * 1.6;
  y += wind.y * 0.4 - press * t * h * 0.65;
  gPos = vec3(xz.x, y, xz.y);
  // normal dibulatkan, condong ke atas agar menyatu dengan tanah
  objectNormal = normalize(vec3(face.x * 0.3 + across.x * side * 0.9, 1.0, face.y * 0.3 + across.y * side * 0.9));

  float patchy = gNoise(root * 0.17 + 3.0);
  vec3 tone = mix(vec3(0.86, 0.95, 0.9), vec3(1.2, 1.08, 0.72), smoothstep(0.3, 0.78, patchy));
  tone *= 0.9 + 0.2 * r2;
  float far = smoothstep(7.0, 30.0, d); // jauh: pangkal & ujung mendekati rata-rata tanah (tanpa bintik terang)
  vec3 col = uGround * mix(mix(0.55, 1.38, smoothstep(0.0, 1.0, t)) * tone, mix(vec3(1.0), tone, 0.3) * mix(0.9, 1.08, t), far);
  objectNormal = normalize(mix(objectNormal, vec3(0.0, 1.0, 0.0), far));
  col = mix(col, col * vec3(1.35, 1.12, 0.7), t * t * step(0.82, r2) * (1.0 - far)); // ujung kekuningan
  vBlade = col;
  vTip = t * (1.0 - far);
}
`;

const FRAG_TRANS = /* glsl */ `
#if NUM_DIR_LIGHTS > 0
{
  float back = pow(max(dot(-normalize(vViewPosition), directionalLights[0].direction), 0.0), 3.0);
  outgoingLight += reflectedLight.directDiffuse * vec3(1.5, 1.45, 0.6) * back * vTip * 1.6; // tembus cahaya (ikut bayangan)
}
#endif
#include <opaque_fragment>
`;

/** @param {{ground:number, band:number[], blade:number[], spread:number, patch:number}} opts */
export function createBladeMaterial(shared, { band, blade, spread, patch }, name) {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
  material.name = name;
  material.envMapIntensity = 0.7;
  const own = {
    uBand: { value: new THREE.Vector4(...band) },
    uBlade: { value: new THREE.Vector3(...blade) },
    uSpread: { value: spread },
    uPatch: { value: patch },
    uCentre: { value: new THREE.Vector2() },
  };
  const wind = { uWindTime: WIND_UNIFORMS.uWindTime, uWindStrength: WIND_UNIFORMS.uWindStrength, uWindDir: WIND_UNIFORMS.uWindDir };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, wind, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_DECL}`)
      .replace('#include <beginnormal_vertex>', VERT_BODY)
      .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBlade;\nvarying float vTip;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vBlade;')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal); nonPerturbedNormal = normal;')
      .replace('#include <opaque_fragment>', FRAG_TRANS);
  };
  material.customProgramCacheKey = () => 'rumputLebat-2';
  material.userData.centre = own.uCentre.value;
  return material;
}
