/**
 * Logika murni ActionDock: tombol mana yang tampil (bitmask, tanpa alokasi per frame) dan label tombol aksi E.
 * Tombol memakai kode keyboard yang sama dengan keymap (input.press(code)), jadi aturan "boleh atau tidak" tetap
 * dipegang sistem permainan; model ini hanya menyembunyikan tombol yang pasti tidak berguna di keadaan itu.
 */

/** Urutan = urutan tampil. title = teks tooltip/aria. */
export const DOCK_BUTTONS = Object.freeze([
  Object.freeze({ id: 'tas', label: 'Tas', key: 'I', code: 'KeyI', title: 'Buka tas' }),
  Object.freeze({ id: 'jurnal', label: 'Jurnal', key: 'J', code: 'KeyJ', title: 'Jurnal perjalanan' }),
  Object.freeze({ id: 'kendaraan', label: 'Kendaraan', key: 'F', code: 'KeyF', title: 'Ganti kendaraan: jalan / sepeda / traktor' }),
  Object.freeze({ id: 'kamera', label: 'Kamera', key: 'V', code: 'KeyV', title: 'Ganti kamera' }),
  Object.freeze({ id: 'pindah', label: 'Pindah', key: 'G', code: 'KeyG', title: 'Perjalanan cepat' }),
  Object.freeze({ id: 'kota', label: 'Kota', key: 'K', code: 'KeyK', title: 'Pratinjau kota (tekan lagi untuk kembali)' }),
  Object.freeze({ id: 'benih', label: 'Ganti benih', key: 'B', code: 'KeyB', title: 'Ganti jenis benih' }),
  Object.freeze({ id: 'keluar', label: 'Keluar', key: 'Esc', code: 'Escape', title: 'Keluar dari ruangan' }),
]);

const BIT = Object.freeze(Object.fromEntries(DOCK_BUTTONS.map((b, i) => [b.id, 1 << i])));

/**
 * @param {{started:boolean, touch:boolean, pov:string|null, inside:boolean, portalBusy:boolean, travelBusy:boolean,
 *   modal:boolean, frozen:boolean, seed:boolean, hasCity:boolean, hasTravel:boolean}} s
 * @returns {number} bitmask (bit i = DOCK_BUTTONS[i] tampil); 0 = dock disembunyikan
 */
export function dockMask(s) {
  // Menu, layar sentuh (TouchControls), orbit latar menu, panel modal, fade portal, layar perjalanan: tanpa dock.
  if (!s.started || s.touch || s.pov === 'orbit' || s.modal || s.portalBusy || s.travelBusy) return 0;
  if (s.inside) return BIT.kamera | BIT.keluar; // interior: keymap luar tidak berlaku (lihat keymap.handleKeys)
  if (s.pov === 'kota') return BIT.kota;
  let m = BIT.tas | BIT.jurnal | BIT.kamera;
  if (!s.frozen) m |= BIT.kendaraan;
  if (s.hasTravel) m |= BIT.pindah;
  if (s.hasCity) m |= BIT.kota;
  if (s.seed) m |= BIT.benih;
  return m;
}

/** id tombol dari bitmask (untuk tes/debug; bukan jalur per frame). */
export function dockIds(mask) {
  return DOCK_BUTTONS.filter((b) => mask & BIT[b.id]).map((b) => b.id);
}

const PREFIX = /^\s*Tekan\s+E\s*[—–-]\s*/u;

/** "Tekan E — Masuk sekre" → "Masuk sekre"; kosong → null. */
export function actionLabel(text) {
  if (!text) return null;
  const label = String(text).replace(PREFIX, '').trim();
  return label || null;
}
