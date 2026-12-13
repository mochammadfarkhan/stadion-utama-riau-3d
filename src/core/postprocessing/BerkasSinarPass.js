/**
 * Berkas sinar volumetrik ray-marching (R29 B12), menggantikan prisma palsu berkasSinar.js.
 *
 * Kamera menembakkan sinar ke tiap piksel; di dalam kotak udara ruangan (uBoxMin..uBoxMax, dipotong di titik kena
 * permukaan dari DepthTexture adegan) sinar dilangkahi STEPS kali. Di tiap langkah cahaya yang tersebar ke kamera =
 * E(cahaya) × terlihat-oleh-cahaya × fase Henyey-Greenstein × kepadatan debu (noise 3D yang hanyut pelan). "Terlihat"
 * dibaca dari PETA BAYANGAN ASLI lampu interior (sorot sore + matahari jendela; sampler2DShadow dengan
 * perbandingan perangkat keras) — jadi garis bilah nako/teralis, bayangan orang & perabot, dan cookie tirai di udara
 * persis sama dengan bercak cahaya di lantai, dan berkas ikut menyusut/menghilang bersama lampunya.
 *
 * Dua tahap: (1) march pada SETENGAH resolusi → target HalfFloat (rgb = cahaya tersebar, a = jarak permukaan);
 * (2) upsample bilateral 2×2 sadar-jarak (tepi perabot tidak berhalo) yang ditambahkan aditif ke warna adegan.
 *
 * Anti feedback-loop (pola OutlinePass): tekstur kedalaman milik target adegan tidak boleh di-sample saat target itu
 * ditulis. Bila readBuffer BUKAN target adegan → tambah langsung ke readBuffer (needsSwap = false); bila ya → salin
 * (readBuffer + berkas → writeBuffer, needsSwap = true).
 */
import {
  AddEquation, CustomBlending, DepthTexture, HalfFloatType, LessEqualCompare, Matrix4, NearestFilter, NoBlending, OneFactor,
  ShaderMaterial, Vector2, Vector3, WebGLRenderTarget,
} from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const SKY_DEPTH = 0.99999;
const MIN_E = 0.01; // intensitas minimum sebuah lampu dianggap menyala

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const COMMON = /* glsl */ `
uniform sampler2D tDepth;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
varying vec2 vUv;
const float SKY = ${SKY_DEPTH.toFixed(5)};

vec3 worldAt(vec2 uv, float raw) {
  vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, min(raw, 1.0) * 2.0 - 1.0, 1.0);
  return (uCamWorld * vec4(v.xyz / v.w, 1.0)).xyz;
}`;

