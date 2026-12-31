/**
 * Keadaan gaya grafis bersama (pub/sub kecil, tanpa three): gaya, faktor LOD, faktor tile, pengali kepadatan, batas pixel ratio.
 * `realistis` = tampilan (langit, cahaya, material); `realistisBerat` = efek mahal di atasnya (rumput lebat, pohon daun, pasca-proses).
 * Auto-turun hanya melepas yang berat: mengganti material berarti kompilasi ulang shader (terukur beku 4,3 dtk).
 * Konsumen LOD membaca `styleState.lod` tiap evaluasi; styleManager menulis saat gaya/kamera berubah.
 */
const state = { style: 'asli', angled: false, lod: 1, tileLoad: 1, tileLod0: 1, density: 1, pixelCap: Infinity, terrainQuality: 'tinggi', leafCards: false, realistis: false, realistisBerat: false };
const listeners = new Set();

export const styleState = state;

/**
 * Dengar perubahan keadaan gaya (mis. `s.realistis` menyala/mati); `fn` langsung dipanggil sekali dengan keadaan sekarang.
 * @param {(s: typeof state) => void} fn
 * @returns {() => void} pencabut
 */
export function onStyleState(fn) {
  listeners.add(fn);
  fn(state);
  return () => listeners.delete(fn);
}

/** Terapkan perubahan (objek sebagian); mengembalikan true bila ada yang berubah. */
export function setStyleState(patch) {
  let changed = false;
  for (const [k, v] of Object.entries(patch)) {
    if (k in state && state[k] !== v) { state[k] = v; changed = true; }
  }
  if (changed) listeners.forEach((fn) => fn(state));
  return changed;
}

/** Faktor turunan murni dari gaya + mode kamera (dites). */
export function deriveStyleFactors(style, angled, sv) {
  const saving = angled && style !== 'asli';
  return {
    lod: saving ? sv.lodScale : 1,
    tileLoad: saving ? sv.tileLoadScale : 1,
    tileLod0: saving ? sv.tileLod0Scale : 1,
    density: saving ? sv.densityScale : 1,
    pixelCap: style !== 'asli' ? sv.pixelRatioCap : Infinity,
  };
}
