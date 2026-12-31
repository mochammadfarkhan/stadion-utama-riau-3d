// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { KENDARAAN, PLAYER_MODES } from '../src/config/kendaraan.js';
import { MOTOR_IDS } from '../src/shared/kendaraan/motor.js';
import { MOBIL_IDS } from '../src/shared/kendaraan/armada.js';
import { PLACE_MODES, sanitizePlace } from '../src/story/storage.js';
import { findFit, fits, footprintProbes, resolveFootprint } from '../src/sim/footprint.js';
import { Bicycle } from '../src/entities/Bicycle.js';
import { GarasiMenu, digitPick } from '../src/ui/GarasiMenu.js';
import { setupGarasi } from '../src/app/garasi.js';
import { session } from '../src/app/session.js';

/** Dunia uji: dinding di z ≥ 10 (kedalaman = seberapa jauh di dalamnya). */
const WALL = Object.freeze({ isWalkable: (x, z) => z < 10, penetration: (x, z) => Math.max(0, z - 10) });

const armadaTiruan = () => ({
  size: (id) => (id === 'bus' ? { width: 3, height: 3, length: 9 } : { width: 2, height: 1.4, length: 4 }),
  colors: () => ['#ffffff', '#000000'],
  createInstances: () => {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 1);
    mesh.setColorAt(0, new THREE.Color());
    return mesh;
  },
});
const gas = (code) => ({ isDown: (c) => c === code, consumePress: () => false });

describe('daftar kendaraan', () => {
  it('motor & mobil sama dengan model bersama; semua mode bisa disimpan bersama tempat', () => {
    const ids = (jenis) => KENDARAAN.filter((k) => k.jenis === jenis).map((k) => k.id);
    expect(ids('motor')).toEqual([...MOTOR_IDS]);
    expect(ids('mobil')).toEqual([...MOBIL_IDS]);
    expect(PLACE_MODES).toEqual(PLAYER_MODES);
    expect(sanitizePlace({ region: 'stadion', x: 1, z: 2, yaw: 0, mode: 'bus' }).mode).toBe('bus');
  });
});

describe('tabrakan badan panjang', () => {
  const probes = footprintProbes(9, 2.7);

  it('hidung berhenti di dinding walau pusat masih jauh; mundur selalu boleh', () => {
    const prev = { x: 0, z: 5, yaw: 0 };
    const r = resolveFootprint(prev, { x: 0, z: 5.8, yaw: 0 }, probes, WALL);
    expect(r).toMatchObject({ z: 5, hit: true });
    expect(resolveFootprint(prev, { x: 0, z: 4.5, yaw: 0 }, probes, WALL)).toMatchObject({ z: 4.5, hit: false });
  });

  it('sudah terlanjur di dalam dinding: tidak terkunci, hanya tidak boleh makin dalam', () => {
    const prev = { x: 0, z: 7, yaw: 0 };
    expect(resolveFootprint(prev, { x: 0, z: 6.5, yaw: 0 }, probes, WALL).hit).toBe(false);
    expect(resolveFootprint(prev, { x: 0, z: 7.5, yaw: 0 }, probes, WALL)).toMatchObject({ z: 7, hit: true });
  });

  it('belok yang membuat buntut menabrak: tetap lurus', () => {
    const side = { isWalkable: (x) => x < 1.6 };
    const r = resolveFootprint({ x: 0, z: 0, yaw: 0 }, { x: 0, z: 0.2, yaw: 0.2 }, probes, side);
    expect(r).toMatchObject({ yaw: 0, z: 0.2, hit: true });
  });

  it('sisi menyerempet tiang: menepi menjauh, tidak tersangkut', () => {
    const post = { isWalkable: (x, z) => !(x < -1.1 && z > 6 && z < 6.5) };
    let pose = { x: 0, z: 0, yaw: 0 };
    for (let i = 0; i < 100; i += 1) pose = resolveFootprint(pose, { ...pose, z: pose.z + 0.1 }, probes, post);
    expect(pose.z).toBeGreaterThan(8);
    expect(pose.x).toBeGreaterThan(0);
  });

  it('findFit menggeser ke tempat yang muat; tidak ada ruang → null', () => {
    const spot = findFit({ x: 0, z: 8, yaw: 0 }, probes, WALL);
    expect(spot.yaw).toBe(0);
    expect(fits(spot, probes, WALL)).toBe(true);
    expect(findFit({ x: 0, z: 0, yaw: 0 }, probes, { isWalkable: () => false })).toBeNull();
  });
});

