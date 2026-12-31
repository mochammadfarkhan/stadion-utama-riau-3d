/**
 * Model motor & mobil pemain dengan satu antarmuka, dibuat sekali per jenis saat pertama dipakai.
 * Motor: src/shared/kendaraan/motor.js (sudah berpengendara). Mobil: armada (dimuat malas oleh app/garasi.js)
 * + kabin orang pertama. `probes` = titik tabrakan badan panjang (sim/footprint.js).
 */
import * as THREE from 'three';
import { createMotor, MOTOR_COLORS } from '../shared/kendaraan/motor.js';
import { KENDARAAN_BY_ID } from '../config/kendaraan.js';
import { footprintProbes } from '../sim/footprint.js';
import { createKabin } from './Kendaraan.kabin.js';

const WARNA_MOTOR = Object.freeze({ bebek: MOTOR_COLORS[6], matik: MOTOR_COLORS[1], sport: MOTOR_COLORS[0], trail: MOTOR_COLORS[3] });
const SPION = 0.3; // m: ukuran armada termasuk spion; badan untuk tabrakan lebih ramping

function modelMotor(def) {
  const m = createMotor(def.id, { color: WARNA_MOTOR[def.id] });
  return {
    root: m.root,
    eyeHeight: m.eyeHeight,
    probes: null,
    update: (dt, s) => m.update(dt, s),
    setFirstPerson: (on) => m.setRiderVisible(!on),
    dispose: () => m.dispose(),
  };
}

function modelMobil(def, armada) {
  const mesh = armada.createInstances(def.id, 2, 1);
  const warna = armada.colors(def.id);
  mesh.setColorAt(0, new THREE.Color(warna[def.cat % warna.length]));
  mesh.instanceColor.needsUpdate = true;
  const kabin = createKabin(def.kaca, def.mata);
  kabin.group.visible = false;
  const root = new THREE.Group();
  root.name = `mobil:${def.id}`;
  root.add(mesh, kabin.group);
  const size = armada.size(def.id);
  return {
    root,
    eyeHeight: def.mata.y,
    probes: footprintProbes(size.length, size.width - SPION),
    update: (_dt, s) => kabin.steer(s.steer ?? 0),
    setFirstPerson: (on) => { kabin.group.visible = on; },
    dispose() {
      mesh.dispose(); // geometri & bahan armada dipakai bersama
      kabin.dispose();
      root.removeFromParent();
    },
  };
}

export function createVehicleModels() {
  const cache = new Map();
  let armada = null;
  return {
    get armada() { return armada; },
    setArmada(a) { armada = a ?? null; },
    /** Model untuk mode motor/mobil; null untuk mode lain atau mobil yang armadanya belum dimuat. */
    get(id) {
      const def = KENDARAAN_BY_ID[id];
      if (def?.jenis !== 'motor' && !(def?.jenis === 'mobil' && armada)) return null;
      let m = cache.get(id);
      if (!m) {
        m = def.jenis === 'motor' ? modelMotor(def) : modelMobil(def, armada);
        cache.set(id, m);
      }
      return m;
    },
    dispose() {
      for (const m of cache.values()) m.dispose();
      cache.clear();
    },
  };
}