const FRAGMENT_MARCH = /* glsl */ `
${COMMON}
#define PI 3.14159265359
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
uniform vec3 uDrift;
uniform float uDensity;
uniform float uG;
uniform float uGain;
uniform float uSoft;
uniform float uSunOn;
uniform sampler2DShadow tSunShadow;
uniform mat4 uSunMat;
uniform vec3 uSunDir;
uniform vec3 uSunE;
uniform float uSunBias;
uniform float uSpotOn;
uniform sampler2DShadow tSpotShadow;
uniform mat4 uSpotMat;
uniform vec3 uSpotPos;
uniform vec3 uSpotAxis;
uniform vec3 uSpotE;
uniform vec2 uSpotCone;
uniform vec2 uSpotRange;
uniform float uSpotBias;
uniform float uSpotMapOn;
uniform float uCookieLod;
uniform sampler2D tSpotMap;

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash13(i), hash13(i + vec3(1.0, 0.0, 0.0)), f.x), mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x), mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}

// Henyey-Greenstein ternormalisasi (integral atas bola = 1); c = cos sudut antara arah-ke-cahaya dan arah sinar kamera.
float phaseHG(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * c, 0.0001), 1.5));
}

float density(vec3 p) {
  vec3 q = p + uDrift;
  float n = 0.6 * vnoise(q * 0.9) + 0.4 * vnoise(q * 2.3 + 11.0);
  return uDensity * mix(0.35, 1.25, n);
}

vec3 sunScatter(vec3 p, vec3 rd) {
  vec4 c = uSunMat * vec4(p, 1.0);
  vec3 s = c.xyz / c.w;
  float lit = 1.0;
  if (s.x >= 0.0 && s.x <= 1.0 && s.y >= 0.0 && s.y <= 1.0 && s.z <= 1.0) {
    lit = textureLod(tSunShadow, vec3(s.xy, s.z + uSunBias), 0.0);
  }
  return uSunE * (lit * phaseHG(dot(uSunDir, rd), uG));
}

vec3 spotScatter(vec3 p, vec3 rd) {
  vec3 lv = uSpotPos - p;
  float d = length(lv);
  vec3 toL = lv / max(d, 0.001);
  float cone = smoothstep(uSpotCone.x, uSpotCone.y, dot(toL, uSpotAxis));
  vec4 c = uSpotMat * vec4(p, 1.0);
  if (cone <= 0.0 || c.w <= 0.0) return vec3(0.0);
  vec3 s = c.xyz / c.w;
  float lit = 1.0;
  if (s.x >= 0.0 && s.x <= 1.0 && s.y >= 0.0 && s.y <= 1.0 && s.z <= 1.0) {
    lit = textureLod(tSpotShadow, vec3(s.xy, s.z + uSpotBias), 0.0);
  }
  float att = 1.0 / max(pow(d, uSpotRange.y), 0.01);
  if (uSpotRange.x > 0.0) {
    float q = clamp(1.0 - pow(d / uSpotRange.x, 4.0), 0.0, 1.0);
    att *= q * q;
  }
  vec3 cookie = vec3(1.0);
  if (uSpotMapOn > 0.5) cookie = textureLod(tSpotMap, s.xy, uCookieLod).rgb;
  return uSpotE * cookie * (lit * cone * att * phaseHG(dot(toL, rd), uG));
}

void main() {
  float raw = texture2D(tDepth, vUv).x;
  vec3 ro = uCamWorld[3].xyz;
  vec3 rd = worldAt(vUv, raw) - ro;
  float tHit = length(rd);
  rd /= tHit;
  vec3 dd = vec3(abs(rd.x) < 1e-5 ? 1e-5 : rd.x, abs(rd.y) < 1e-5 ? 1e-5 : rd.y, abs(rd.z) < 1e-5 ? 1e-5 : rd.z);
  vec3 t0 = (uBoxMin - ro) / dd;
  vec3 t1 = (uBoxMax - ro) / dd;
  vec3 tmn = min(t0, t1);
  vec3 tmx = max(t0, t1);
  float tN = max(max(tmn.x, tmn.y), max(tmn.z, 0.0));
  float tF = min(min(tmx.x, tmx.y), min(tmx.z, tHit));
  vec3 acc = vec3(0.0);
  if (tF > tN) {
    float len = tF - tN;
    int n = int(clamp(ceil(len / 0.16), 6.0, float(STEPS))); // jalur pendek (dekat dinding) tak perlu semua langkah
    float dt = len / float(n);
    float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    for (int i = 0; i < STEPS; i++) {
      if (i >= n) break;
      vec3 p = ro + rd * (tN + (float(i) + jit) * dt);
      vec3 e = vec3(0.0);
      if (uSunOn > 0.5) e += sunScatter(p, rd);
      if (uSpotOn > 0.5) e += spotScatter(p, rd);
      if (e.r + e.g + e.b > 1e-5) acc += e * density(p); // noise debu hanya di tempat yang tersinari
    }
    acc *= dt * uGain;
    acc /= (1.0 + acc * uSoft); // kompresi lembut: arah-ke-cahaya tidak membakar layar
  }
  gl_FragColor = vec4(acc, tHit);
}`;

const FRAGMENT_COMPOSITE = /* glsl */ `
${COMMON}
uniform sampler2D tShaft;
uniform sampler2D tDiffuse;
uniform vec2 uHalfRes;

void main() {
  float raw = texture2D(tDepth, vUv).x;
  vec3 ro = uCamWorld[3].xyz;
  float d = distance(worldAt(vUv, raw), ro);
  vec2 f = vUv * uHalfRes - 0.5; // koordinat tekstur setengah-resolusi (pusat texel = bilangan bulat)
  ivec2 c = ivec2(floor(f + 0.5));
  ivec2 hi = ivec2(uHalfRes) - 1;
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  // Gauss 5x5 (sigma ~ 1,1 texel) x bobot jarak-permukaan: meratakan derau jitter IGN tanpa halo di tepi perabot
  for (int j = -2; j <= 2; j++) {
    for (int i = -2; i <= 2; i++) {
      ivec2 q = clamp(c + ivec2(i, j), ivec2(0), hi);
      vec4 s = texelFetch(tShaft, q, 0);
      vec2 dq = vec2(q) - f;
      float wt = exp(-dot(dq, dq) * 0.4 - abs(s.a - d) * 24.0 / max(d, 0.3)) + 1e-6;
      sum += s.rgb * wt;
      wsum += wt;
    }
  }
  vec3 shaft = sum / wsum;
#ifdef COPY
  vec4 base = texture2D(tDiffuse, vUv);
  gl_FragColor = vec4(base.rgb + shaft, base.a);
#else
  gl_FragColor = vec4(shaft, 0.0);
#endif
}`;

