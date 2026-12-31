/**
 * Instance lalu lintas di dua BatchedMesh (mobil, motor). Pemanggil memegang "handle"; tiap frame cukup set matriks
 * dan bentuk (jauh/dekat). BatchedMesh memotong per instance di luar frustum kamera maupun bayangan.
 */
import * as THREE from 'three';
import { motorPaint } from './trafficModels.js';

function createBatch(name, { material, geometries }, capacity) {
  const list = Object.values(geometries);
  const verts = list.reduce((n, g) => n + g.attributes.position.count, 0);
  const indices = list.reduce((n, g) => n + g.index.count, 0);
  const mesh = new THREE.BatchedMesh(capacity, verts, indices, material);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false; // instance berpindah; pemotongan per instance tetap jalan
  mesh.sortObjects = false;
  const ids = {};
  for (const [key, g] of Object.entries(geometries)) ids[key] = mesh.addGeometry(g);
  const free = [];
  const shape = new Array(capacity);
  const white = new THREE.Color(1, 1, 1);
  for (let i = 0; i < capacity; i += 1) {
    const id = mesh.addInstance(0);
    mesh.setColorAt(id, white); // tekstur warna harus ada sebelum shader dikompilasi
    mesh.setVisibleAt(id, false);
    shape[id] = 0;
    free.push(id);
  }
  return { mesh, ids, free, shape };
}

export function createTrafficRender({ models, parent, motorCapacity, carCapacity }) {
  const motor = createBatch('motorLaluLintas', models.motor, motorCapacity);
  const car = createBatch('mobilLaluLintas', models.car, carCapacity);
  parent.add(car.mesh, motor.mesh);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  return {
    meshes: [car.mesh, motor.mesh],
    /** @returns {{batch:object, id:number}|null} handle tersembunyi sampai `place`; null = penuh */
    acquire(isMotor, model, tint) {
      const batch = isMotor ? motor : car;
      const id = batch.free.pop();
      if (id === undefined) return null;
      const palette = models.colors(model);
      const hex = palette[Math.floor(tint * palette.length) % palette.length];
      batch.mesh.setColorAt(id, isMotor ? motorPaint(hex, color) : color.set(hex));
      return { batch, id };
    },
    /** `shape` = kunci geometri (mis. 'matik', 'jauh', 'sedan:d'). */
    place(handle, shape, x, y, z, yaw) {
      const { batch, id } = handle;
      const g = batch.ids[shape];
      if (batch.shape[id] !== g) {
        batch.mesh.setGeometryIdAt(id, g);
        batch.shape[id] = g;
      }
      q.setFromAxisAngle(up, yaw);
      batch.mesh.setMatrixAt(id, m4.compose(p.set(x, y, z), q, one));
      batch.mesh.setVisibleAt(id, true);
    },
    release(handle) {
      handle.batch.mesh.setVisibleAt(handle.id, false);
      handle.batch.free.push(handle.id);
    },
    dispose() {
      for (const b of [car, motor]) {
        b.mesh.removeFromParent();
        b.mesh.dispose();
        b.mesh.material.dispose();
      }
    },
  };
}
