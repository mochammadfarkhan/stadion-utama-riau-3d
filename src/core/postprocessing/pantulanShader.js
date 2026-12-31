/**
 * Pantulan lantai basah (SSR) setengah resolusi. Hanya permukaan menghadap ke atas & dekat; genangan dari noise dunia
 * (tajam), sisanya lembap (samar, diburamkan di komposit). Keluaran: rgb = warna pantulan, a = bobot campuran.
 */
import { KEDALAMAN } from './pascaShader.js';

export const PANTULAN_FRAGMENT = /* glsl */ `
${KEDALAMAN}
uniform sampler2D tDiffuse;
uniform mat4 uCamWorld;     // view → dunia
uniform float uWet;
uniform float uTime;
uniform float uMaxDist;
uniform vec3 uSkyColor;     // cadangan bila sinar tidak kena apa pun

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

// Riak tetesan: satu cincin melebar per sel 0,7 m; mengembalikan kemiringan (x, z).
vec2 ripple(vec2 xz) {
  vec2 cell = floor(xz / 0.7);
  float h = hash(cell);
  vec2 c = (cell + 0.3 + 0.4 * vec2(h, hash(cell + 7.3))) * 0.7;
  float age = fract(uTime * (0.9 + 0.5 * h) + h * 9.0);
  vec2 q = xz - c;
  float r = length(q);
  float x = (r - age * 0.3) * 38.0;
  float wave = sin(x) * exp(-x * x * 0.12) * (1.0 - age);
  return q / max(r, 1e-3) * wave;
}

void main() {
  gl_FragColor = vec4(0.0);
  float raw = rawDepth(vUv);
  if (raw >= SKY) return;
  float d = linDepth(raw);
  if (d > uMaxDist) return;
  vec3 p = viewFrom(vUv, d);
  // Dua normal (tetangga atas/bawah layar), pakai yang paling menghadap ke atas: sambungan dua lapisan tanah yang beda
  // beberapa cm dan baris tepi layar tidak menjadi garis kering.
  vec2 px = 1.0 / uResolution;
  vec3 l = viewAt(vUv - vec2(px.x, 0.0));
  vec3 rt = viewAt(vUv + vec2(px.x, 0.0));
  vec3 dx = abs(rt.z - p.z) < abs(p.z - l.z) ? rt - p : p - l;
  vec3 na = cross(dx, viewAt(vUv + vec2(0.0, px.y)) - p);
  vec3 nb = cross(dx, p - viewAt(vUv - vec2(0.0, px.y)));
  vec3 upV = vec3(uCamWorld[0].y, uCamWorld[1].y, uCamWorld[2].y); // sumbu atas dunia di ruang view
  float up = smoothstep(0.9, 0.97, max(dot(na, upV) / max(length(na), 1e-9), dot(nb, upV) / max(length(nb), 1e-9)));
  if (up <= 0.0) return;

  vec3 base = texture2D(tDiffuse, vUv).rgb;
  float green = smoothstep(1.04, 1.3, base.g / (max(base.r, base.b) + 1e-4)); // rumput: redam
  vec3 world = (uCamWorld * vec4(p, 1.0)).xyz;
  float n1 = vnoise(world.xz * 0.47) * 0.65 + vnoise(world.xz * 1.6 + 31.7) * 0.35;
  float puddle = smoothstep(0.5, 0.72, n1 + 0.05 * (uWet - 1.0));

  // Normal basah: datar di genangan (+ riak), berbutir di area lembap.
  float near = 1.0 - smoothstep(9.0, 24.0, d);
  vec2 slope = ripple(world.xz) * 0.07 * near * puddle;
  slope += (vec2(vnoise(world.xz * 3.1 + uTime * 0.35), vnoise(world.xz * 3.1 + 19.0 - uTime * 0.3)) - 0.5)
    * mix(0.04, 0.008, puddle) * (1.0 - smoothstep(7.0, 26.0, d));
  vec3 wn = normalize(vec3(slope.x, 1.0, slope.y));
  vec3 n = normalize(transpose(mat3(uCamWorld)) * wn);

  vec3 v = normalize(p);
  vec3 r = reflect(v, n);
  float fres = 0.03 + 0.97 * pow(1.0 - clamp(dot(-v, n), 0.0, 1.0), 4.0);
  float weight = mix(0.035 + fres * 0.34, 0.2 + fres * 1.1, puddle);
  weight = min(weight, 0.72) * uWet * up * (1.0 - 0.92 * green) * (1.0 - smoothstep(uMaxDist * 0.65, uMaxDist, d));
  if (weight <= 0.004) return;

  // March di ruang layar (1/kedalaman linear terhadap langkah layar); rapat di dekat asal.
  float len = 600.0;
  if (p.z + r.z * len > -uNear * 2.0) len = (-uNear * 2.0 - p.z) / r.z;
  vec3 q = p + r * len;
  vec2 uv0 = vUv;
  vec2 uv1 = toUv(q);
  float k0 = 1.0 / d;
  float k1 = 1.0 / -q.z;
  vec2 delta = uv1 - uv0;
  float clip = 1.0;
  if (delta.x != 0.0) clip = min(clip, ((delta.x > 0.0 ? 1.0 : 0.0) - uv0.x) / delta.x);
  if (delta.y != 0.0) clip = min(clip, ((delta.y > 0.0 ? 1.0 : 0.0) - uv0.y) / delta.y);

  float noise = ign(gl_FragCoord.xy);
  float prev = 0.0;
  bool wasFront = true;
  float hit = -1.0;
  for (int i = 1; i <= STEPS; i++) {
    float s = (float(i) - 0.3 * noise) / float(STEPS);
    s = clip * mix(s, s * s, 0.45);
    vec2 uv = uv0 + delta * s;
    float rd = 1.0 / mix(k0, k1, s);
    bool front = rd <= linDepth(rawDepth(uv)) + 0.02;
    if (!front && wasFront) {
      float lo = prev;
      float hi = s;
      for (int j = 0; j < REFINE; j++) {
        float mid = 0.5 * (lo + hi);
        if (1.0 / mix(k0, k1, mid) <= linDepth(rawDepth(uv0 + delta * mid)) + 0.02) lo = mid; else hi = mid;
      }
      float sd = linDepth(rawDepth(uv0 + delta * hi));
      if (1.0 / mix(k0, k1, hi) - sd < 0.4 + 0.05 * sd) { hit = hi; break; } // lewat di belakang benda: teruskan
    }
    wasFront = front;
    prev = s;
  }

  // Cadangan: langit/kabut; bila arah pantulan masih di layar dan di sana langit, ambil langit asli (awan ikut terpantul).
  vec3 refl = uSkyColor;
  if (r.z < 0.0) {
    vec2 far = toUv(r * 2000.0);
    if (all(greaterThan(far, vec2(0.0))) && all(lessThan(far, vec2(1.0))) && rawDepth(far) >= SKY) {
      refl = texture2D(tDiffuse, far).rgb;
    }
  }
  if (hit >= 0.0) {
    vec2 uv = uv0 + delta * hit;
    vec2 edge = smoothstep(vec2(0.0), vec2(0.06), uv) * smoothstep(vec2(0.0), vec2(0.06), 1.0 - uv);
    refl = mix(refl, texture2D(tDiffuse, uv).rgb, edge.x * edge.y);
  }
  gl_FragColor = vec4(min(refl, vec3(6.0)), weight);
}`;
