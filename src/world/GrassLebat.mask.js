/**
 * Bake masker rumput lebat: pandangan atas jendela persegi di sekitar pemain, dirasterisasi di CPU dari geometri
 * statis yang benar-benar tergambar. Lintasan 1 (positif): terrain bersplat (bobot rumput) & mesh rumput →
 * tinggi tanah + faktor rumput. Lintasan 2 (negatif): semua mesh datar lain yang berada sedikit di atas tanah
 * (paving, jalan, lantai, alas tugu, parkiran, air) menghapus rumput di bawahnya. Murni (tanpa three): mesh
 * dibaca lewat atribut & matrixWorld. Generator: tiap langkah ≤ ±1 ms (pita segitiga, simpul, baris), pemanggil mencicilnya per frame.
 */
export const LIFT_MIN = 0.004; // lapisan setinggi ini di atas tanah menutup rumput (m)
export const LIFT_MAX = 1.2;   // di atas ini (atap, tajuk) tidak dianggap menutup
const YIELD_WORK = 6000; // satuan kerja per langkah: 1 per segitiga + texel kotak batasnya
const YIELD_VERTS = 20000;
const BAND_TEXELS = 12000; // segitiga raksasa (tanah) dirasterisasi per pita baris sebesar ini
const ALLOW_STEP = 4;      // saringan `allow` dicek tiap 4 texel; hanya sel di batasnya yang dicek per texel
const PACK_ROWS = 24;

/** Grid masker: n×n texel, sisi `size` m, sudut barat-laut (x0, z0). */
export function createMaskGrid(n, size) {
  return {
    n, size, x0: 0, z0: 0,
    height: new Float32Array(n * n), grass: new Float32Array(n * n),
    covered: new Uint8Array(n * n), block: new Uint8Array(n * n),
    verts: new Float32Array(0), // simpul dunia mesh yang sedang dikerjakan (dipakai ulang: tanpa sampah memori tiap bake)
  };
}

export function resetGrid(grid, cx, cz) {
  grid.x0 = cx - grid.size / 2;
  grid.z0 = cz - grid.size / 2;
  grid.height.fill(0);
  grid.grass.fill(0);
  grid.covered.fill(0);
  grid.block.fill(0);
}

/**
 * Rasterisasi satu segitiga (koordinat dunia) pada pusat texel; `fn(indeks, u, v, w)` = bobot barisentrik.
 * Segitiga tegak (luas pandangan-atas nol) dilewati. `from`/`to` = batas baris (untuk pita).
 */
export function rasterTriangle(grid, ax, az, bx, bz, cx, cz, fn, from = 0, to = grid.n - 1) {
  const { n } = grid;
  const k = n / grid.size;
  const x1 = (ax - grid.x0) * k - 0.5;
  const z1 = (az - grid.z0) * k - 0.5;
  const x2 = (bx - grid.x0) * k - 0.5;
  const z2 = (bz - grid.z0) * k - 0.5;
  const x3 = (cx - grid.x0) * k - 0.5;
  const z3 = (cz - grid.z0) * k - 0.5;
  const det = (z2 - z3) * (x1 - x3) + (x3 - x2) * (z1 - z3);
  if (!(Math.abs(det) > 1e-6)) return;
  const i0 = Math.max(0, Math.ceil(Math.min(x1, x2, x3)));
  const i1 = Math.min(n - 1, Math.floor(Math.max(x1, x2, x3)));
  const j0 = Math.max(from, Math.ceil(Math.min(z1, z2, z3)));
  const j1 = Math.min(to, Math.floor(Math.max(z1, z2, z3)));
  for (let j = j0; j <= j1; j += 1) {
    for (let i = i0; i <= i1; i += 1) {
      const u = ((z2 - z3) * (i - x3) + (x3 - x2) * (j - z3)) / det;
      const v = ((z3 - z1) * (i - x3) + (x1 - x3) * (j - z3)) / det;
      const w = 1 - u - v;
      if (u < -1e-5 || v < -1e-5 || w < -1e-5) continue;
      fn(j * n + i, u, v, w);
    }
  }
}

/** Texel yang dicakup kotak batas segitiga di dalam grid. */
function boxTexels(grid, ax, az, bx, bz, cx, cz) {
  const k = grid.n / grid.size;
  const w = Math.min(grid.x0 + grid.size, Math.max(ax, bx, cx)) - Math.max(grid.x0, Math.min(ax, bx, cx));
  const h = Math.min(grid.z0 + grid.size, Math.max(az, bz, cz)) - Math.max(grid.z0, Math.min(az, bz, cz));
  return w * h * k * k;
}