const DEFAULTS = Object.freeze({ langkah: 28, kepadatan: 0.22, gain: 1, g: 0.45, redam: 0.25, cookieLod: 1.5 });

/** Peta bayangan (DepthTexture ber-compareFunction, mode PCF three r186) milik lampu, atau null bila belum siap. */
export function petaBayangan(light) {
  const t = light?.shadow?.map?.depthTexture;
  return t && t.compareFunction != null ? t : null;
}

/** Lampu dihitung bila menyala & punya peta bayangan siap. */
export function sumberAktif(light) {
  return Boolean(light && light.visible !== false && light.intensity > MIN_E && petaBayangan(light));
}

const _a = new Vector3();
const _b = new Vector3();

export class BerkasSinarPass extends Pass {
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
    this.sumber = null; // deskriptor look.berkas aktif (null = mati)
    /** Pengganti peta bayangan yang belum ada: sampler2DShadow WAJIB selalu terikat DepthTexture ber-compare. */
    this.petaKosong = new DepthTexture(1, 1);
    this.petaKosong.compareFunction = LessEqualCompare;
    this.petaKosong.needsUpdate = true; // DepthTexture mandiri tidak terunggah sendiri: tanpa ini terikat tekstur kosong → GL_INVALID_OPERATION
    this.uniforms = {
      tDepth: { value: null },
      tShaft: { value: null },
      tDiffuse: { value: null },
      uInvProj: { value: new Matrix4() },
      uCamWorld: { value: new Matrix4() },
      uHalfRes: { value: new Vector2(1, 1) },
      uBoxMin: { value: new Vector3(-3, 0, -3) },
      uBoxMax: { value: new Vector3(3, 4, 3) },
      uDrift: { value: new Vector3() },
      uDensity: { value: o.kepadatan },
      uG: { value: o.g },
      uGain: { value: o.gain },
      uSoft: { value: o.redam },
      uCookieLod: { value: o.cookieLod },
      uSunOn: { value: 0 },
      tSunShadow: { value: this.petaKosong },
      uSunMat: { value: new Matrix4() },
      uSunDir: { value: new Vector3(0, 1, 0) },
      uSunE: { value: new Vector3() },
      uSunBias: { value: 0 },
      uSpotOn: { value: 0 },
      tSpotShadow: { value: this.petaKosong },
      uSpotMat: { value: new Matrix4() },
      uSpotPos: { value: new Vector3() },
      uSpotAxis: { value: new Vector3(0, 1, 0) },
      uSpotE: { value: new Vector3() },
      uSpotCone: { value: new Vector2(0, 1) },
      uSpotRange: { value: new Vector2(0, 2) },
      uSpotBias: { value: 0 },
      uSpotMapOn: { value: 0 },
      tSpotMap: { value: null },
    };
    this.shaftTarget = new WebGLRenderTarget(1, 1, {
      type: HalfFloatType, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter,
    });
    this.uniforms.tShaft.value = this.shaftTarget.texture;
    this.marchMaterial = new ShaderMaterial({
      name: 'BerkasSinar.march',
      uniforms: this.uniforms,
      defines: { STEPS: Math.max(4, Math.round(o.langkah)) },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT_MARCH,
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    this.overlayMaterial = new ShaderMaterial({
      name: 'BerkasSinar.tambah',
      uniforms: this.uniforms,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT_COMPOSITE,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.copyMaterial = new ShaderMaterial({
      name: 'BerkasSinar.salin',
      uniforms: this.uniforms,
      defines: { COPY: 1 },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT_COMPOSITE,
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.marchMaterial);
  }

  /**
   * Terapkan deskriptor look.berkas (hanya referensi + parameter; cahaya dibaca saat render, sesudah peta bayangan
   * frame ini diperbarui). Mengembalikan apakah pass perlu jalan.
   * @param {{kepadatan?:number, gain?:number, g?:number, waktu?:number, kotak?:{min:number[],max:number[]},
   *   matahari?:import('three').DirectionalLight|null, sorot?:import('three').SpotLight|null}|null|undefined} b
   */
  pakai(b) {
    this.sumber = b ?? null;
    if (!b) return false;
    const u = this.uniforms;
    if (b.kepadatan != null) u.uDensity.value = b.kepadatan;
    if (b.gain != null) u.uGain.value = b.gain;
    if (b.g != null) u.uG.value = b.g;
    if (b.kotak) {
      u.uBoxMin.value.fromArray(b.kotak.min);
      u.uBoxMax.value.fromArray(b.kotak.max);
    }
    const t = (b.waktu ?? 0) % 1000;
    u.uDrift.value.set(t * 0.05, t * 0.015, -t * 0.03);
    return [b.matahari, b.sorot].some((l) => l && l.visible !== false && l.intensity > MIN_E);
  }

  /** Salin parameter lampu ke uniform; false bila tidak ada sumber yang siap (pass dilewati). */
  #siapkanCahaya() {
    const b = this.sumber;
    const u = this.uniforms;
    const sun = b?.matahari;
    const spot = b?.sorot;
    const sunOn = sumberAktif(sun);
    const spotOn = sumberAktif(spot);
    u.uSunOn.value = sunOn ? 1 : 0;
    u.uSpotOn.value = spotOn ? 1 : 0;
    u.tSunShadow.value = this.petaKosong;
    u.tSpotShadow.value = this.petaKosong;
    u.tSpotMap.value = null;
    u.uSpotMapOn.value = 0;
    if (sunOn) {
      sun.getWorldPosition(_a);
      sun.target.getWorldPosition(_b);
      u.uSunDir.value.copy(_a).sub(_b).normalize();
      u.uSunE.value.set(sun.color.r, sun.color.g, sun.color.b).multiplyScalar(sun.intensity);
      u.uSunMat.value.copy(sun.shadow.matrix);
      u.uSunBias.value = sun.shadow.bias;
      u.tSunShadow.value = petaBayangan(sun);
    }
    if (spotOn) {
      spot.getWorldPosition(_a);
      spot.target.getWorldPosition(_b);
      u.uSpotPos.value.copy(_a);
      u.uSpotAxis.value.copy(_a).sub(_b).normalize();
      u.uSpotE.value.set(spot.color.r, spot.color.g, spot.color.b).multiplyScalar(spot.intensity);
      u.uSpotCone.value.set(Math.cos(spot.angle), Math.cos(spot.angle * (1 - spot.penumbra)));
      u.uSpotRange.value.set(spot.distance, spot.decay);
      u.uSpotMat.value.copy(spot.shadow.matrix);
      u.uSpotBias.value = spot.shadow.bias;
      u.tSpotShadow.value = petaBayangan(spot);
      if (spot.map) {
        u.tSpotMap.value = spot.map;
        u.uSpotMapOn.value = 1;
      }
    }
    return sunOn || spotOn;
  }

  /** Ukuran efektif (piksel fisik) dari EffectComposer; march pada setengah resolusi. */
  setSize(width, height) {
    const w = Math.max(1, Math.ceil(width / 2));
    const h = Math.max(1, Math.ceil(height / 2));
    this.shaftTarget.setSize(w, h);
    this.uniforms.uHalfRes.value.set(w, h);
  }

  render(renderer, writeBuffer, readBuffer) {
    const scene = this.source?.target;
    if (!scene?.depthTexture || !this.sumber || !this.#siapkanCahaya()) {
      this.needsSwap = false; // tanpa kedalaman/sumber: lewati (warna tetap di readBuffer)
      return;
    }
    const u = this.uniforms;
    const cam = this.camera;
    u.tDepth.value = scene.depthTexture;
    u.uInvProj.value.copy(cam.projectionMatrixInverse);
    u.uCamWorld.value.copy(cam.matrixWorld);
    renderer.setRenderTarget(this.shaftTarget);
    this.fsQuad.material = this.marchMaterial;
    this.fsQuad.render(renderer);
    const salin = readBuffer === scene; // readBuffer pemilik depthTexture: tidak boleh ditulis
    this.needsSwap = salin;
    if (salin) {
      u.tDiffuse.value = readBuffer.texture;
      this.fsQuad.material = this.copyMaterial;
      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    } else {
      this.fsQuad.material = this.overlayMaterial;
      renderer.setRenderTarget(readBuffer);
    }
    this.fsQuad.render(renderer);
  }

  dispose() {
    this.marchMaterial.dispose();
    this.overlayMaterial.dispose();
    this.copyMaterial.dispose();
    this.shaftTarget.dispose();
    this.petaKosong.dispose();
    this.fsQuad.dispose();
  }
}
