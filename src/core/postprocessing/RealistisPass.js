/**
 * Pasca-proses mode realistis (preset Tinggi), dipasang tepat sesudah DepthRenderPass, hanya view eksterior:
 *   1. AO pejalan kaki + bayangan kontak (setengah resolusi),
 *   2. pantulan lantai basah (SSR, setengah resolusi; dilewati total saat tidak hujan),
 *   3. berkas matahari (seperempat resolusi; hanya bila matahari di depan kamera),
 *   4. komposit ke writeBuffer (AO di-upsample sadar-kedalaman).
 * Kedalaman dibaca dari target adegan; pass tidak pernah menulis ke target itu (bila posisinya begitu, pass dilewati).
 * Dimuat malas oleh App.setRealistis.
 */
import {
  Color, HalfFloatType, LinearFilter, Matrix4, NearestFilter, NoBlending, ShaderMaterial, UnsignedByteType, Vector2,
  Vector3, WebGLRenderTarget,
} from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { AO_REALISTIS, PANTULAN, SINAR } from '../../config/pascaRealistis.js';
import { AO_FRAGMENT, KEDALAMAN, SINAR_FRAGMENT, VERTEX } from './pascaShader.js';
import { PANTULAN_FRAGMENT } from './pantulanShader.js';
import { bobotSinar, kebasahan } from './pascaMath.js';

const KOMPOSIT = /* glsl */ `
${KEDALAMAN}
uniform sampler2D tDiffuse;
uniform sampler2D tAo;
uniform sampler2D tPantul;
uniform sampler2D tSinar;
uniform mat4 uCamWorld;
uniform vec2 uAoTexel;
uniform float uAoStrength;
uniform float uProtect;
uniform float uWet;
uniform vec3 uSinarColor;   // warna × kekuatan; hitam = mati

vec2 occlusionAt(float d) {
  vec2 sum = vec2(0.0);
  float wsum = 0.0;
  float tol = 0.015 * d + 0.04;
  for (int iy = 0; iy < 4; iy++) {
    for (int ix = 0; ix < 4; ix++) {
      vec3 a = texture2D(tAo, vUv + (vec2(float(ix), float(iy)) - 1.5) * uAoTexel).rgb;
      float w = max(1.0 - abs(a.b - d) / tol, 0.0) + 1e-4;
      sum += a.rg * w;
      wsum += w;
    }
  }
  return sum / wsum;
}

// Pantulan diburamkan memanjang vertikal; makin kecil bobotnya (lembap) makin kabur.
vec4 pantulan(float w0) {
  float rough = 1.0 - smoothstep(0.1, 0.34, w0);
  vec2 t = vec2(1.0, 1.0) / uResolution;
  vec3 col = vec3(0.0);
  float wsum = 0.0;
  float asum = 0.0;
  for (int i = -4; i <= 4; i++) {
    float f = float(i);
    vec2 off = vec2((mod(f, 2.0) - 0.5) * mix(1.6, 5.0, rough), f * mix(0.9, 6.0, rough)) * t;
    vec4 s = texture2D(tPantul, vUv + off);
    float g = exp(-f * f * 0.12);
    col += s.rgb * s.a * g;
    wsum += s.a * g;
    asum += g;
  }
  return vec4(col / max(wsum, 1e-4), wsum / asum);
}

void main() {
  vec4 base = texture2D(tDiffuse, vUv);
  vec3 c = base.rgb;
  float raw = rawDepth(vUv);
  if (raw < SKY) {
    float d = linDepth(raw);
    vec2 occ = occlusionAt(d);
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float keep = 1.0 - uProtect * smoothstep(0.3, 1.1, lum);
    float leaf = 1.0 - 0.6 * smoothstep(1.04, 1.3, c.g / (max(c.r, c.b) + 1e-4)); // rumput/daun rapat: jangan jadi bintik hitam
    float ao = mix(1.0, occ.x, uAoStrength * keep * leaf);
    c *= mix(vec3(0.82, 0.88, 1.0) * ao, vec3(1.0), ao) * mix(1.0, occ.y, leaf);
    if (uWet > 0.0) {
      float w0 = texture2D(tPantul, vUv).a;
      if (w0 > 0.0) {
        vec3 p = viewFrom(vUv, d);
        float up = smoothstep(0.85, 0.95, (mat3(uCamWorld) * viewNormal(vUv, p)).y); // tepi orang/tiang tidak tertular
        vec4 r = pantulan(w0);
        float a = r.a * up;
        c = mix(c * (1.0 - 0.2 * a), r.rgb, a);
      }
    }
  }
  c += uSinarColor * texture2D(tSinar, vUv).r;
  gl_FragColor = vec4(c, base.a);
}`;

