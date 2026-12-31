/**
 * Bayangan sudut (ambient occlusion screen-space) untuk SKALA KOTA: kamera fov ±20° pada 300–3000 m.
 * GTAO bawaan nyaris tak terlihat di skala ini; pass ini estimator gaya Alchemy/SAO sederhana:
 * gelap di kaki gedung, sudut dalam antar-dinding, celah antar gedung rapat, bawah kanopi.
 *
 * Tiga tahap di dalam satu kelas; AO dihitung pada SETENGAH resolusi (piksel AO ¼, biaya total ±2,5× lebih murah):
 * 1. Tahap AO (setengah resolusi): kedalaman dari DepthRenderPass → nilai ao ke aoTarget (8-bit, tanpa depth).
 *    - Posisi view direkonstruksi dari kedalaman (fov/aspect kamera), normal dari tetangga
 *      yang selisih kedalamannya terkecil (aman di tepi siluet).
 *    - SAMPLES titik spiral di cakram layar (radius = uRadius meter dunia), diputar per piksel (IGN).
 * 2. Tahap halus (setengah resolusi): kotak 4x4 SADAR-KEDALAMAN (tap dengan selisih kedalaman besar dibuang, jadi
 *    tepi gedung tidak bocor); menghilangkan bintik IGN.
 * 3. Tahap komposit (penuh): AO diperbesar dari 4 texel terdekat, dibobot kemiripan kedalaman, lalu dikalikan ke
 *    tDiffuse (readBuffer). Area tergelap ditarik ke uTint (biru-arang), bukan hitam.
 *
 * Anti feedback-loop: bila writeBuffer == target adegan (pemilik depthTexture), pass dilewati.
 */
import { Color, LinearFilter, NoBlending, ShaderMaterial, Vector2, WebGLRenderTarget } from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const SKY_DEPTH = 0.99999;
const AO_GAIN = 1.5; // k: intensity 1 ≈ sudut dalam 90° 40–50% lebih gelap (perkiraan, setel lewat uDebug)

/** Skala proyeksi: piksel per meter pada kedalaman 1 m. */
export function aoProjScale(heightPx, fovDeg) {
  return heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
}

