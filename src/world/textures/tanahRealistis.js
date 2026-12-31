/**
 * Permukaan tanah mode realistis: albedo wajar (linear) dari noise dunia + detail set PBR dua skala, normal halus,
 * basah (gelap secukupnya + genangan licin). Sampel per piksel: 2 albedo + 1 normal. UV = posisi dunia (meter),
 * jadi tidak bergantung UV mesh. Dipasang lewat pasangRealistis (mati = material persis seperti semula).
 */
import { pasangRealistis } from './permukaanDetail.js';

/** Rata-rata linear albedo set (manifest) agar tekstur jadi pengali bernilai sekitar 1. */
const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const rata = (hex) => `vec3(${[16, 8, 0].map((s) => lin(((hex >> s) & 255) / 255).toFixed(4)).join(', ')})`;
const AVG = { asphalt: rata(0x787878), concrete: rata(0xb9b9b9), grass: rata(0x616d31) };

/** Detail dua skala (kedua diputar) relatif terhadap rata-rata: variabel `det` (vec3 sekitar 1). */
const detail = (avg, s1, s2) => /* glsl */ `
  vec2 p = vRW.xz;
  vec3 det1 = texture2D(tDetail, p / ${s1.toFixed(2)}).rgb / ${avg};
  vec3 det2 = texture2D(tDetail, mat2(0.8, -0.6, 0.6, 0.8) * p / ${s2.toFixed(2)} + 0.37).rgb / ${avg};
  float jauh = smoothstep(18.0, 90.0, length(vViewPosition));
  float makro = rVN(p / 23.0 + 3.0) * 0.6 + rVN(p / 7.3 + 11.0) * 0.4;
  float rona = rVN(p / 31.0 + 47.0) - 0.5;
`;

/** Noise genangan SAMA dengan pantulan ruang layar (core/postprocessing/pantulanShader.js) agar bentuknya berimpit. */
const NOISE_GENANG = /* glsl */ `
float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gVN(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

/** Genangan hanya di permukaan keras. */
const GENANG = /* glsl */ `
  genang = smoothstep(0.5, 0.72, gVN(p * 0.47) * 0.65 + gVN(p * 1.6 + 31.7) * 0.35) * smoothstep(0.1, 0.45, uBasah);
`;

const ASPAL = /* glsl */ `
  ${detail(AVG.asphalt, 2.3, 9.7)}
  float g = (det1.g - 1.0) * (1.0 - jauh * 0.6) * 0.75 + (det2.g - 1.0) * 0.55;
  alb = vec3(0.066, 0.064, 0.061) * max(1.0 + g, 0.35);
  alb *= 1.0 + (makro - 0.5) * 0.5;
  alb *= vec3(1.0 + rona * 0.1, 1.0, 1.0 - rona * 0.1);
  // kerikil terang halus
  alb += 0.045 * step(0.82, rVN(p * 31.0)) * (1.0 - smoothstep(4.0, 16.0, length(vViewPosition)));
  // tambalan persegi (aspal baru lebih gelap) dengan tepi sambungan
  vec2 sel = floor(p / vec2(11.0, 14.0));
  if (rHash(sel + 5.0) > 0.8) {
    vec2 c = (fract(p / vec2(11.0, 14.0)) - 0.5) * vec2(11.0, 14.0) - (vec2(rHash(sel + 1.0), rHash(sel + 2.0)) - 0.5) * 4.0;
    vec2 d = abs(c) - vec2(1.0 + rHash(sel + 3.0) * 2.0, 1.4 + rHash(sel + 4.0) * 2.6);
    float tepi = max(d.x, d.y) + (rVN(p * 3.0) - 0.5) * 0.12;
    alb *= mix(1.0, 0.7, 1.0 - smoothstep(-0.02, 0.02, tepi));
    alb *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.045, abs(tepi)));
  }
  // noda oli berkelompok
  float oli = smoothstep(0.66, 0.86, rVN(p / 0.9 + 31.0) * 0.65 + rVN(p / 0.27) * 0.35) * smoothstep(0.55, 0.75, rVN(p / 6.0 + 2.0));
  alb *= 1.0 - oli * 0.5;
  // retak rambut lurus-patah, hanya di petak tertentu
  float retak = abs(rVN(p / 1.9 + rVN(p * 2.0) * 0.35) - 0.5);
  alb *= 1.0 - (1.0 - smoothstep(0.004, 0.012, retak)) * smoothstep(0.62, 0.8, rVN(p / 8.0 + 77.0)) * 0.4 * (1.0 - jauh);
  kasar = 0.9 - oli * 0.3;
  ${GENANG}
