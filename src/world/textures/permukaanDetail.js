/**
 * Tambalan shader "mode realistis" yang dipasang/dilepas saat jalan: hanya saat styleState.realistis; saat mati
 * onBeforeCompile & kunci program kembali persis (program lama dipakai lagi). Tidak mengubah map/warna/roughness
 * material, hanya shader, jadi mesh gabungan & draw call tetap. Juga memuat detail permukaan bangunan stadion.
 */
import { currentScope, withScope } from '../../engine/ResourceScope.js';
import { onStyleState } from '../../engine/styleState.js';
import { loadPbr } from './pbr.js';

/** Intensitas basah 0..1 (ditulis Weather.wet), dibaca semua permukaan bertambal. */
export const uBasah = { value: 0 };

export const NOISE_GLSL = /* glsl */ `
float rHash(vec2 p) { p = mod(p, 289.0); return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float rVN(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(rHash(i), rHash(i + vec2(1.0, 0.0)), f.x), mix(rHash(i + vec2(0.0, 1.0)), rHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

const VERT_DECL = 'varying vec3 vRW;\nvarying vec3 vRO;\n';
const VERT_BODY = /* glsl */ `
{
  vec4 rp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  rp = instanceMatrix * rp;
#endif
  vRO = rp.xyz;
  vRW = (modelMatrix * rp).xyz;
}
`;
/** Hanya untuk material berlampu (MeshBasic tidak punya objectNormal). */
const NORM_BODY = /* glsl */ `
{
  vec3 rn = objectNormal;
#ifdef USE_INSTANCING
  rn = mat3(instanceMatrix) * rn;
#endif
  vRN = normalize(mat3(modelMatrix) * rn);
}
`;

const PASANG = new WeakSet();

/**
 * @param {import('three').Material} mat
 * @param {string} key kunci program tambahan
 * @param {{normal?: boolean, peta?: Record<string, [string, 'albedo'|'normal']>,
 *   uniforms?: object, ubah: (frag: string) => string}} opts peta: uniform -> [nama set PBR, jenis], dimuat malas
 */
export function pasangRealistis(mat, key, { normal = false, peta = {}, uniforms = {}, ubah }) {
  if (PASANG.has(mat)) return mat;
  PASANG.add(mat);
  const scope = currentScope();
  let lama = null;
  // Kunci baru tiap pemasangan: three melewati onBeforeCompile bila kunci sudah ada di cache material, sehingga
  // uniform tambalan (tDetail/tNormal) tidak terikat sesudah mati -> nyala lagi (permukaan jadi putih).
  let ke = 0;
  const pasang = () => {
    const obc = Object.hasOwn(mat, 'onBeforeCompile') ? mat.onBeforeCompile : null;
    const kunci = Object.hasOwn(mat, 'customProgramCacheKey') ? mat.customProgramCacheKey : null;
    lama = { obc, kunci };
    const n = (ke += 1);
    const tex = {};
    withScope(scope, () => {
      for (const [u, [nama, jenis]] of Object.entries(peta)) {
        const set = loadPbr(nama, { kinds: [jenis] });
        tex[u] = { value: jenis === 'albedo' ? set.map : set.normalMap };
      }
    });
    mat.onBeforeCompile = (shader, renderer) => {
      obc?.call(mat, shader, renderer);
      Object.assign(shader.uniforms, tex, uniforms, { uBasah });
      const nDecl = normal ? 'varying vec3 vRN;\n' : '';
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERT_DECL}${nDecl}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${VERT_BODY}${normal ? NORM_BODY : ''}`);
      const sampler = Object.keys(peta).map((u) => `uniform sampler2D ${u};`).join('\n');
      shader.fragmentShader = ubah(shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${VERT_DECL}${nDecl}uniform float uBasah;\n${sampler}\n${NOISE_GLSL}`));
    };
    mat.customProgramCacheKey = () => `${kunci ? kunci.call(mat) : obc ? obc.toString() : ''}|real:${key}:${n}`;
    mat.userData.realistisAktif = true;
    mat.needsUpdate = true;
  };
  const lepas = () => {
    if (!lama) return;
    if (lama.obc) mat.onBeforeCompile = lama.obc; else delete mat.onBeforeCompile;
    if (lama.kunci) mat.customProgramCacheKey = lama.kunci; else delete mat.customProgramCacheKey;
    lama = null;
    mat.userData.realistisAktif = false;
    mat.needsUpdate = true;
  };
  const cabut = onStyleState((s) => {
    if (s.realistis === Boolean(lama)) return;
    if (s.realistis) pasang(); else lepas();
  });
  const buang = () => {
    cabut();
    lepas();
    PASANG.delete(mat);
    mat.removeEventListener('dispose', buang);
  };
  mat.addEventListener('dispose', buang);
  return mat;
}

/** Beton/ACP: bercak, butir, garis cetakan, bekas air vertikal, kotor & AO di pangkal. */
const DINDING = /* glsl */ `
#include <map_fragment>
{
  vec3 n = abs(vRN);
  float datar = step(0.7, n.y);
  vec2 q = mix(vec2(n.x > n.z ? vRW.z : vRW.x, vRW.y), vRW.xz, datar);
  float besar = rVN(q / 3.7) * 0.6 + rVN(q / 1.1 + 7.0) * 0.4;
  float butir = rVN(q * 14.0);
  float pudar = 1.0 - smoothstep(12.0, 45.0, length(vViewPosition));
  float k = 1.0 + (besar - 0.5) * 0.26 + (butir - 0.5) * 0.14 * pudar;
  float tegak = 1.0 - datar;
  float alur = smoothstep(0.55, 0.85, rVN(vec2(q.x * 2.6, q.y * 0.12))) * smoothstep(0.25, 0.75, rVN(vec2(q.x * 0.45, q.y * 0.4 + 3.0)));
  k *= 1.0 - alur * 0.2 * tegak;
  float sambung = 1.0 - smoothstep(0.0, 0.03, abs(fract(vRW.y / 1.25) - 0.5) * 1.25);
  k *= 1.0 - sambung * 0.16 * tegak * pudar;
  diffuseColor.rgb *= k;
  float kotor = smoothstep(1.7, 0.0, vRW.y + (rVN(q * 1.7) - 0.5) * 0.9) * tegak;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.68, 0.62, 0.53), kotor * 0.75);
  diffuseColor.rgb *= mix(1.0, mix(0.68, 1.0, smoothstep(0.0, 0.8, vRW.y)), tegak);
  diffuseColor.rgb *= 1.0 - uBasah * mix(0.18, 0.1, datar);
}
`;

/** Bilah kayu/ACP: tiap bilah beda nada + serat memanjang. */
const BILAH = /* glsl */ `
#include <map_fragment>
{
  float alongX = vRW.x + vRW.z;
  float panel = rHash(vec2(floor(alongX / 3.0), floor(vRW.y * 2.2)));
  float serat = rVN(vec2(alongX * 1.3, vRW.y * 38.0));
  float cuaca = rVN(vec2(alongX / 14.0, vRW.y / 5.0));
  diffuseColor.rgb *= 0.8 + panel * 0.32 + (serat - 0.5) * 0.22;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.33))), smoothstep(0.5, 0.85, cuaca) * 0.4);
}
`;

/** Batu/beton cor tugu: seperti dinding + sisi atas berpelat batu 1,2 m bernada beda dan berbintik. */
const BATU = /* glsl */ `${DINDING}
{
  float atas = step(0.7, abs(vRN.y));
  vec2 p = vRW.xz;
  float lebar = length(fwidth(p));
  vec2 s = abs(fract(p / 1.2 + 0.5) - 0.5) * 1.2;
  float nat = (1.0 - smoothstep(0.008, 0.008 + max(lebar, 0.006), min(s.x, s.y))) * (1.0 - smoothstep(0.05, 0.3, lebar));
  float pelat = 0.82 + rHash(floor(p / 1.2)) * 0.26;
  float bintik = (rVN(p * 23.0) - 0.5) * 0.3 * (1.0 - smoothstep(0.02, 0.09, lebar)) + (rVN(p * 2.3) - 0.5) * 0.22;
  diffuseColor.rgb *= mix(1.0, (pelat + bintik) * (1.0 - nat * 0.4), atas);
}
`;

const JENIS = Object.freeze({ dinding: DINDING, bilah: BILAH, batu: BATU });

/** Detail bangunan stadion; mengembalikan material yang sama agar bisa dipakai langsung saat membuat mesh. */
export function detailBangunan(mat, jenis = 'dinding') {
  return pasangRealistis(mat, `bangunan:${jenis}`, {
    normal: true,
    ubah: (f) => f.replace('#include <map_fragment>', JENIS[jenis]),
  });
}