/** Ukuran target AO (piksel) untuk ukuran penuh & skala; minimal 1. */
export function aoTargetSize(width, height, scale) {
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** Kedalaman selalu dibaca di pusat texel penuh: pada setengah resolusi pusat piksel AO jatuh di sudut texel. */
const DEPTH_COMMON = /* glsl */ `
#include <packing>
uniform sampler2D tDepth;
uniform vec2 uResolution;
uniform float uNear;
uniform float uFar;
const float SKY = ${SKY_DEPTH.toFixed(5)};
vec2 fullTexel(vec2 uv) {
  return (floor(uv * uResolution) + 0.5) / uResolution;
}
float linDepth(float raw) {
  return -perspectiveDepthToViewZ(raw, uNear, uFar);
}`;

const FRAGMENT = /* glsl */ `
${DEPTH_COMMON}
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uProjScale;
uniform float uRadius;
uniform float uIntensity;
uniform float uPower;
uniform float uBias;
uniform float uMinPx;
uniform float uMaxPx;
uniform float uFadeStart;
uniform float uFadeEnd;
varying vec2 vUv;

const float TURNS = 7.0;
const float TAU = 6.28318530718;

vec3 viewPos(vec2 uv, float raw) {
  float vz = perspectiveDepthToViewZ(raw, uNear, uFar);
  return vec3((uv * 2.0 - 1.0) * vec2(uTanHalfFov * uAspect, uTanHalfFov) * (-vz), vz);
}

vec3 viewPosAt(vec2 uv) {
  return viewPos(uv, texture2D(tDepth, uv).x);
}

// Normal dari tetangga dengan selisih kedalaman lebih kecil per sumbu.
vec3 viewNormal(vec2 at, vec3 p) {
  vec2 t = 1.0 / uResolution;
  vec3 l = viewPosAt(at - vec2(t.x, 0.0));
  vec3 r = viewPosAt(at + vec2(t.x, 0.0));
  vec3 b = viewPosAt(at - vec2(0.0, t.y));
  vec3 u = viewPosAt(at + vec2(0.0, t.y));
  vec3 dx = abs(r.z - p.z) < abs(p.z - l.z) ? r - p : p - l;
  vec3 dy = abs(u.z - p.z) < abs(p.z - b.z) ? u - p : p - b;
  return normalize(cross(dx, dy));
}

float occlusion(vec2 at, vec3 p, float depth) {
  vec3 n = viewNormal(at, p);
  float rPx = clamp(uRadius * uProjScale / depth, uMinPx, uMaxPx);
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float rot = ign * TAU;
  float r2 = uRadius * uRadius;
  float eps = 0.01 * r2;
  float sum = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    float a = (float(i) + 0.5) / float(SAMPLES);
    float ang = a * TURNS * TAU + rot;
    vec2 suv = at + vec2(cos(ang), sin(ang)) * (a * rPx) / uResolution;
    if (any(lessThan(suv, vec2(0.0))) || any(greaterThan(suv, vec2(1.0)))) continue;
    float raw = texture2D(tDepth, suv).x;
    if (raw >= SKY) continue;
    vec3 v = viewPos(suv, raw) - p;
    float vv = dot(v, v);
    float f = clamp(1.0 - vv / r2, 0.0, 1.0); // jangkauan: turun halus ke 0 di |v| = radius
    sum += f * f * max(0.0, dot(v, n) - uBias * depth) / (vv + eps);
  }
  float ao = clamp(1.0 - uIntensity * uRadius * sum / float(SAMPLES) * ${AO_GAIN.toFixed(3)}, 0.0, 1.0);
  ao = pow(ao, uPower);
  return mix(ao, 1.0, smoothstep(uFadeStart, uFadeEnd, depth));
}

void main() {
  vec2 at = fullTexel(vUv);
  float raw = texture2D(tDepth, at).x;
  float ao = 1.0;
  if (raw < SKY) {
    vec3 p = viewPos(at, raw);
    ao = occlusion(at, p, -p.z);
  }
  gl_FragColor = vec4(ao, ao, ao, 1.0);
}`;

const FRAGMENT_BLUR = /* glsl */ `
${DEPTH_COMMON}
uniform sampler2D tAo;
uniform vec2 uAoResolution;
uniform float uBlurDepth;
varying vec2 vUv;

void main() {
  float raw = texture2D(tDepth, fullTexel(vUv)).x;
  float ao = 1.0;
  if (raw < SKY) {
    float dc = linDepth(raw);
    float tol = uBlurDepth * dc;
    vec2 t = 1.0 / uAoResolution;
    float sum = 0.0;
    float wsum = 0.0;
    for (int iy = 0; iy < 4; iy++) {
      for (int ix = 0; ix < 4; ix++) {
        vec2 uv = vUv + (vec2(float(ix), float(iy)) - 1.5) * t;
        float w = abs(linDepth(texture2D(tDepth, fullTexel(uv)).x) - dc) < tol ? 1.0 : 0.0;
        sum += w * texture2D(tAo, uv).x;
        wsum += w;
      }
    }
    ao = wsum > 0.0 ? sum / wsum : texture2D(tAo, vUv).x;
  }
  gl_FragColor = vec4(ao, ao, ao, 1.0);
}`;

const FRAGMENT_COMPOSITE = /* glsl */ `
${DEPTH_COMMON}
uniform sampler2D tDiffuse;
uniform sampler2D tBlur;
uniform vec2 uAoResolution;
uniform float uBlurDepth;
uniform float uStrength;
uniform vec3 uTint;
uniform float uDebug;
varying vec2 vUv;

void main() {
  vec4 base = texture2D(tDiffuse, vUv);
  float raw = texture2D(tDepth, vUv).x;
  float ao = 1.0;
  if (raw < SKY) {
    float dc = linDepth(raw);
    float tol = uBlurDepth * dc;
    vec2 pos = vUv * uAoResolution - 0.5;
    vec2 corner = floor(pos);
    vec2 f = pos - corner;
    float sum = 0.0;
    float wsum = 0.0;
    for (int iy = 0; iy < 2; iy++) {
      for (int ix = 0; ix < 2; ix++) {
        vec2 uv = (corner + vec2(float(ix), float(iy)) + 0.5) / uAoResolution;
        float w = (ix == 0 ? 1.0 - f.x : f.x) * (iy == 0 ? 1.0 - f.y : f.y);
        w = w * (abs(linDepth(texture2D(tDepth, fullTexel(uv)).x) - dc) < tol ? 1.0 : 0.001) + 1e-5;
        sum += w * texture2D(tBlur, uv).x;
        wsum += w;
      }
    }
    ao = sum / wsum;
  }
  if (uDebug > 0.5) {
    gl_FragColor = vec4(vec3(ao), 1.0);
    return;
  }
  vec3 shade = mix(vec3(1.0), mix(uTint, vec3(1.0), ao), uStrength);
  gl_FragColor = vec4(base.rgb * shade, base.a);
}`;

const DEFAULTS = Object.freeze({
  radius: 9, intensity: 1, power: 1.5, bias: 0.0015, strength: 1, tint: 0x5a6a86, samples: 16,
  minPx: 2, maxPx: 96, fadeStart: 6000, fadeEnd: 9000, blurDepth: 0.02, scale: 0.5,
});

export class CityAoPass extends Pass {
  /**
   * @param {import('three').PerspectiveCamera} camera
   * @param {{target: import('three').WebGLRenderTarget|null}} source DepthRenderPass (pemilik depthTexture)
   * @param {Partial<typeof DEFAULTS>} [options]
   */
  constructor(camera, source, options = {}) {
    super();
    const o = { ...DEFAULTS, ...options };
    this.camera = camera;
    this.source = source;
    this.scale = o.scale;
    this.uniforms = {
      tDiffuse: { value: null },
      tDepth: { value: null },
      uResolution: { value: new Vector2(1, 1) },
      uAoResolution: { value: new Vector2(1, 1) },
      uNear: { value: 0.1 },
      uFar: { value: 1000 },
      uTanHalfFov: { value: 1 },
      uAspect: { value: 1 },
      uProjScale: { value: 1 },
      uRadius: { value: o.radius },
      uIntensity: { value: o.intensity },
      uPower: { value: o.power },
      uBias: { value: o.bias },
      uMinPx: { value: o.minPx },
      uMaxPx: { value: o.maxPx },
      uFadeStart: { value: o.fadeStart },
      uFadeEnd: { value: o.fadeEnd },
      uStrength: { value: o.strength },
      uTint: { value: new Color(o.tint) }, // hex sRGB → ruang kerja linear
      uDebug: { value: 0 },
      tAo: { value: null },
      tBlur: { value: null },
      uBlurDepth: { value: o.blurDepth },
    };
    const target = () => new WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
    this.aoTarget = target();
    this.blurTarget = target();
    this.uniforms.tAo.value = this.aoTarget.texture;
    this.uniforms.tBlur.value = this.blurTarget.texture;
    const material = (name, fragmentShader, defines = {}) => new ShaderMaterial({
      name, uniforms: this.uniforms, defines, vertexShader: VERTEX, fragmentShader,
      blending: NoBlending, depthTest: false, depthWrite: false,
    });
    this.aoMaterial = material('CityAoPass.ao', FRAGMENT, { SAMPLES: Math.max(1, Math.round(o.samples)) });
    this.blurMaterial = material('CityAoPass.blur', FRAGMENT_BLUR);
    this.compositeMaterial = material('CityAoPass.composite', FRAGMENT_COMPOSITE);
    this.material = this.aoMaterial;
    this.fsQuad = new FullScreenQuad(this.aoMaterial);
  }

  /** Ubah tampilan; hanya kunci yang diberikan. */
  setLook({ radius, intensity, power, bias, strength, tint, samples, blurDepth } = {}) {
    const u = this.uniforms;
    if (radius != null) u.uRadius.value = radius;
    if (intensity != null) u.uIntensity.value = intensity;
    if (power != null) u.uPower.value = power;
    if (bias != null) u.uBias.value = bias;
    if (strength != null) u.uStrength.value = strength;
    if (tint != null) u.uTint.value.set(tint);
    if (blurDepth != null) u.uBlurDepth.value = blurDepth;
    if (samples != null) {
      const n = Math.max(1, Math.round(samples));
      if (n !== this.aoMaterial.defines.SAMPLES) {
        this.aoMaterial.defines.SAMPLES = n;
        this.aoMaterial.needsUpdate = true;
      }
    }
  }

  /** Ukuran efektif (piksel fisik) dari EffectComposer. */
  setSize(width, height) {
    this.uniforms.uResolution.value.set(Math.max(1, width), Math.max(1, height));
    const [w, h] = aoTargetSize(width, height, this.scale);
    this.uniforms.uAoResolution.value.set(w, h);
    this.aoTarget.setSize(w, h);
    this.blurTarget.setSize(w, h);
  }

  render(renderer, writeBuffer, readBuffer) {
    const scene = this.source?.target;
    if (!scene?.depthTexture || writeBuffer === scene) {
      this.needsSwap = false; // tanpa kedalaman / feedback loop: lewati
      return;
    }
    this.needsSwap = true;
    const u = this.uniforms;
    const cam = this.camera;
    u.tDiffuse.value = readBuffer.texture;
    u.tDepth.value = scene.depthTexture;
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    u.uTanHalfFov.value = Math.tan((cam.fov * Math.PI) / 360);
    u.uAspect.value = cam.aspect;
    u.uProjScale.value = aoProjScale(u.uResolution.value.y, cam.fov);
    const draw = (material, target) => {
      renderer.setRenderTarget(target);
      this.fsQuad.material = material;
      this.fsQuad.render(renderer);
    };
    draw(this.aoMaterial, this.aoTarget);
    draw(this.blurMaterial, this.blurTarget);
    draw(this.compositeMaterial, this.renderToScreen ? null : writeBuffer);
  }

  dispose() {
    this.aoMaterial.dispose();
    this.blurMaterial.dispose();
    this.compositeMaterial.dispose();
    this.aoTarget.dispose();
    this.blurTarget.dispose();
    this.fsQuad.dispose();
  }
}
