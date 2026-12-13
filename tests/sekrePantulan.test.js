import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createPantulanLantai, updateMirrorCamera } from '../src/interiors/sekre/pantulan.js';
import { createProbeRuang, probeKey } from '../src/interiors/sekre/probeRuang.js';

function kamera(pos, target) {
  const c = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 80);
  c.position.set(...pos);
  c.lookAt(...target);
  c.updateMatrixWorld(true);
  return c;
}

describe('pantulan lantai: kamera cermin', () => {
  const cam = kamera([-0.45, 1.6, -3.35], [0.4, 1.0, 2.0]);

  it('pantulan titik Q tampak di titik lantai P tempat sinar kamera → bayangan-Q memotong lantai', () => {
    const mirror = new THREE.PerspectiveCamera();
    const tex = new THREE.Matrix4();
    expect(updateMirrorCamera(cam, mirror, tex, 0, 0)).toBe(true);
    for (const q of [new THREE.Vector3(1.2, 1.1, 2.4), new THREE.Vector3(-1.5, 0.4, 0.2), new THREE.Vector3(0.3, 2.2, 1.0)]) {
      const bayangan = new THREE.Vector3(q.x, -q.y, q.z);
      const t = cam.position.y / (cam.position.y - bayangan.y);
      const p = cam.position.clone().lerp(bayangan, t); // titik lantai yang menampilkan pantulan q
      expect(p.y).toBeCloseTo(0, 6);
      const uv = p.clone().applyMatrix4(tex); // UV di target pantulan
      const ndc = q.clone().project(mirror); // q dilihat kamera cermin
      expect(uv.x).toBeCloseTo(ndc.x * 0.5 + 0.5, 5);
      expect(uv.y).toBeCloseTo(ndc.y * 0.5 + 0.5, 5);
    }
  });

  it('bidang dekat miring: titik di lantai tepat di batas, yang di atas terlihat, yang di bawah terpotong', () => {
    const mirror = new THREE.PerspectiveCamera();
    updateMirrorCamera(cam, mirror, new THREE.Matrix4(), 0, 0);
    const z = (x, y, zz) => new THREE.Vector3(x, y, zz).project(mirror).z;
    expect(z(0.4, 0, 1.0)).toBeCloseTo(-1, 3);
    expect(z(0.4, 0.5, 1.0)).toBeGreaterThan(-1);
    expect(z(0.4, 0.5, 1.0)).toBeLessThan(1);
    expect(z(0.4, -0.5, 1.0)).toBeLessThan(-1);
  });

  it('kamera di bawah/pada lantai atau ortografik: tidak ada pantulan', () => {
    const mirror = new THREE.PerspectiveCamera();
    expect(updateMirrorCamera(kamera([0, 0.01, 0], [1, 0, 1]), mirror, new THREE.Matrix4())).toBe(false);
    expect(updateMirrorCamera(kamera([0, -1, 0], [1, 0, 1]), mirror, new THREE.Matrix4())).toBe(false);
    const orto = new THREE.OrthographicCamera(-1, 1, 1, -1);
    orto.position.set(0, 3, 0);
    orto.updateMatrixWorld(true);
    expect(updateMirrorCamera(orto, mirror, new THREE.Matrix4())).toBe(false);
  });

  it('bidang bukan y = 0: titik pada bidang itu jatuh di batas dekat', () => {
    const mirror = new THREE.PerspectiveCamera();
    updateMirrorCamera(cam, mirror, new THREE.Matrix4(), 0.5, 0);
    expect(new THREE.Vector3(0.4, 0.5, 1.0).project(mirror).z).toBeCloseTo(-1, 3);
  });
});

describe('pantulan lantai: pengendali', () => {
  it('tanpa renderer: pengendali kosong yang aman', () => {
    const c = createPantulanLantai({ renderer: null, scene: new THREE.Scene() });
    const mat = new THREE.MeshStandardMaterial();
    expect(c.pasang(mat)).toBe(mat);
    c.update(true);
    expect(c.aktif).toBe(false);
    expect(() => c.dispose()).not.toThrow();
  });
});

describe('probe ruang', () => {
  it('probeKey: berubah per jam, TL, dan hujan lebat; stabil di antaranya', () => {
    const a = probeKey({ hour: 12.2, tlOn: false, rain: 0 });
    expect(probeKey({ hour: 12.9, tlOn: false, rain: 0.1 })).toBe(a);
    expect(probeKey({ hour: 13.1, tlOn: false, rain: 0 })).not.toBe(a);
    expect(probeKey({ hour: 12.2, tlOn: true, rain: 0 })).not.toBe(a);
    expect(probeKey({ hour: 12.2, tlOn: false, rain: 0.8 })).not.toBe(a);
    expect(probeKey({ hour: 24.5, tlOn: false, rain: 0 })).toBe(probeKey({ hour: 0.5, tlOn: false, rain: 0 }));
    expect(probeKey({ hour: NaN, tlOn: false, rain: 0 })).toBe(probeKey({ hour: 0, tlOn: false, rain: 0 }));
  });

  it('tanpa renderer: pengendali kosong yang aman', () => {
    const p = createProbeRuang({ renderer: null, scene: new THREE.Scene() });
    const mat = new THREE.MeshStandardMaterial();
    expect(p.pasang(mat, 2)).toBe(mat);
    expect(mat.envMap).toBeNull();
    expect(() => { p.update(0.016, { aktif: true, hour: 12, tlOn: false, rain: 0 }); p.ubah(); p.dispose(); }).not.toThrow();
  });
});
