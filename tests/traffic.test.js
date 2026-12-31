import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createRoadGraph, dualRoads } from '../src/city/trafficLanes.js';
import { createTrafficSim, gapToVehicle, stepSpeed, locate, FOLLOW } from '../src/city/trafficSim.js';
import { parkedSlots } from '../src/city/trafficParked.js';
import { allows, laneOffset, ROADS, HALF } from '../src/city/trafficConfig.js';
import { createTileCollider } from '../src/city/TileCollider.js';
import { patchBahan } from '../src/shared/kendaraan/bahan.js';
import { patchBatch } from '../src/city/trafficModels.js';

const road = (pts, cls = 'residential', width = 6) => ({ cls, width, pts });
/** Acak berulang (mulberry32). */
const seeded = (a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const car = (id, x, z, hx, hz, over = {}) => ({ id, lx: x, lz: z, hx, hz, halfLen: 2, halfWid: 0.95, v: 6, cruise: 6, accel: 2, ...over });

describe('lajur', () => {
  it('lajur kiri: ke utara (−z) berada di barat (−x), ke selatan di timur', () => {
    const seg = { ax: 0, az: 0, len: 100, ux: 0, uz: -1 };
    const north = locate({ seg, dir: 1, s: 10, offset: 1.4 });
    expect([north.lx, north.lz]).toEqual([-1.4, -10]);
    const south = locate({ seg, dir: -1, s: 10, offset: 1.4 });
    expect([south.lx, south.lz]).toEqual([1.4, -90]);
  });

  it('jarak lajur tetap di dalam separuh jalan; truk hanya jalan besar, angkot tak masuk gang', () => {
    for (const w of [4.5, 6, 10, 12, 14]) {
      for (const kind of ['motor', 'mobil', 'angkot']) {
        for (const variant of [0, 0.99]) {
          expect(laneOffset(w, kind, variant)).toBeGreaterThan(0.8);
          expect(laneOffset(w, kind, variant)).toBeLessThan(w / 2);
        }
      }
    }
    expect(allows('berat', ROADS.residential)).toBe(false);
    expect(allows('berat', ROADS.primary)).toBe(true);
    expect(allows('angkot', ROADS.service)).toBe(false);
  });

  it('di simpul: lanjut ke jalan lain tanpa putar balik; buntu → false; tile dilepas → segmen mati', () => {
    const g = createRoadGraph();
    g.addTile('a', [road([[0, 0], [50, 0]]), road([[50, 0], [100, 0]]), road([[50, 0], [50, 60]])]);
    const segs = [];
    g.forEachSegment((s) => segs.push(s));
    const out = { seg: null, dir: 1 };
    const random = seeded(3);
    let straight = 0;
    for (let i = 0; i < 200; i += 1) {
      expect(g.next(segs[0], 1, () => true, random, out)).toBe(true);
      expect(out.seg).not.toBe(segs[0]);
      expect(out.dir).toBe(1);
      if (out.seg === segs[1]) straight += 1;
    }
    expect(straight).toBeGreaterThan(160);
    expect(g.next(segs[1], 1, () => true, random, out)).toBe(false); // ujung buntu
    g.removeTile('a');
    expect(segs.every((s) => !s.alive)).toBe(true);
    expect(g.next(segs[0], 1, () => true, random, out)).toBe(false);
  });

  it('lajur terpisah (senama, berlawanan, pasangan di kanan) satu arah; jalan dua arah tidak', () => {
    const named = (pts) => ({ ...road(pts, 'primary', 14), name: 'Jalan A' });
    // lajur kiri: yang menuju timur ada di utara (−z), pasangannya (ke barat) di kanan = selatan
    const g = createRoadGraph();
    g.addTile('a', [named([[0, -9], [100, -9]]), named([[100, 9], [0, 9]]), road([[0, 100], [100, 100]])]);
    const segs = [];
    g.forEachSegment((s) => segs.push(s));
    expect(segs.map((s) => s.oneway)).toEqual([true, true, false]);
    const sim = createTrafficSim({ graph: g, random: seeded(5) });
    for (let i = 0; i < 100; i += 1) sim.update(1 / 30, { focus: { x: 50, z: 0 }, density: 1 });
    for (const v of sim.vehicles.filter((o) => o.active && Math.abs(o.seg.az) === 9)) expect(v.dir).toBe(1);
    expect(dualRoads([named([[0, 0], [100, 0]]), named([[100, 0], [200, 0]])]).size).toBe(0);
  });

  it('ruas di kawasan terlarang dibuang', () => {
    const g = createRoadGraph();
    g.addTile('a', [road([[0, 0], [50, 0], [100, 0]])], (x) => x > 60);
    const segs = [];
    g.forEachSegment((s) => segs.push(s));
    expect(segs).toHaveLength(1);
  });
});

describe('jaga jarak', () => {
  it('searah: berhenti di belakang yang diam, tak pernah menembus', () => {
    const lead = car(1, 25, 0, 1, 0, { v: 0 });
    const back = car(2, 0, 0, 1, 0);
    for (let i = 0; i < 600; i += 1) back.lx += stepSpeed(back, gapToVehicle(back, lead), 1 / 60);
    const bumper = lead.lx - back.lx - 4;
    expect(back.v).toBeLessThan(0.1);
    expect(bumper).toBeGreaterThan(0.2);
    expect(bumper).toBeLessThan(FOLLOW.minGap + 1);
  });

  it('lawan arah di lajur sebelah diabaikan; menyilang: hanya satu yang mengalah', () => {
    expect(gapToVehicle(car(1, 0, 0, 1, 0), car(2, 10, -2.8, -1, 0))).toBe(Infinity);
    const a = car(1, 0, 0, 1, 0);
    const b = car(2, 4.5, 1, 0, -1);
    expect(gapToVehicle(a, b)).toBe(Infinity); // nomor kecil jalan terus
    const c = car(3, -4.5, 0, 1, 0);
    expect(gapToVehicle(c, car(1, 0, 1, 0, -1))).toBeLessThan(Infinity);
  });

  it('simulasi: terisi di sekitar fokus, berhenti di depan pemain, tanpa dua kendaraan menumpuk', () => {
    const g = createRoadGraph();
    g.addTile('a', [road([[-200, 0], [-100, 0], [0, 0], [100, 0], [200, 0]], 'primary', 14)]);
    const sim = createTrafficSim({ graph: g, random: seeded(7) });
    const env = { focus: { x: 0, z: 0 }, density: 1, player: { x: 0, z: 40 }, camera: null };
    for (let i = 0; i < 200; i += 1) sim.update(1 / 30, env);
    expect(sim.count).toBeGreaterThan(5);
    // pemain berdiri di lajur salah satu kendaraan
    const target = sim.vehicles.find((v) => v.active && v.kind !== 'berat' && v.lx * v.hx < -40);
    env.player = { x: target.lx + target.hx * 14, z: target.lz };
    let closest = Infinity;
    for (let i = 0; i < 300; i += 1) {
      sim.update(1 / 30, env);
      for (const v of sim.vehicles) {
        if (!v.active || Math.abs(v.lz - env.player.z) > v.halfWid + 0.7) continue;
        const along = (env.player.x - v.lx) * v.hx;
        if (along > 0) closest = Math.min(closest, along - v.halfLen);
      }
    }
    expect(closest).toBeGreaterThan(0.6); // di luar jarak bebas collider pemain
    const on = sim.vehicles.filter((v) => v.active);
    for (const a of on) {
      for (const b of on) {
        if (a !== b && a.hx * b.hx + a.hz * b.hz > 0.9 && Math.abs(a.lz - b.lz) < 0.5) {
          expect(Math.abs(a.lx - b.lx)).toBeGreaterThan(a.halfLen + b.halfLen - 0.05);
        }
      }
    }
  });
});

describe('parkir', () => {
  const tile = {
    key: '0_0', water: [],
    buildings: [{ ring: [[60, -12], [140, -12], [140, -3.2], [60, -3.2]] }],
    roads: [road([[-200, 0], [0, 0], [200, 0]]), road([[0, -100], [0, 0], [0, 100]])], // simpang: vertex bersama
  };

  it('deterministik, di bahu jalan, tak kena bangunan/persimpangan/badan jalan lain/kawasan terlarang', () => {
    const slots = parkedSlots(tile, { blocked: (x) => x < -150, avoid: [] });
    expect(slots).toEqual(parkedSlots(tile, { blocked: (x) => x < -150, avoid: [] }));
    expect(slots.length).toBeGreaterThan(10);
    for (const s of slots) {
      const onA = Math.abs(s.z) < 6 && Math.abs(s.x) > 3 + HALF[s.model][1];
      const onB = Math.abs(s.x) < 6 && Math.abs(s.z) > 3 + HALF[s.model][1];
      expect(onA || onB).toBe(true);
      expect(Math.hypot(s.x, s.z)).toBeGreaterThanOrEqual(9);
      expect(s.x).toBeGreaterThanOrEqual(-150);
      expect(s.x > 60 && s.x < 140 && s.z < -3.2 && s.z > -12).toBe(false);
    }
  });
});

describe('rintangan kendaraan di collider', () => {
  it('bergerak: memblok jalan (bukan kamera), ikut berpindah, bisa dicabut', () => {
    const c = createTileCollider();
    const dyn = { n: 1, x: new Float32Array([5]), z: new Float32Array([0]), r: new Float32Array([0.9]) };
    c.setDynamic('a', dyn);
    expect(c.isWalkable(5, 0)).toBe(false);
    expect(c.penetration(5, 0)).toBeGreaterThan(1);
    expect(c.isCameraClear(5, 0)).toBe(true);
    dyn.x[0] = 30;
    expect(c.isWalkable(5, 0)).toBe(true);
    expect(c.isWalkable(30, 0)).toBe(false);
    expect(c.removeDynamic('a')).toBe(true);
    expect(c.isWalkable(30, 0)).toBe(true);
  });

  it('parkir: rintangan rendah tidak menghalangi kamera', () => {
    const c = createTileCollider();
    c.addObstacles('p', [{ x: 0, z: 0, r: 0.9 }], { camera: false });
    expect(c.isWalkable(0, 0)).toBe(false);
    expect(c.isCameraClear(0, 0)).toBe(true);
  });
});

describe('shader cat per instance', () => {
  it.each([true, false])('sisipan batch masih kena (atlas=%s)', (atlas) => {
    const s = { vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
    patchBahan(s, atlas);
    patchBatch(s, atlas);
    expect(s.vertexShader).toContain('getBatchingColor( getIndirectIndex( gl_DrawID ) ).rgb');
    expect(THREE.ShaderChunk.batching_pars_vertex).toContain('vec4 getBatchingColor');
  });
});
