/**
 * Isi stadion tidak digambar saat kamera di luar dan rendah: fasad menutupinya (±1 juta segitiga, ±70 draw call).
 * Menggabungkan dua sisi: isi region (kursi, lapangan, lintasan, patung) dan entitas (penonton, pemain bola, pelari lintasan).
 */
import * as THREE from 'three';
import { interiorVisible } from '../world/stadium/interiorSight.js';
import { applyFarHidden } from '../regions/stadion/farDetail.js';

/** @param {{app:object, region:() => object|null, frame:object, ents:object}} opts region: region stadion yang sedang terpasang */
export function setupStadiumInterior({ app, region, frame, ents }) {
  const cam = new THREE.Vector3();
  const people = [ents.match.group, ents.runners.group, ents.crowd.spectatorGroup].filter(Boolean);
  let hidden = false;
  app.addSystem({
    id: 'stadiumInterior',
    phase: 'ui', // setelah kamera & gerbang jauh region diperbarui, sebelum render
    update() {
      app.view.camera.getWorldPosition(cam);
      const p = frame.toLocal(cam.x, cam.z);
      const next = !interiorVisible(p.x, cam.y - (frame.placement.y ?? 0), p.z);
      region()?.setInteriorHidden(next); // tiap frame: region bisa dipasang ulang
      if (next === hidden) return;
      hidden = next;
      applyFarHidden(people, hidden);
    },
  });
}
