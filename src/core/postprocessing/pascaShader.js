/** GLSL bersama pasca-proses realistis: rekonstruksi dari kedalaman, AO + bayangan kontak, berkas matahari. */

export const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const KEDALAMAN = /* glsl */ `
#include <packing>
uniform sampler2D tDepth;
uniform vec2 uResolution;   // piksel kedalaman (resolusi penuh)
uniform float uNear;
uniform float uFar;
uniform vec2 uTanHalf;      // (tanFov/2 × aspect, tanFov/2)
varying vec2 vUv;
const float SKY = 0.99999;

float rawDepth(vec2 uv) { return texture2D(tDepth, uv).x; }
float linDepth(float raw) { return -perspectiveDepthToViewZ(raw, uNear, uFar); }
vec3 viewFrom(vec2 uv, float d) { return vec3((uv * 2.0 - 1.0) * uTanHalf * d, -d); }
vec3 viewAt(vec2 uv) { return viewFrom(uv, linDepth(rawDepth(uv))); }
vec2 toUv(vec3 p) { return p.xy / (-p.z * uTanHalf) * 0.5 + 0.5; }

// Normal ruang view dari tetangga dengan selisih kedalaman terkecil (aman di tepi siluet).
vec3 viewNormal(vec2 uv, vec3 p) {
  vec2 t = 1.0 / uResolution;
  vec3 l = viewAt(uv - vec2(t.x, 0.0));
  vec3 r = viewAt(uv + vec2(t.x, 0.0));
  vec3 b = viewAt(uv - vec2(0.0, t.y));
  vec3 u = viewAt(uv + vec2(0.0, t.y));
  vec3 dx = abs(r.z - p.z) < abs(p.z - l.z) ? r - p : p - l;
  vec3 dy = abs(u.z - p.z) < abs(p.z - b.z) ? u - p : p - b;
  return normalize(cross(dx, dy));
}

float ign(vec2 px) { return fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715)))); }
`;

/** Keluaran: r = AO, g = bayangan kontak (1 = terang), b = kedalaman linear (untuk upsample). */
export const AO_FRAGMENT = /* glsl */ `
${KEDALAMAN}
uniform float uRadius;
uniform float uIntensity;
uniform float uBias;
uniform float uFadeStart;
uniform float uFadeEnd;
uniform float uContact;
uniform float uContactLen;
uniform vec3 uSunView;

float occlusion(vec3 p, vec3 n, float d, float noise) {
  float rUv = uRadius / (2.0 * uTanHalf.y * d);          // radius dalam satuan tinggi layar
  float rPx = clamp(rUv * uResolution.y, 3.0, 110.0);
  float r2 = uRadius * uRadius;
  float sum = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    float a = (float(i) + 0.5) / float(SAMPLES);
    float ang = a * 43.98 + noise * 6.2832;
    vec2 suv = vUv + vec2(cos(ang), sin(ang)) * (a * rPx) / uResolution;
    float raw = rawDepth(suv);
    if (raw >= SKY) continue;
    vec3 v = viewFrom(suv, linDepth(raw)) - p;
    float vv = dot(v, v);
    float f = max(1.0 - vv / r2, 0.0);
    sum += f * max(0.0, dot(v, n) * inversesqrt(vv + 0.0004) - uBias - 0.0006 * d);
  }
  return clamp(1.0 - uIntensity * 2.0 * sum / float(SAMPLES), 0.0, 1.0);
}

// Ray-march pendek ke arah matahari: benda kecil/rumput/roda menempel ke tanah.
float contact(vec3 p, vec3 n, float d, float noise) {
  if (dot(n, uSunView) < 0.08) return 1.0;               // permukaan membelakangi matahari sudah gelap
  vec3 o = p + n * (0.012 + 0.0012 * d);
  float len = uContactLen * (1.0 + d * 0.03);
  for (int i = 0; i < CONTACT_STEPS; i++) {
    float t = (float(i) + noise) / float(CONTACT_STEPS);
    vec3 q = o + uSunView * (t * len);
    vec2 suv = toUv(q);
    if (any(lessThan(suv, vec2(0.0))) || any(greaterThan(suv, vec2(1.0)))) break;
    float diff = -q.z - linDepth(rawDepth(suv));
    if (diff > 0.02 + 0.0015 * d && diff < 0.22) return t * t;
  }
  return 1.0;
}

void main() {
  float raw = rawDepth(vUv);
  if (raw >= SKY) { gl_FragColor = vec4(1.0, 1.0, 6.0e4, 1.0); return; }
  float d = linDepth(raw);
  float ao = 1.0;
  float ct = 1.0;
  if (d < uFadeEnd) {
    vec3 p = viewFrom(vUv, d);
    vec3 n = viewNormal(vUv, p);
    float noise = ign(gl_FragCoord.xy);
    float fade = smoothstep(uFadeStart, uFadeEnd, d);
    ao = mix(occlusion(p, n, d, noise), 1.0, fade);
    if (uContact > 0.0) ct = mix(1.0, mix(contact(p, n, d, fract(noise + 0.5)), 1.0, fade), uContact);
  }
  gl_FragColor = vec4(ao, ct, d, 1.0);
}`;

/** Berkas matahari: blur radial masker langit (dari kedalaman) menuju posisi matahari di layar. */
export const SINAR_FRAGMENT = /* glsl */ `
uniform sampler2D tDepth;
uniform vec2 uSunUv;
uniform float uAspect;
uniform float uReach;
varying vec2 vUv;

void main() {
  vec2 step = (uSunUv - vUv) * (uReach / float(SAMPLES));
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec2 uv = vUv + step * noise;
  float sum = 0.0;
  float w = 1.0;
  float total = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    total += w;
    if (all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0))) && texture2D(tDepth, uv).x >= 0.99999) {
      vec2 q = (uv - uSunUv) * vec2(uAspect, 1.0);
      sum += w * exp(-dot(q, q) * 11.0);
    }
    w *= 0.955;
    uv += step;
  }
  gl_FragColor = vec4(vec3(sum / total), 1.0);
}`;