const material = (name, uniforms, fragmentShader, defines = {}) => new ShaderMaterial({
  name, uniforms, fragmentShader, defines, vertexShader: VERTEX, blending: NoBlending, depthTest: false, depthWrite: false,
});

const target = (type, filter) => new WebGLRenderTarget(1, 1, { type, depthBuffer: false, minFilter: filter, magFilter: filter });

export class RealistisPass extends Pass {
  /**
   * @param {import('three').PerspectiveCamera} camera kamera eksterior utama
   * @param {{target: import('three').WebGLRenderTarget|null}} source DepthRenderPass
   * @param {import('three').Scene} scene dibaca warna kabutnya (cadangan pantulan)
   */
  constructor(camera, source, scene) {
    super();
    this.camera = camera;
    this.source = source;
    this.scene = scene;
    this.time = 0;
    this.hour = 12;
    this.rain = 0;
    this.sun = null;
    this.sunDir = new Vector3(0, 1, 0);
    this.sunColor = new Color();
    this.v = new Vector3();
    this.size = new Vector2(1, 1);
    // Uniform bersama (objek yang sama dipakai semua material).
    this.u = {
      tDepth: { value: null }, tDiffuse: { value: null }, uResolution: { value: new Vector2(1, 1) },
      uNear: { value: 0.3 }, uFar: { value: 2500 }, uTanHalf: { value: new Vector2(1, 1) },
      uCamWorld: { value: new Matrix4() }, uWet: { value: 0 },
    };
    this.aoTarget = target(HalfFloatType, NearestFilter);
    this.pantulTarget = target(HalfFloatType, LinearFilter);
    this.sinarTarget = target(UnsignedByteType, LinearFilter);
    const a = AO_REALISTIS;
    this.ao = material('Realistis.ao', {
      ...this.u,
      uRadius: { value: a.radius }, uIntensity: { value: a.intensitas }, uBias: { value: a.bias },
      uFadeStart: { value: a.pudarMulai }, uFadeEnd: { value: a.pudarAkhir },
      uContact: { value: 0 }, uContactLen: { value: a.panjangKontak }, uSunView: { value: new Vector3(0, 1, 0) },
    }, AO_FRAGMENT, { SAMPLES: a.sampel, CONTACT_STEPS: a.langkahKontak });
    this.pantul = material('Realistis.pantulan', {
      ...this.u, uTime: { value: 0 }, uMaxDist: { value: PANTULAN.jangkauan }, uSkyColor: { value: new Color() },
    }, PANTULAN_FRAGMENT, { STEPS: PANTULAN.langkah, REFINE: PANTULAN.biner });
    this.sinar = material('Realistis.sinar', {
      tDepth: this.u.tDepth, uSunUv: { value: new Vector2() }, uAspect: { value: 1 }, uReach: { value: SINAR.jangkauan },
    }, SINAR_FRAGMENT, { SAMPLES: SINAR.sampel });
    this.komposit = material('Realistis.komposit', {
      ...this.u,
      tAo: { value: this.aoTarget.texture }, tPantul: { value: this.pantulTarget.texture }, tSinar: { value: this.sinarTarget.texture },
      uAoTexel: { value: new Vector2(1, 1) }, uAoStrength: { value: a.kuat }, uProtect: { value: a.lindungiTerang },
      uSinarColor: { value: new Color(0) },
    }, KOMPOSIT);
    this.fsQuad = new FullScreenQuad(this.komposit);
  }

  /** Keadaan frame dari App.updateRealistis. */
  perbarui(dt, { hour, sun, rain } = {}) {
    this.time = (this.time + dt) % 1000;
    this.hour = hour;
    this.rain = rain ?? 0;
    this.sun = sun ?? null;
  }