`;

/** Paving beton bata 40x20 cm pola selang, nat gelap (anti-alias), pita hias tiap 6 m. */
const PAVING = /* glsl */ `
  ${detail(AVG.concrete, 1.7, 7.9)}
  vec2 b = p / vec2(0.4, 0.2);
  float baris = floor(b.y);
  b.x += 0.5 * mod(baris, 2.0);
  vec2 id = vec2(floor(b.x), baris);
  vec2 f = fract(b);
  vec2 jarak = min(f, 1.0 - f) * vec2(0.4, 0.2);
  float lebar = length(fwidth(p));
  float tepi = min(jarak.x, jarak.y);
  float nat = 1.0 - smoothstep(0.004, 0.004 + max(lebar, 0.004), tepi);
  float luruh = smoothstep(0.03, 0.14, lebar);
  float h = rHash(id);
  vec3 bata = mix(vec3(0.27, 0.245, 0.21), vec3(0.235, 0.225, 0.21), rHash(id + 13.0));
  bata *= 0.8 + h * 0.4;
  bata = mix(bata, bata * vec3(1.16, 0.9, 0.78), step(0.86, rHash(id + 29.0)));
  vec2 pita = abs(fract(p / 6.0 + 0.5) - 0.5) * 6.0;
  float diPita = 1.0 - smoothstep(0.2, 0.2 + max(lebar, 0.01), min(pita.x, pita.y));
  bata *= mix(1.0, 0.62, diPita);
  bata = mix(bata, vec3(0.245, 0.226, 0.2) * mix(1.0, 0.62, diPita), luruh);
  alb = mix(bata, bata * 0.42, mix(nat, 0.07, luruh));
  alb *= 1.0 + (det1.g - 1.0) * 0.5 * (1.0 - jauh) + (det2.g - 1.0) * 0.6;
  alb *= 1.0 + (makro - 0.5) * 0.3;
  alb *= vec3(1.0 + rona * 0.1, 1.0, 1.0 - rona * 0.12);
  float noda = smoothstep(0.6, 0.82, rVN(p / 1.4 + 51.0) * 0.6 + rVN(p / 0.35) * 0.4);
  alb *= 1.0 - noda * 0.22;
  // bibir bata miring ke nat (hanya dekat)
  vec2 arah = sign(f - 0.5) * (1.0 - smoothstep(vec2(0.004), vec2(0.018), jarak));
  miring = arah * 0.45 * (1.0 - smoothstep(0.004, 0.02, lebar)) + (vec2(rHash(id + 3.0), rHash(id + 7.0)) - 0.5) * 0.07;
  kasar = 0.85 + nat * 0.1 - noda * 0.12;
  ${GENANG}
`;

/** Beton cor: pelat bersambungan, awan noda. BASE/petak diisi per jenis. */
const beton = (warna, petak) => /* glsl */ `
  ${detail(AVG.concrete, 2.2, 9.1)}
  alb = ${warna} * (1.0 + (det1.g - 1.0) * 0.55 * (1.0 - jauh) + (det2.g - 1.0) * 0.8);
  alb *= 1.0 + (makro - 0.5) * 0.4;
  alb *= vec3(1.0 + rona * 0.09, 1.0, 1.0 - rona * 0.11);
  float lebar = length(fwidth(p));
  vec2 s = abs(fract(p / ${petak} + 0.5) - 0.5) * ${petak};
  float sambung = 1.0 - smoothstep(0.008, 0.008 + max(lebar, 0.006), min(s.x, s.y));
  alb *= 1.0 - sambung * 0.45 * (1.0 - smoothstep(0.05, 0.25, lebar));
  alb *= 0.93 + rHash(floor(p / ${petak})) * 0.13;
  float noda = smoothstep(0.55, 0.85, rVN(p / 1.1 + 5.0) * 0.6 + rVN(p / 0.3) * 0.4);
  alb *= 1.0 - noda * 0.2;
  kasar = 0.86;
  ${GENANG}
