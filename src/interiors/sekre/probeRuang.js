/**
 * Probe pantulan ruang sekre (R29 Jalur B10): kaca nako, kaca lemari, dan logam memantulkan ISI ruangan yang sebenarnya
 * (dinding, tabung TL, LED ungu, sinar jendela) alih-alih env generik RoomEnvironment. Satu CubeCamera 128² di
 * tengah ruang, ditangkap ulang HANYA bila keadaan cahaya berubah (jam, TL, hujan) atau model baru selesai dimuat,
 * lalu disaring PMREM otomatis oleh three (render target kubus). Hanya bahan yang di-`pasang` yang memakainya: env
 * scene (ambient, kilap bahan lain) tidak berubah. Tangkapan dibungkus pantulan.tanpa agar lantai tak memantul
 * (targetnya sudut kamera lain) dan render pantulan tak terpicu per sisi kubus.
 */
import * as THREE from 'three';

export const PROBE = Object.freeze({
  ukuran: 128,
  pos: Object.freeze([0, 1.4, 0.3]),
  tunda: 0.8,   // detik: tunggu kedip starter TL selesai sebelum menangkap
  jedaMin: 1.5, // detik antar tangkapan
});

/** Kunci keadaan cahaya yang menentukan isi probe (murni): berubah → tangkap ulang. */
export function probeKey({ hour, tlOn, rain }) {
  const h = Number.isFinite(hour) ? Math.floor(((hour % 24) + 24) % 24) : 0;
  return `${h}|${tlOn ? 1 : 0}|${rain > 0.3 ? 1 : 0}`;
}

const NOOP = Object.freeze({ pasang: (mat) => mat, update() {}, ubah() {}, dispose() {} });

/**
 * @param {{renderer: THREE.WebGLRenderer|null, scene: THREE.Scene, tanpa?: (fn: () => void) => void}} o
 *   tanpa = pantulan.tanpa (jeda pantulan lantai selama tangkapan)
 */
export function createProbeRuang({ renderer, scene, tanpa = (fn) => fn() }) {
  if (!renderer) return NOOP;
  const rt = new THREE.WebGLCubeRenderTarget(PROBE.ukuran, { type: THREE.HalfFloatType });
  rt.texture.name = 'sekre:probe-ruang';
  const cam = new THREE.CubeCamera(0.1, 20, rt);
  cam.position.set(...PROBE.pos);
  let key = null;     // kunci tangkapan terakhir
  let t = 0;
  let last = -Infinity;
  let due = Infinity; // waktu tangkapan terjadwal (Infinity = tidak ada)
  let terpakai = false;
  const daftar = [];
  let lampu = null; // lampu ber-bayangan scene (jumlahnya tetap sepanjang hidup interior)
  const jadwal = (waktu) => { due = Math.min(due, waktu); };

  /** Pasang/lepas probe pada bahan terdaftar: lepas = kembali ke env scene (preset Rendah, efek interior mati). */
  function pakai(on) {
    if (on === terpakai) return;
    terpakai = on;
    for (const d of daftar) {
      d.mat.envMap = on ? rt.texture : null;
      d.mat.envMapIntensity = on ? d.intensitas : d.awal;
      d.mat.needsUpdate = true;
    }
  }

  /**
   * Peta bayangan dibuat render utama (App.render memaksanya). Menangkap sebelum itu = shadow.map null → three r186
   * mengikat tekstur kosong ke sampler bayangan: GL_INVALID_OPERATION dan semua draw ber-cahaya dibuang.
   */
  function petaSiap() {
    if (!lampu) {
      lampu = [];
      scene.traverse((o) => { if (o.isLight && o.castShadow) lampu.push(o); });
    }
    return lampu.every((l) => l.shadow.map);
  }

  function tangkap() {
    scene.updateMatrixWorld(); // sistem berjalan sebelum App.render memperbarui matriks
    const auto = renderer.autoClear;
    renderer.autoClear = true;
    try {
      tanpa(() => cam.update(renderer, scene));
    } finally {
      renderer.autoClear = auto;
    }
    last = t;
  }

  return {
    /** Daftarkan bahan yang memantulkan probe (aktif sesudah tangkapan pertama, hanya saat efek interior menyala). */
    pasang(mat, intensitas = 1) {
      daftar.push({ mat, intensitas, awal: mat.envMapIntensity });
      return mat;
    },
    /** Isi ruangan berubah (mis. GLB selesai dimuat): tangkap ulang sebentar lagi. */
    ubah() { jadwal(t + PROBE.tunda); },
    /** Tiap frame (fase world, SETELAH lighting.update). aktif = efek interior menyala. */
    update(dt, s) {
      if (!s.aktif) {
        pakai(false);
        return;
      }
      t += Number.isFinite(dt) ? Math.max(0, dt) : 0;
      const k = probeKey(s);
      if (k !== key) {
        jadwal(key === null ? t : t + PROBE.tunda); // tangkapan pertama langsung
        key = k;
      }
      if (t >= due && t - last >= PROBE.jedaMin && petaSiap()) {
        tangkap();
        due = Infinity;
      }
      if (last > -Infinity) pakai(true); // ada tangkapan: pasang (juga saat efek dimatikan lalu dinyalakan lagi)
    },
    dispose() {
      pakai(false);
      rt.dispose();
    },
  };
}
