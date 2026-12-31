/**
 * Atlas daun untuk pohonDaun: mip dibuat sendiri dengan cakupan alpha dijaga (alpha-test tidak menipis di jarak jauh), warna
 * daun diresapkan ke texel tembus pandang (tanpa halo), dan tambalan putih buram di pojok untuk geometri tanpa tekstur.
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace } from 'three';

export const ALPHA_CUT = 0.45;
const PATCH = 40;

/** Fraksi texel (RGBA) dengan alpha×scale melewati ambang. Murni. */
export function coverage(data, scale = 1, cut = ALPHA_CUT) {
  let n = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] * scale >= cut * 255) n += 1;
  return n / (data.length / 4);
}

/** Skala alpha (bisection) agar cakupan mip = cakupan asli. Murni. */
export function coverageScale(data, target, cut = ALPHA_CUT) {
  let lo = 0.25;
  let hi = 6;
  for (let i = 0; i < 12; i += 1) {
    const mid = (lo + hi) / 2;
    if (coverage(data, mid, cut) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Perkecil setengah; warna dirata-ratakan berbobot alpha. Murni. */
export function downsample(data, size) {
  const half = size >> 1;
  const out = new Uint8Array(half * half * 4);
  for (let y = 0; y < half; y += 1) {
    for (let x = 0; x < half; x += 1) {
      let r = 0; let g = 0; let b = 0; let a = 0; let w = 0;
      for (let k = 0; k < 4; k += 1) {
        const i = ((2 * y + (k >> 1)) * size + 2 * x + (k & 1)) * 4;
        const wa = data[i + 3] + 0.01;
        r += data[i] * wa; g += data[i + 1] * wa; b += data[i + 2] * wa; a += data[i + 3]; w += wa;
      }
      const o = (y * half + x) * 4;
      out[o] = r / w; out[o + 1] = g / w; out[o + 2] = b / w; out[o + 3] = a / 4;
    }
  }
  return out;
}

/** Siapkan level 0 (warna resapan + tambalan) lalu seluruh rantai mip. */
export function buildMips(data, size) {
  let r = 0; let g = 0; let b = 0; let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 200) { r += data[i]; g += data[i + 1]; b += data[i + 2]; n += 1; }
  }
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 24 && n) { data[i] = r / n; data[i + 1] = g / n; data[i + 2] = b / n; }
  }
  for (let y = 0; y < Math.min(PATCH, size); y += 1) {
    data.fill(255, y * size * 4, (y * size + Math.min(PATCH, size)) * 4);
  }
  const target = coverage(data);
  const mips = [{ data, width: size, height: size }];
  let cur = data;
  for (let s = size; s > 1; s >>= 1) {
    cur = downsample(cur, s);
    const w = s >> 1;
    const k = w >= 8 ? coverageScale(cur, target) : 1;
    const level = cur.slice();
    for (let i = 3; i < level.length; i += 4) level[i] = Math.min(255, level[i] * k);
    mips.push({ data: level, width: w, height: w });
  }
  return mips;
}

/** Muat atlas → DataTexture ber-mip; resolve null bila gagal (mis. di luar browser). */
export async function loadLeafAtlas(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const size = img.width;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const mips = buildMips(new Uint8Array(ctx.getImageData(0, 0, size, size).data.buffer), size);
  const tex = new DataTexture(mips[0].data, size, size);
  tex.mipmaps = mips;
  tex.generateMipmaps = false;
  tex.colorSpace = SRGBColorSpace;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