`;

/** Rumput: hijau alami bercampur kekuningan & tanah lewat noise dunia. */
const RUMPUT = /* glsl */ `
  ${detail(AVG.grass, 1.4, 6.3)}
  float kering = smoothstep(0.45, 0.78, rVN(p / 13.0 + 8.0) * 0.6 + rVN(p / 3.1) * 0.4);
  float botak = smoothstep(0.7, 0.86, rVN(p / 4.6 + 29.0) * 0.6 + rVN(p / 1.2 + 4.0) * 0.4);
  alb = mix(vec3(0.095, 0.172, 0.04), vec3(0.165, 0.195, 0.055), kering * 0.75);
  alb = mix(alb, vec3(0.19, 0.135, 0.075), botak * 0.8);
  vec3 det = mix(det1, vec3(1.0), jauh * 0.5) * mix(vec3(1.0), det2, 0.8);
  alb *= clamp(mix(vec3(1.0), det, 0.85), 0.3, 2.0);
  alb *= 1.0 + (makro - 0.5) * 0.45;
  alb *= vec3(1.0 + rona * 0.22, 1.0, 1.0 - rona * 0.2);
  kasar = 0.95;
`;

/** Lapangan bola (koordinat lokal stadion = vRO, pusat lapangan di 0): garis potong + aus gawang & tengah. */
const LAPANGAN = /* glsl */ `
  ${detail(AVG.grass, 1.1, 5.3)}
  vec2 q = vRO.xz;
  float t = (q.y + 52.5) / 7.5;
  float aa = fwidth(t);
  float garis = smoothstep(-aa, aa, abs(fract(t * 0.5) - 0.5) - 0.25);
  float melintang = smoothstep(-0.08, 0.08, abs(fract((q.x + 34.0) / 13.6) - 0.5) - 0.25);
  alb = vec3(0.075, 0.175, 0.033) * mix(0.82, 1.18, garis) * mix(0.96, 1.04, melintang);
  vec3 det = mix(det1, vec3(1.0), jauh * 0.6) * mix(vec3(1.0), det2, 0.5);
  alb *= clamp(mix(vec3(1.0), det, 0.7), 0.4, 1.8);
  alb *= 1.0 + (makro - 0.5) * 0.22;
  alb *= vec3(1.0 + rona * 0.18, 1.0, 1.0 - rona * 0.15);
  vec2 gw = vec2(q.x, abs(q.y) - 50.5);
  float aus = 1.0 - smoothstep(0.35, 1.0, length(gw / vec2(6.5, 4.0)) + (rVN(p / 0.9) - 0.5) * 0.7);
  aus = max(aus, (1.0 - smoothstep(0.2, 1.0, length(q / 4.0) + (rVN(p / 0.6) - 0.5) * 0.8)) * 0.5);
  alb = mix(alb, vec3(0.21, 0.16, 0.085) * det1.g, aus * smoothstep(0.25, 0.7, rVN(p / 0.45 + 9.0)) * 0.85);
  kasar = 0.93;
`;

/** Tartan lintasan: butiran karet dan jalur aus. */
const TARTAN = /* glsl */ `
  vec2 p = vRW.xz;
  float jarakKam = length(vViewPosition);
  float butir = rVN(p * 24.0) - 0.5;
  float makro = rVN(p / 9.0 + 3.0) * 0.6 + rVN(p / 2.7 + 11.0) * 0.4;
  alb = vec3(0.37, 0.095, 0.052) * (1.0 + butir * 0.7 * (1.0 - smoothstep(5.0, 22.0, jarakKam)));
  alb *= 0.82 + makro * 0.36;
  alb = mix(alb, vec3(dot(alb, vec3(0.33))), smoothstep(0.55, 0.85, rVN(p / 4.0 + 33.0)) * 0.3);
  kasar = 0.88;
  ${GENANG}
