/**
 * Permukaan ruang sekre "dipakai" (R29 Jalur B3) lewat onBeforeCompile ringan — tanpa tekstur baru (0 MB GPU):
 * - plester: noda lembap naik dari lantai (pita bergelombang ±0,1–0,45 m, keabu-hijauan), bekas tangan kusam di
 *   sekitar saklar, belang halus berfrekuensi rendah;
 * - keramik: roughness per ubin (60 cm) bervariasi + kusam di jalur lalu-lalang pintu → pantulan env tidak seragam;
 *   nat ubin kusam (memutus pantulan lantai, pantulan.js);
 * - plafon: bercak rembesan kekuningan bercincin + (opsional) noda bocor di atas genangan lantai (genangan.js).
 * Noise nilai 3D murah (hash) di koordinat dunia; satu varying. Matriks model mesh statis sekre = identitas.
 */
import { DOOR } from './data.js';

const NOISE = /* glsl */`
varying vec3 vSekreW;
float sekreHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float sekreNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(sekreHash(i), sekreHash(i + vec3(1, 0, 0)), f.x), mix(sekreHash(i + vec3(0, 1, 0)), sekreHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(sekreHash(i + vec3(0, 0, 1)), sekreHash(i + vec3(1, 0, 1)), f.x), mix(sekreHash(i + vec3(0, 1, 1)), sekreHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float sekreFbm(vec3 x) { return 0.6 * sekreNoise(x) + 0.3 * sekreNoise(x * 2.03) + 0.1 * sekreNoise(x * 4.1); }
`;

const FRAG = {
  plester: /* glsl */`
  {
    float n = sekreFbm(vSekreW * 1.7);
    float tepi = 0.22 + 0.35 * sekreFbm(vSekreW * vec3(2.2, 0.0, 2.2) + 3.0);
    float lembap = 1.0 - smoothstep(tepi - 0.06, tepi + 0.05, vSekreW.y);
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.6, 0.62, 0.54), lembap * (0.55 + 0.45 * n));
    vec2 dS = (vSekreW.xy - SAKLAR.xy) / vec2(0.32, 0.4);
    float tangan = (1.0 - smoothstep(0.35, 1.0, length(dS))) * smoothstep(0.25, 0.7, sekreNoise(vSekreW * 9.0)) * step(abs(vSekreW.z - SAKLAR.z), 0.2);
    diffuseColor.rgb *= 1.0 - 0.3 * tangan;
    diffuseColor.rgb *= 0.9 + 0.2 * n;
  }`,
  keramik: /* glsl */`
  {
    vec3 ubin = floor(vSekreW / 0.6);
    float r = sekreHash(ubin + 7.0);
    float jalur = 1.0 - smoothstep(0.6, 1.6, abs(vSekreW.x - PINTU_X)) ;
    jalur *= 1.0 - smoothstep(-3.0, 0.5, vSekreW.z);
    roughnessFactor = clamp(roughnessFactor + 0.22 * r * r + 0.22 * jalur * sekreNoise(vSekreW * 3.0) + 0.05 * sekreNoise(vSekreW * 11.0), 0.04, 1.0);
    diffuseColor.rgb *= 1.0 - 0.06 * jalur;
    // nat (lebar ±7 mm di batas ubin 60 cm) kusam: memutus pantulan lantai di garis nat; meredup bila < 1 piksel (tanpa kerlip)
    vec2 jarakNat = abs(fract(vSekreW.xz / 0.6 + 0.5) - 0.5) * 0.6;
    float px = max(fwidth(vSekreW.x), fwidth(vSekreW.z)) + 1e-4;
    float nat = (1.0 - smoothstep(0.0035 - 0.5 * px, 0.0040 + 0.5 * px, min(jarakNat.x, jarakNat.y))) * clamp(0.007 / px, 0.0, 1.0);
    roughnessFactor = mix(roughnessFactor, 0.92, nat);
  }`,
  plafon: /* glsl */`
  {
    float b = sekreFbm(vSekreW * 0.9 + 11.0);
    float bercak = smoothstep(0.62, 0.7, b);
    float cincin = smoothstep(0.69, 0.71, b) - smoothstep(0.71, 0.74, b);
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.82, 0.74, 0.56), bercak * 0.8) * (1.0 - 0.25 * cincin);
  }
  #ifdef BOCOR
  {
    // noda bocor atap di atas genangan lantai: piringan coklat bertepi tak beraturan + cincin gelap di batasnya
    float jr = length(vSekreW.xz - BOCOR) * (0.85 + 0.3 * sekreNoise(vSekreW * 5.0));
    float piring = 1.0 - smoothstep(0.12, 0.42, jr);
    float tepi = smoothstep(0.3, 0.4, jr) * (1.0 - smoothstep(0.4, 0.5, jr));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.58, 0.45, 0.3), piring * 0.65);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.33, 0.22), tepi * 0.5);
  }
  #endif`,
};

const fmt = (v) => (Number.isInteger(v) ? `${v}.0` : String(v));

/**
 * @param {import('three').MeshStandardMaterial} mat
 * @param {'plester'|'keramik'|'plafon'} jenis
 * @param {{saklar?:number[], bocor?:number[]|null}} [o] posisi saklar ruang (S27); bocor = [x, z] noda bocor plafon
 */
export function pakaiPermukaan(mat, jenis, { saklar = [-1.05, 1.35, -2.99], bocor = null } = {}) {
  const defs = `#define SAKLAR vec3(${saklar.map(fmt).join(', ')})\n#define PINTU_X ${fmt((DOOR.x0 + DOOR.x1) / 2)}\n`
    + (bocor ? `#define BOCOR vec2(${bocor.map(fmt).join(', ')})\n` : '');
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSekreW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSekreW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    const after = jenis === 'keramik' ? '#include <roughnessmap_fragment>' : '#include <map_fragment>';
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${defs}${NOISE}`)
      .replace(after, `${after}\n${FRAG[jenis]}`);
  };
  mat.customProgramCacheKey = () => `sekre-permukaan-${jenis}${bocor ? '-bocor' : ''}`;
  mat.needsUpdate = true;
  return mat;
}