describe('pemain ganti kendaraan', () => {
  it('mobil butuh armada; mata di kursi sopir kanan (−X); hidung tidak menembus dinding', () => {
    const bike = new Bicycle({ x: 0, z: 0, yaw: 0 });
    expect(bike.setMode('sedan')).toBe('sepeda');
    bike.setArmada(armadaTiruan());
    bike.setProbe(WALL);
    expect(bike.setMode('sedan')).toBe('sedan');
    expect(bike.eye.x).toBeLessThan(0);
    for (let i = 0; i < 300; i += 1) bike.update(1 / 30, { input: gas('KeyW') });
    expect(bike.state.z + 1.9).toBeLessThan(10);
    expect(bike.state.z).toBeGreaterThan(6);
    const z = bike.state.z;
    for (let i = 0; i < 60; i += 1) bike.update(1 / 30, { input: gas('KeyS') });
    expect(bike.state.z).toBeLessThan(z);
    expect(bike.setMode('sport')).toBe('sport');
    expect(bike.eyeHeight).toBeGreaterThan(1);
    bike.dispose();
  });
});

describe('panel Garasi', () => {
  it('angka: dua digit dibaca sebagai satu nomor', () => {
    expect(digitPick('', 1, 15)).toEqual({ typed: '1', index: 0 });
    expect(digitPick('1', 2, 15)).toEqual({ typed: '12', index: 11 });
    expect(digitPick('9', 3, 15)).toEqual({ typed: '3', index: 2 });
    expect(digitPick('', 0, 15).index).toBe(-1);
  });

  it('sorot → konfirmasi memanggil onPick dan menutup', () => {
    const onPick = vi.fn();
    const menu = new GarasiMenu(document.body, { items: PLAYER_MODES.map((id) => ({ id, label: id, group: 'a' })), onPick });
    menu.show('sepeda');
    expect(menu.selected).toBe(1);
    menu.focusNext(-1);
    menu.focusNext(-1);
    expect(menu.selected).toBe(PLAYER_MODES.length - 1);
    menu.pickDigit(3);
    menu.confirm();
    expect(onPick).toHaveBeenCalledWith(PLAYER_MODES[2]);
    expect(menu.open).toBe(false);
    menu.dispose();
  });

  it('model mobil dimuat saat dipilih; gagal → tetap kendaraan lama; masih melaju → ditolak', async () => {
    session.started = true;
    const bike = new Bicycle({ x: 0, z: 0, yaw: 0 });
    const hud = { toast: vi.fn() };
    let fail = true;
    const load = vi.fn(() => (fail ? Promise.reject(new Error('putus')) : Promise.resolve(armadaTiruan())));
    const garasi = setupGarasi({
      app: { addSystem() {}, removeSystem() {} }, input: {}, hud, rig: {}, ents: { bike }, load,
    });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await garasi.pilih('sedan')).toBe(false);
    expect(bike.mode).toBe('sepeda');
    expect(hud.toast).toHaveBeenLastCalledWith('Model mobil gagal dimuat', false);
    err.mockRestore();
    fail = false;
    expect(await garasi.pilih('sedan')).toBe(true);
    expect(bike.mode).toBe('sedan');
    bike.state = { ...bike.state, v: 8 };
    expect(await garasi.pilih('jalan')).toBe(false);
    expect(bike.mode).toBe('sedan');
    expect(load).toHaveBeenCalledTimes(2);
    garasi.dispose();
    bike.dispose();
    session.started = false;
  });
});