/** Simpul mesh dalam koordinat dunia (buffer milik grid). */
function* worldVerts(grid, mesh) {
  const pos = mesh.geometry.attributes.position;
  if (grid.verts.length < pos.count * 3) grid.verts = new Float32Array(Math.ceil(pos.count * 3 * 1.5));
  const scratch = grid.verts;
  const e = mesh.matrixWorld.elements;
  for (let i = 0; i < pos.count; i += 1) {
    if (i % YIELD_VERTS === 0 && i > 0) yield;
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    scratch[i * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
    scratch[i * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    scratch[i * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  return scratch;
}

/** Rasterisasi semua segitiga mesh; `paint(a, b, c, ay, by, cy)` mengembalikan fungsi texel untuk segitiga itu. */
function* eachTriangle(grid, mesh, paint) {
  const v = yield* worldVerts(grid, mesh);
  const index = mesh.geometry.index;
  const count = index ? index.count : mesh.geometry.attributes.position.count;
  const x1 = grid.x0 + grid.size;
  const z1 = grid.z0 + grid.size;
  let work = 0;
  for (let t = 0; t + 2 < count; t += 3) {
    work += 1;
    if (work > YIELD_WORK) {
      work = 0;
      yield;
    }
    const a = index ? index.getX(t) : t;
    const b = index ? index.getX(t + 1) : t + 1;
    const c = index ? index.getX(t + 2) : t + 2;
    const ax = v[a * 3];
    const bx = v[b * 3];
    const cx = v[c * 3];
    if ((ax < grid.x0 && bx < grid.x0 && cx < grid.x0) || (ax > x1 && bx > x1 && cx > x1)) continue;
    const az = v[a * 3 + 2];
    const bz = v[b * 3 + 2];
    const cz = v[c * 3 + 2];
    if ((az < grid.z0 && bz < grid.z0 && cz < grid.z0) || (az > z1 && bz > z1 && cz > z1)) continue;
    const fn = paint(a, b, c, v[a * 3 + 1], v[b * 3 + 1], v[c * 3 + 1]);
    const texels = boxTexels(grid, ax, az, bx, bz, cx, cz);
    if (texels < BAND_TEXELS) {
      work += texels;
      rasterTriangle(grid, ax, az, bx, bz, cx, cz, fn);
      continue;
    }
    const rows = Math.max(1, Math.floor(BAND_TEXELS / grid.n));
    for (let j = 0; j < grid.n; j += rows) {
      rasterTriangle(grid, ax, az, bx, bz, cx, cz, fn, j, Math.min(grid.n, j + rows) - 1);
      yield;
    }
  }
}

/** Bobot hijau satu simpul splat (rumput, tanah, basah, kota): "kota" = halaman hijau di dalam kampus. */
const grassOf = (splat, i) => splat.getX(i) + splat.getW(i);

/**
 * Isi `grid` dari daftar {mesh, kind, factor}. kind: 'splat' | 'rumput' | 'tutup' | 'air'.
 * @param {(x:number, z:number) => boolean} [allow] titik (dunia) yang boleh berumput; bentuk < 4 texel bisa terlewat
 * @param {Array<Array<[number,number]>>} [rings] footprint tertutup (gedung), koordinat dunia
 */
export function* bakeMask(grid, items, { allow = null, rings = [] } = {}) {
  const { height, grass, covered, block } = grid;
  for (const it of items) {
    if (it.kind !== 'splat' && it.kind !== 'rumput') continue;
    const splat = it.kind === 'splat' ? it.mesh.geometry.attributes.splat : null;
    yield* eachTriangle(grid, it.mesh, (a, b, c, ay, by, cy) => (i, u, v, w) => {
      const y = u * ay + v * by + w * cy;
      if (covered[i] && y <= height[i]) return; // lapisan teratas menang
      covered[i] = 1;
      height[i] = y;
      grass[i] = splat ? u * grassOf(splat, a) + v * grassOf(splat, b) + w * grassOf(splat, c) : it.factor;
    });
    yield;
  }
  for (const it of items) {
    if (it.kind !== 'tutup' && it.kind !== 'air') continue;
    const lo = it.kind === 'air' ? -0.05 : LIFT_MIN;
    const hi = it.kind === 'air' ? 30 : LIFT_MAX;
    yield* eachTriangle(grid, it.mesh, (a, b, c, ay, by, cy) => (i, u, v, w) => {
      const d = u * ay + v * by + w * cy - height[i];
      if (covered[i] && d > lo && d < hi) block[i] = 1;
    });
  }
  yield;
  if (allow) yield* applyAllow(grid, allow);
  for (const ring of rings) fillRing(grid, ring);
}

/** Tutup texel yang ditolak `allow`: cek sudut sel ALLOW_STEP; sel seragam langsung diisi, sel di batas dicek per texel. */
function* applyAllow(grid, allow) {
  const { n, block } = grid;
  const texel = grid.size / n;
  const at = (i, j) => allow(grid.x0 + (i + 0.5) * texel, grid.z0 + (j + 0.5) * texel);
  const cells = Math.ceil(n / ALLOW_STEP);
  let top = Array.from({ length: cells + 1 }, (_, k) => at(k * ALLOW_STEP, 0));
  for (let cj = 0; cj < cells; cj += 1) {
    const bottom = Array.from({ length: cells + 1 }, (_, k) => at(k * ALLOW_STEP, (cj + 1) * ALLOW_STEP));
    for (let ci = 0; ci < cells; ci += 1) {
      const sum = top[ci] + top[ci + 1] + bottom[ci] + bottom[ci + 1];
      if (sum === 4) continue;
      for (let j = cj * ALLOW_STEP; j < Math.min(n, (cj + 1) * ALLOW_STEP); j += 1) {
        for (let i = ci * ALLOW_STEP; i < Math.min(n, (ci + 1) * ALLOW_STEP); i += 1) {
          if (sum === 0 || !at(i, j)) block[j * n + i] = 1;
        }
      }
    }
    top = bottom;
    yield;
  }
}

/** Tandai isi poligon (scanline) sebagai tertutup. */
export function fillRing(grid, ring) {
  const { n } = grid;
  const texel = grid.size / n;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of ring) {
    lo = Math.min(lo, p[1]);
    hi = Math.max(hi, p[1]);
  }
  const j0 = Math.max(0, Math.floor((lo - grid.z0) / texel));
  const j1 = Math.min(n - 1, Math.ceil((hi - grid.z0) / texel));
  const xs = [];
  for (let j = j0; j <= j1; j += 1) {
    const z = grid.z0 + (j + 0.5) * texel;
    xs.length = 0;
    for (let i = 0, k = ring.length - 1; i < ring.length; k = i, i += 1) {
      const [ax, az] = ring[k];
      const [bx, bz] = ring[i];
      if ((az > z) !== (bz > z)) xs.push(ax + ((bx - ax) * (z - az)) / (bz - az));
    }
    xs.sort((a, b) => a - b);
    for (let s = 0; s + 1 < xs.length; s += 2) {
      const i0 = Math.max(0, Math.ceil((xs[s] - grid.x0) / texel - 0.5));
      const i1 = Math.min(n - 1, Math.floor((xs[s + 1] - grid.x0) / texel - 0.5));
      for (let i = i0; i <= i1; i += 1) grid.block[j * n + i] = 1;
    }
  }
}

/**
 * Tulis hasil ke `out` (Uint16 RG half float: tinggi relatif baseY, faktor rumput). Penutup dilebarkan 1 texel
 * (bilah tak menembus tepi), tinggi disebarkan ke texel kosong di tepi. Generator (dicicil). @returns jumlah texel berumput
 */
export function* packMask(grid, out, baseY, toHalf) {
  const { n, height, grass, covered, block } = grid;
  let used = 0;
  for (let j = 0; j < n; j += 1) {
    if (j % PACK_ROWS === 0 && j > 0) yield;
    for (let i = 0; i < n; i += 1) {
      const t = j * n + i;
      const l = i > 0 ? t - 1 : t;
      const r = i < n - 1 ? t + 1 : t;
      const u = j > 0 ? t - n : t;
      const d = j < n - 1 ? t + n : t;
      const g = block[t] | block[l] | block[r] | block[u] | block[d] ? 0 : grass[t];
      let h = height[t];
      if (!covered[t]) h = covered[l] ? height[l] : covered[r] ? height[r] : covered[u] ? height[u] : covered[d] ? height[d] : baseY;
      out[t * 2] = toHalf(h - baseY);
      out[t * 2 + 1] = toHalf(g);
      if (g > 0.05) used += 1;
    }
  }
  return used;
}
