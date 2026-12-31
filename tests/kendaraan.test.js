import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { patchBahan } from '../src/shared/kendaraan/bahan.js';
import { loadArmada, MOBIL_IDS } from '../src/shared/kendaraan/armada.js';
import { createMotor, motorGeometry, MOTOR_IDS } from '../src/shared/kendaraan/motor.js';

describe('bahan kendaraan', () => {
  it.each([true, false])('semua sisipan shader masih kena di three yang terpasang (atlas=%s)', (atlas) => {
    const s = { vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
    patchBahan(s, atlas);
    expect(s.vertexShader).toContain('vSurf = aSurf;');
    expect(s.fragmentShader).toContain('#define RE_Direct RE_Direct_Kendaraan');
    expect(s.fragmentShader).toContain('totalEmissiveRadiance = diffuseColor.rgb * vSurf.y * emissive;');
    expect(s.fragmentShader).toContain('outgoingLight += reflectedLight.directSpecular;');
    expect(s.fragmentShader).toContain(atlas ? 'gKilap = mix( vSurf.x, 1.0, kaca );' : 'gKilap = vSurf.x;');
    expect(THREE.ShaderChunk.lights_lambert_pars_fragment).toContain('void RE_Direct_Lambert(');
  });
});

/** GLB tiruan: kerucut yang ujungnya (moncong) menghadap -Z, seperti model asli. */
function gltfTiruan() {
  const scene = new THREE.Group();
  scene.userData.surf = [[0.27, 0.34, 0, 1]];
  for (const id of MOBIL_IDS) {
    for (const level of [0, 1, 2]) {
      const g = new THREE.ConeGeometry(1, 4, 4).rotateX(-Math.PI / 2).translate(0.3, 2, 0.5);
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 4), 4));
      const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
      mesh.name = `${id}_${level}`;
      scene.add(mesh);
    }
  }
  return { scene };
}

describe('armada', () => {
  it('gagal → cache dibuang; berhasil → satu muatan bersama, maju +Z, alas y=0, terpusat', async () => {
    await expect(loadArmada({ loadGltf: () => Promise.reject(new Error('putus')) })).rejects.toThrow('putus');
    let url = null;
    const janji = loadArmada({ baseUrl: '/g/', loadGltf: (u) => { url = u; return Promise.resolve(gltfTiruan()); } });
    expect(loadArmada()).toBe(janji);
    const armada = await janji;
    expect(url).toBe('/g/models/kendaraan/armada.glb');

    const mesh = armada.createInstances('angkot', 2, 3);
    expect(mesh.isInstancedMesh).toBe(true);
    expect(mesh.instanceColor.count).toBe(3);
    const box = new THREE.Box3().setFromBufferAttribute(mesh.geometry.attributes.position);
    expect(box.min.y).toBeCloseTo(0);
    expect(box.min.x + box.max.x).toBeCloseTo(0);
    expect(box.min.z + box.max.z).toBeCloseTo(0);
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i += 1) if (p.getZ(i) > box.max.z - 0.01) expect(p.getX(i)).toBeCloseTo(0); // moncong di +Z
    expect(armada.size('angkot').length).toBeCloseTo(4);
    expect(armada.colors('bus').length).toBeGreaterThan(1);
    expect(() => armada.createInstances('becak', 0, 1)).toThrow(RangeError);
    expect(() => armada.createInstances('bus', 7, 1)).toThrow(RangeError);
  });
});

describe('motor', () => {
  const rodaDepan = (root) => {
    root.updateMatrixWorld(true);
    const steer = root.children[0].children[0].children.find((o) => !o.isMesh && o.position.z < 0);
    return steer.children.at(-1).getWorldPosition(new THREE.Vector3());
  };

  it.each(MOTOR_IDS)('%s: statis beralas y=0 dan di-cache; animasi condong & pengendara bisa disembunyikan', (id) => {
    const a = motorGeometry(id, '#ff0000');
    expect(motorGeometry(id, '#ff0000').geometry).toBe(a.geometry);
    a.geometry.computeBoundingBox();
    const { min, max } = a.geometry.boundingBox;
    expect(min.y).toBeCloseTo(0, 2);
    expect(max.z - min.z).toBeGreaterThan(1.8);
    expect(max.z - min.z).toBeLessThan(2.5);

    for (const detail of ['low', 'std', 'hd']) {
      const m = createMotor(id, { detail, rider: false });
      const scene = new THREE.Scene().add(m.root);
      expect(rodaDepan(m.root).z).toBeGreaterThan(0.5); // roda depan di +Z
      const orang = m.root.children[0].children[0].children.at(-1);
      expect(orang.visible).toBe(false);
      m.setRiderVisible(true);
      expect(orang.visible).toBe(true);
      expect(orang.children.length).toBeGreaterThan(1);
      m.update(0.1, { v: 12, lean: -0.3, braking: true });
      m.update(0.1, { v: 30, lean: 0.2 });
      expect(m.root.children[0].rotation.z).toBeCloseTo(0.2);
      expect(m.eyeHeight).toBeGreaterThan(1.2);
      m.dispose();
      expect(scene.children).toHaveLength(0);
    }
  });

  it('menolak id tak dikenal', () => {
    expect(() => createMotor('becak')).toThrow(RangeError);
    expect(() => motorGeometry('becak')).toThrow(RangeError);
  });
});