`;

/** Marka cat: tidak putih murni, aus oleh ban & injakan. */
const MARKA = /* glsl */ `
  vec2 p = vRW.xz;
  float aus = smoothstep(0.42, 0.8, rVN(p / 0.9) * 0.55 + rVN(p / 0.17) * 0.45);
  alb = mix(vec3(0.56, 0.55, 0.5), vec3(0.17, 0.165, 0.155), aus * 0.75) * (0.85 + rVN(p / 5.0) * 0.25);
  alb *= 1.0 - uBasah * 0.35;
`;

const BATA_MERAH = /* glsl */ `
  ${detail(AVG.asphalt, 1.9, 8.3)}
  alb = vec3(0.3, 0.115, 0.072) * max(1.0 + (det1.g - 1.0) * 0.5 * (1.0 - jauh) + (det2.g - 1.0) * 0.5, 0.4);
  alb *= 0.8 + makro * 0.4;
  alb = mix(alb, vec3(0.16, 0.14, 0.12), smoothstep(0.6, 0.85, rVN(p / 2.1 + 61.0)) * 0.5);
  kasar = 0.9;
  ${GENANG}
`;

const JENIS = Object.freeze({
  aspal: { glsl: ASPAL, tex: 'asphalt', kuat: 0.35 },
  paving: { glsl: PAVING, tex: 'concrete', kuat: 0.3 },
  trotoar: { glsl: beton('vec3(0.27, 0.255, 0.228)', '1.25'), tex: 'concrete', kuat: 0.5 },
  beton: { glsl: beton('vec3(0.19, 0.182, 0.165)', '3.0'), tex: 'concrete', kuat: 0.5 },
  kerb: { glsl: beton('vec3(0.36, 0.345, 0.31)', '1.0'), tex: 'concrete', kuat: 0.4 },
  rumput: { glsl: RUMPUT, tex: 'grass', kuat: 0.7, basahRata: true },
  lapangan: { glsl: LAPANGAN, tex: 'grass', kuat: 0.6, basahRata: true },
  tartan: { glsl: TARTAN },
  marka: { glsl: MARKA, polos: true },
  bataMerah: { glsl: BATA_MERAH, tex: 'asphalt' },
});

/** Ganti albedo/normal/roughness; `alb`, `kasar`, `genang`, `miring` diisi blok per jenis. */
export function ubahTanah(frag, jenis) {
  const j = JENIS[jenis];
  const blok = `float genang = 0.0; float kasar = 0.9; vec2 miring = vec2(0.0); vec3 alb;
{
${j.glsl}
}
diffuseColor.rgb = alb;`;
  if (j.polos) return frag.replace('#include <map_fragment>', blok);
  const basah = `diffuseColor.rgb *= mix(1.0, mix(${j.basahRata ? '0.8, 0.8' : '0.65, 0.57'}, genang), uBasah);`;
  const normal = j.kuat
    ? `{ vec2 nx = (texture2D(tNormal, vRW.xz / 2.0).xy * 2.0 - 1.0) * ${j.kuat.toFixed(2)};
  nx = (nx * (1.0 - smoothstep(14.0, 40.0, length(vViewPosition))) + miring) * (1.0 - genang * 0.95);
  normal = normalize(normal + (viewMatrix * vec4(nx.x, 0.0, nx.y, 0.0)).xyz); }`
    : '';
  return frag
    .replace('#include <map_fragment>', `${blok}\n${basah}`)
    .replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix(kasar, ${j.basahRata ? '0.6' : 'mix(0.42, 0.18, genang)'}, uBasah);`)
    .replace('#include <normal_fragment_maps>', normal)
    .replace('#include <aomap_fragment>', '');
}

/** Pasang tampilan realistis jenis `jenis` pada material tanah; mengembalikan material yang sama. */
export function realistisTanah(mat, jenis) {
  const j = JENIS[jenis];
  if (!j) throw new Error(`jenis tanah tak dikenal: ${jenis}`);
  return pasangRealistis(mat, `tanah:${jenis}`, {
    peta: {
      ...(j.tex ? { tDetail: [j.tex, 'albedo'] } : {}),
      ...(j.kuat ? { tNormal: [j.tex === 'grass' ? 'grass' : j.tex, 'normal'] } : {}),
    },
    ubah: (f) => ubahTanah(f.replace('void main() {', `${NOISE_GENANG}void main() {`), jenis),
  });
}