  setSize(width, height) {
    this.size.set(Math.max(1, width), Math.max(1, height));
    this.u.uResolution.value.copy(this.size);
    this.#resize(this.aoTarget, AO_REALISTIS.skala);
    this.komposit.uniforms.uAoTexel.value.set(1 / this.aoTarget.width, 1 / this.aoTarget.height);
    this.#resize(this.sinarTarget, SINAR.skala);
    if (this.pantulTarget.width > 1) this.#resize(this.pantulTarget, PANTULAN.skala); // baru dialokasi saat hujan
  }

  #resize(t, scale) {
    t.setSize(Math.max(1, Math.round(this.size.x * scale)), Math.max(1, Math.round(this.size.y * scale)));
  }

  #draw(renderer, mat, to) {
    this.fsQuad.material = mat;
    renderer.setRenderTarget(to);
    this.fsQuad.render(renderer);
  }

  /** Arah/warna matahari + bobot berkas; mengembalikan true bila berkas perlu digambar. */
  #matahari() {
    const cam = this.camera;
    const sun = this.sun;
    const out = this.komposit.uniforms.uSinarColor.value;
    out.setRGB(0, 0, 0);
    const ct = this.ao.uniforms.uContact;
    ct.value = 0;
    if (!sun) return false;
    this.sunDir.copy(sun.position).sub(sun.target.position).normalize();
    const terik = Math.min(1, Math.max(0, sun.intensity / 1.5));
    ct.value = AO_REALISTIS.kuatKontak * terik;
    this.ao.uniforms.uSunView.value.copy(this.sunDir).transformDirection(cam.matrixWorldInverse);
    const v = this.ao.uniforms.uSunView.value;
    if (v.z >= -0.2) return false; // matahari di samping/belakang kamera
    this.v.copy(this.sunDir).multiplyScalar(1000).add(cam.position).project(cam);
    const uv = this.sinar.uniforms.uSunUv.value.set(this.v.x * 0.5 + 0.5, this.v.y * 0.5 + 0.5);
    const bobot = bobotSinar({ depan: -v.z, x: uv.x, y: uv.y, tinggi: this.sunDir.y, hour: this.hour, rain: this.rain });
    if (bobot <= 0.002) return false;
    this.sinar.uniforms.uAspect.value = cam.aspect;
    out.copy(this.sunColor.copy(sun.color)).multiplyScalar(SINAR.kuat * bobot * Math.min(1, terik * 1.4));
    return true;
  }

  render(renderer, writeBuffer, readBuffer) {
    const scene = this.source?.target;
    if (!scene?.depthTexture || writeBuffer === scene) {
      this.needsSwap = false; // tanpa kedalaman / feedback loop: lewati
      return;
    }
    this.needsSwap = true;
    const u = this.u;
    const cam = this.camera;
    const th = Math.tan((cam.fov * Math.PI) / 360) / (cam.zoom || 1);
    u.tDepth.value = scene.depthTexture;
    u.tDiffuse.value = readBuffer.texture;
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    u.uTanHalf.value.set(th * cam.aspect, th);
    u.uCamWorld.value.copy(cam.matrixWorld);
    const sinar = this.#matahari();
    this.#draw(renderer, this.ao, this.aoTarget);
    u.uWet.value = kebasahan(this.rain, PANTULAN.basahPenuh);
    if (u.uWet.value > 0) {
      if (this.pantulTarget.width === 1) this.#resize(this.pantulTarget, PANTULAN.skala);
      this.pantul.uniforms.uTime.value = this.time;
      const sky = this.pantul.uniforms.uSkyColor.value;
      if (this.scene.fog) sky.copy(this.scene.fog.color);
      this.#draw(renderer, this.pantul, this.pantulTarget);
    }
    if (sinar) this.#draw(renderer, this.sinar, this.sinarTarget);
    this.#draw(renderer, this.komposit, this.renderToScreen ? null : writeBuffer);
  }

  dispose() {
    this.aoTarget.dispose();
    this.pantulTarget.dispose();
    this.sinarTarget.dispose();
    for (const m of [this.ao, this.pantul, this.sinar, this.komposit]) m.dispose();
    this.fsQuad.dispose();
  }
}
