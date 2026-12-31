/**
 * Pohon berdaun mode realistis. Tanpa mengubah pembuat pohon lain: pindai scene (pohonDaun.sumber), sembunyikan pohon lama
 * dekat pemain (instans: matriks nol, asli disimpan; pohon sekre: mesh disembunyikan) dan gambar gantinya lewat
 * pohonDaun.lapisan. Hanya pohon yang berubah LOD yang ditulis ulang, dicicil per frame. Mode mati = semua dipulihkan
 * persis dan sumber daya dilepas.
 */
import { Color, Matrix4, Quaternion, Vector3 } from 'three';
import { styleState } from '../../engine/styleState.js';
import { loadLeafAtlas } from './pohonDaun.atlas.js';
import { createLapisan, KAPASITAS, KAPASITAS_BAYANGAN } from './pohonDaun.lapisan.js';
import { SOURCES, STADION } from './pohonDaun.sumber.js';

/** Jarak maksimum (m) tiap LOD; melampaui LOD2 pohon lama dipakai lagi. */
export const JARAK = Object.freeze([38, 110, 480]);
const JARAK_BAYANGAN = 80; // m: di luar ini pohon tidak melempar bayangan
const BIN = 2;
const BINS = 260;
const SCAN_FRAMES = 90;
const MOVE = 4;
const BUDGET_MS = 0.8; // waktu CPU cicilan LOD per frame
const SCAN_MS = 0.4; // waktu CPU cicilan penelusuran scene per frame

const _m = new Matrix4();
const _p = new Vector3();
const _s = new Vector3();
const _q = new Quaternion();
const _up = new Vector3(0, 1, 0);
const _c = new Color();
const FAR_TINT = new Color(0.12, 0.24, 0.16); // linear: pastel lanskap lama → hijau tua tropis
const SEKRE = 'ukm-pohon:';

/**
 * Radius tiap LOD dari histogram jarak: sejauh JARAK selama jumlah kumulatif muat di kapasitas. Murni.
 * @param {ArrayLike<number>} hist jumlah pohon per ring BIN meter
 */
export function radiusLod(hist, capacity = KAPASITAS, limit = JARAK, bin = BIN) {
  const out = [0, 0, 0];
  let lod = 0;
  let before = 0;
  let total = 0;
  for (let i = 0; i < hist.length && lod < 3; i += 1) {
    const r = (i + 1) * bin;
    while (lod < 3 && (r > limit[lod] || total + hist[i] - before > capacity[lod])) {
      out[lod] = Math.max(i * bin, lod ? out[lod - 1] : 0);
      before = total;
      lod += 1;
    }
    total += hist[i];
  }
  for (; lod < 3; lod += 1) out[lod] = Math.max(limit[lod], out[lod]);
  return out;
}

/** Terlihat menurut rantai induk; false juga bila sudah terlepas dari scene. */
function shown(o, scene) {
  for (let n = o; n; n = n.parent) {
    if (!n.visible) return false;
    if (n === scene) return true;
  }
  return false;
}

/** Kolam slot instans satu BatchedMesh (tumpukan bebas tanpa alokasi). */
function pool(size) {
  const free = new Int32Array(size);
  let n = size;
  for (let i = 0; i < size; i += 1) free[i] = size - 1 - i;
  return {
    take: () => (n > 0 ? free[(n -= 1)] : -1),
    give: (i) => { free[n] = i; n += 1; },
    get used() { return size - n; },
  };
}

/**
 * Pengendali satu per dunia; `anchor` = mesh mana pun yang (nanti) berada di scene. Berjalan dengan rAF sendiri karena
 * sistem region stadion berhenti saat pemain jauh (kampus). Posisi penonton = kamera terakhir yang menggambar lapisan.
 */
