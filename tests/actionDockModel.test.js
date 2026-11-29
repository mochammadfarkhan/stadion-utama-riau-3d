import { describe, it, expect } from 'vitest';
import { DOCK_BUTTONS, dockMask, dockIds, actionLabel } from '../src/ui/actionDockModel.js';

const base = () => ({
  started: true, touch: false, pov: null, inside: false, portalBusy: false, travelBusy: false,
  modal: false, frozen: false, seed: false, hasCity: true, hasTravel: true,
});
const ids = (patch) => dockIds(dockMask({ ...base(), ...patch }));

describe('actionLabel: teks prompt → label tombol aksi', () => {
  it('memotong awalan "Tekan E — " dan "Tekan E - "', () => {
    expect(actionLabel('Tekan E — Masuk sekre ERC')).toBe('Masuk sekre ERC');
    expect(actionLabel('Tekan E - pintu')).toBe('pintu');
  });
  it('teks tanpa awalan dipakai apa adanya; kosong/null = null', () => {
    expect(actionLabel('Bicara')).toBe('Bicara');
    expect(actionLabel('')).toBeNull();
    expect(actionLabel(null)).toBeNull();
    expect(actionLabel('Tekan E — ')).toBeNull();
  });
});

describe('dockMask: tombol yang tampil', () => {
  it('tiap tombol punya kode tombol keyboard dan kunci tampilan', () => {
    for (const b of DOCK_BUTTONS) {
      expect(b.code).toMatch(/^(Key[A-Z]|Escape)$/);
      expect(b.key.length).toBeGreaterThan(0);
    }
  });
  it('bermain di luar: Tas, Jurnal, Kendaraan, Kamera, Pindah, Kota', () => {
    expect(ids({})).toEqual(['tas', 'jurnal', 'kendaraan', 'kamera', 'pindah', 'kota']);
  });
  it('menu utama, layar sentuh, orbit menu, modal, fade portal, perjalanan: dock kosong', () => {
    for (const patch of [{ started: false }, { touch: true }, { pov: 'orbit' }, { modal: true }, { portalBusy: true }, { travelBusy: true }]) {
      expect(dockMask({ ...base(), ...patch })).toBe(0);
    }
  });
  it('di dalam interior: hanya Kamera dan Keluar (Esc); tanpa kendaraan', () => {
    expect(ids({ inside: true })).toEqual(['kamera', 'keluar']);
  });
  it('mode Kota: hanya tombol Kota (keluar lagi)', () => {
    expect(ids({ pov: 'kota' })).toEqual(['kota']);
  });
  it('kotak benih menambah Ganti benih; sepeda beku menyembunyikan Kendaraan', () => {
    expect(ids({ seed: true })).toContain('benih');
    expect(ids({ frozen: true })).not.toContain('kendaraan');
  });
  it('tanpa kota / tanpa perjalanan cepat: tombolnya tidak tampil', () => {
    expect(ids({ hasCity: false, hasTravel: false })).toEqual(['tas', 'jurnal', 'kendaraan', 'kamera']);
  });
});