export function createPohonDaun(anchor, { atlasUrl = `${import.meta.env?.BASE_URL ?? '/'}textures/daun/atlas.webp` } = {}) {
  const sources = new Map(); // mesh → { trees, on, seen }
  const originals = new Map(); // InstancedMesh → Float32Array matriks asli
  const tinted = new Map(); // material tajuk lanskap lama → warna asli (digelapkan agar serasi di kejauhan)
  const hiddenMeshes = new Set(); // BatchedMesh pohon sekre yang disembunyikan
  const hist = new Uint16Array(BINS);
  const walk = []; // tumpukan penelusuran scene yang sedang berjalan
  const stats = { scanMs: 0, stepMs: 0, ubah: 0 };
  const eye = new Vector3(Infinity, 0, 0);
  const pass = { list: [], si: 0, ti: 0, x: 0, z: 0, active: false, again: false };
  let radius = JARAK;
  let layer = null;
  let pools = null;
  let atlas = null;
  let loading = false;
  let dead = false;
  let scene = null;
  let frame = 0;
  let dirty = false;
  let lastX = Infinity;
  let lastZ = Infinity;

  const setSlot = ([mesh, i], hide) => {
    let saved = originals.get(mesh);
    if (!saved) originals.set(mesh, (saved = mesh.instanceMatrix.array.slice()));
    const arr = mesh.instanceMatrix.array;
    const o = i * 16;
    if (hide) arr.fill(0, o, o + 15);
    else for (let k = 0; k < 16; k += 1) arr[o + k] = saved[o + k];
    mesh.instanceMatrix.addUpdateRange(o, 16);
    mesh.instanceMatrix.needsUpdate = true;
  };

  const release = () => {
    for (const [mesh, saved] of originals) {
      mesh.instanceMatrix.array.set(saved);
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.needsUpdate = true;
    }
    originals.clear();
    for (const [mat, color] of tinted) mat.color.copy(color);
    tinted.clear();
    for (const mesh of hiddenMeshes) mesh.visible = true;
    hiddenMeshes.clear();
    sources.clear();
    walk.length = 0;
    layer?.dispose();
    layer = null;
    atlas?.dispose();
    atlas = null;
    pass.active = false;
    radius = JARAK;
    lastX = Infinity;
  };

  /** Lepas slot lapisan baru milik pohon. */
  const drop = (t) => {
    if (t.lod < 0) return;
    layer.leaves[t.lod].setVisibleAt(t.slot, false);
    pools.leaf[t.lod].give(t.slot);
    if (t.lod < 2) layer.core.setVisibleAt(t.lod ? KAPASITAS[0] + t.slot : t.slot, false);
    if (t.bark >= 0) { layer.bark.setVisibleAt(t.bark, false); pools.bark.give(t.bark); t.bark = -1; }
    t.lod = -1;
  };

  const show = (mesh, i, key) => {
    mesh.setGeometryIdAt(i, mesh.userData.ids.get(key));
    mesh.setMatrixAt(i, _m);
    mesh.setVisibleAt(i, true);
  };

  const compose = (t) => _m.compose(_p.set(t.x, t.y, t.z), _q.setFromAxisAngle(_up, t.rot), _s.set(t.sx, t.sy, t.sx));

  const setLod = (t, want) => {
    let lod = want;
    if (lod === t.lod) return;
    drop(t);
    let slot = -1;
    for (; lod >= 0 && lod < 3; lod += 1) {
      slot = pools.leaf[lod].take();
      if (slot >= 0) break;
      pass.again = true; // penuh: pohon jauh yang belum diproses akan melepas slot
    }
    if (lod > 2) lod = -1;
    stats.ubah += 1;
    if (lod < 0) return;
    t.lod = lod;
    t.slot = slot;
    compose(t);
    const mesh = layer.leaves[lod];
    show(mesh, slot, t.shape);
    mesh.setColorAt(slot, _c.setRGB(t.r, t.g, t.b));
    if (lod < 2 && t.shape !== 'pelepah') {
      const c = lod ? KAPASITAS[0] + slot : slot;
      show(layer.core, c, `${t.shape}:${lod}`);
      layer.core.setColorAt(c, _c);
    }
    if (!t.trunk) return;
    t.bark = pools.bark.take();
    if (t.bark < 0) return;
    show(layer.bark, t.bark, `${t.shape}:${lod === 0 ? 0 : 1}`);
    layer.bark.setColorAt(t.bark, _c.setScalar([1, 1.5, 2.1][lod])); // batang jauh diterangkan agar tidak jadi garis hitam
  };

  const setShadow = (t, on) => {
    if (on === t.shadow >= 0) return;
    if (!on) {
      layer.shade.setVisibleAt(t.shadow, false);
      pools.shade.give(t.shadow);
      t.shadow = -1;
      return;
    }
    t.shadow = pools.shade.take();
    if (t.shadow < 0) return;
    compose(t);
    show(layer.shade, t.shadow, t.shape);
  };

  const apply = (t, lod, shade) => {
    setLod(t, lod);
    setShadow(t, shade && t.lod >= 0);
    const hide = t.lod >= 0;
    if (hide !== t.hidden) {
      t.hidden = hide;
      for (const slot of t.slots) setSlot(slot, hide);
    }
  };

  /**
   * Cicil penelusuran scene (tumpukan sendiri, ±0,4 ms per frame; satu sumber baru dibaca utuh). true = daftar berubah.
   */
  const scan = () => {
    const t0 = performance.now();
    let changed = false;
    if (!walk.length) {
      for (const s of sources.values()) s.seen = false;
      walk.push(scene);
    }
    let n = 0;
    while (walk.length) {
      if ((n & 31) === 31 && performance.now() - t0 > SCAN_MS) break;
      n += 1;
      const o = walk.pop();
      for (let i = o.children.length - 1; i >= 0; i -= 1) walk.push(o.children[i]);
      const collect = o.isInstancedMesh || o.isBatchedMesh ? SOURCES[o.name] : null;
      if (o.isBatchedMesh && o.visible && o.name.startsWith(SEKRE)) {
        o.visible = false;
        hiddenMeshes.add(o);
      }
      if (!collect) continue;
      let s = sources.get(o);
      const fresh = !s;
      if (fresh) {
        o.updateWorldMatrix(true, false);
        sources.set(o, (s = { trees: collect(o), on: false, seen: true }));
        for (const t of s.trees) { t.hidden = false; t.lod = -1; t.bark = -1; t.shadow = -1; }
        changed = true;
      }
      s.seen = true;
      if ((STADION[o.name] || o.name === 'semak') && !tinted.has(o.material)) {
        tinted.set(o.material, o.material.color.clone());
        o.material.color.multiply(FAR_TINT);
      }
      const on = shown(o.isBatchedMesh ? o.parent : o, scene);
      if (on !== s.on) { s.on = on; changed = true; }
      if (fresh) break;
    }
    if (!walk.length) {
      for (const [mesh, s] of sources) {
        if (s.seen) continue;
        for (const t of s.trees) apply(t, -1, false);
        originals.delete(mesh);
        for (const t of s.trees) for (const slot of t.slots) originals.delete(slot[0]);
        sources.delete(mesh);
        changed = true;
      }
    }
    stats.scanMs = Math.max(stats.scanMs, performance.now() - t0);
    return changed;
  };

  const start = () => {
    pass.list = [...sources.values()];
    pass.si = 0;
    pass.ti = 0;
    pass.x = eye.x;
    pass.z = eye.z;
    pass.active = true;
    pass.again = false;
    lastX = eye.x;
    lastZ = eye.z;
    hist.fill(0);
  };

  /** Satu cicilan: proses pohon sampai anggaran waktu habis. */
  const step = () => {
    const t0 = performance.now();
    let n = 0;
    while (pass.si < pass.list.length) {
      const s = pass.list[pass.si];
      while (pass.ti < s.trees.length) {
        const t = s.trees[pass.ti];
        pass.ti += 1;
        let lod = -1;
        let near = false;
        if (s.on) {
          const flat = Math.hypot(t.x - pass.x, t.z - pass.z);
          const d = flat * t.reach;
          const bin = Math.floor(d / BIN);
          if (bin < BINS) hist[bin] += 1;
          lod = d < radius[0] ? 0 : d < radius[1] ? 1 : d < radius[2] ? 2 : -1;
          near = d < JARAK_BAYANGAN;
        }
        apply(t, lod, near);
        n += 1;
        if ((n & 15) === 0 && performance.now() - t0 > BUDGET_MS) {
          stats.stepMs = Math.max(stats.stepMs, performance.now() - t0);
          return;
        }
      }
      pass.si += 1;
      pass.ti = 0;
    }
    stats.stepMs = Math.max(stats.stepMs, performance.now() - t0);
    pass.active = false;
    const next = radiusLod(hist);
    if (next[0] !== radius[0] || next[1] !== radius[1] || next[2] !== radius[2]) pass.again = true;
    radius = next;
  };

  const update = () => {
    if (!styleState.realistisBerat) {
      if (layer || atlas) release();
      return;
    }
    if (!atlas) {
      if (!loading) {
        loading = true;
        loadLeafAtlas(atlasUrl).then((tex) => {
          loading = false;
          if (dead || !styleState.realistisBerat) tex.dispose();
          else atlas = tex;
        }, () => { dead = true; });
      }
      return;
    }
    if (!layer) {
      for (scene = anchor; scene.parent; scene = scene.parent);
      if (!scene.isScene) return;
      eye.x = Infinity;
      layer = createLapisan(atlas, scene, eye);
      layer.bark.userData.stats = stats;
      pools = {
        leaf: KAPASITAS.map(pool),
        bark: pool(KAPASITAS[0] + KAPASITAS[1] + KAPASITAS[2]),
        shade: pool(KAPASITAS_BAYANGAN),
      };
      frame = 0;
    }
    if (eye.x === Infinity) return;
    if (walk.length || frame % SCAN_FRAMES === 0) dirty = scan() || dirty;
    frame += 1;
    const moved = Math.hypot(eye.x - lastX, eye.z - lastZ) > MOVE;
    // daftar berubah: mulai ulang sesudah penelusuran tuntas agar tidak berkali-kali
    if ((dirty && !walk.length) || (!pass.active && (moved || pass.again))) {
      dirty = false;
      start();
    }
    if (pass.active) step();
  };

  let raf = 0;
  const loop = () => {
    if (dead) return;
    update();
    raf = requestAnimationFrame(loop);
  };
  if (typeof requestAnimationFrame === 'function' && typeof Image !== 'undefined') raf = requestAnimationFrame(loop);

  return {
    dispose() {
      release();
      dead = true;
      if (raf) cancelAnimationFrame(raf);
    },
  };
}
