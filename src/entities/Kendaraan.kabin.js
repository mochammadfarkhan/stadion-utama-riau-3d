/**
 * Kabin sederhana untuk orang pertama di mobil. Model armada tidak punya interior (dari dalam badannya tidak
 * tergambar, jadi jalan terlihat lewat kaca); tanpa dasbor, pilar, dan setir pemain serasa melayang di atas kap.
 * Semua kotak digabung jadi satu mesh + satu mesh setir (2 draw call, hanya tampil saat orang pertama).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const WARNA = Object.freeze({ dasbor: 0x24272d, lis: 0x15171b, pintu: 0x2e3138, layar: 0x0d2b33 });
const SETIR_MIRING = 0.42;    // rad: bagian atas setir menjauh dari sopir
const SETIR_PUTAR = 3;        // radian setir per radian sudut roda (visual)

const _up = new THREE.Vector3(0, 1, 0);

/** Kotak berwarna verteks di posisi (x, y, z). */
function kotak(w, h, d, x, y, z, warna) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  const c = new THREE.Color(warna);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) col.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Batang dari a ke b (pilar). */
function batang(a, b, tebal, warna) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const g = kotak(tebal, dir.length(), tebal, 0, 0, 0, warna);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(_up, dir.clone().normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}

/**
 * @param {{hw:number, y0:number, z0:number, y1:number, z1:number}} kaca kaca depan (config/kendaraan.js)
 * @param {{x:number, y:number, z:number}} mata mata sopir
 * @returns {{group: THREE.Group, steer(rad:number): void, dispose(): void}}
 */
export function createKabin(kaca, mata) {
  const { hw, y0, z0, y1, z1 } = kaca;
  const dalam = Math.min(0.42, z0 - mata.z - 0.35); // kedalaman dasbor, tidak menabrak sopir
  const atas = Math.max(y0, mata.y - 0.27);          // dasbor tetap terlihat di kabin tinggi (angkot, truk, bus)
  const belakang = mata.z - 0.55;
  const lantai = y0 - 0.75;
  const bagian = [
    kotak(hw * 2 + 0.1, 0.12, dalam, 0, atas - 0.08, z0 - dalam / 2, WARNA.dasbor),        // atas dasbor
    kotak(hw * 2 + 0.1, atas - lantai - 0.13, 0.05, 0, (atas + lantai - 0.13) / 2, z0 - dalam, WARNA.dasbor), // muka
    kotak(0.3, 0.07, 0.09, mata.x, atas + 0.005, z0 - dalam + 0.07, WARNA.lis),             // tudung panel instrumen
    kotak(0.22, 0.04, 0.01, mata.x, atas + 0.005, z0 - dalam + 0.02, WARNA.layar),
    kotak(hw * 2 + 0.2, 0.05, z0 - belakang, 0, lantai, (z0 + belakang) / 2, WARNA.lis),   // lantai
    kotak(hw * 2 + 0.2, 0.05, z1 - belakang, 0, y1 + 0.09, (z1 + belakang) / 2, WARNA.pintu), // plafon
    kotak(hw * 2 + 0.1, 0.07, 0.07, 0, y1 + 0.04, z1, WARNA.lis),                           // lis atas kaca
    kotak(0.2, 0.06, 0.03, 0, y1 - 0.06, z1 + 0.04, WARNA.lis),                             // spion tengah
  ];
  for (const s of [1, -1]) {
    const x = s * (hw + 0.07);
    bagian.push(
      kotak(0.06, y0 - lantai, z0 - belakang, x, (y0 + lantai) / 2 - 0.03, (z0 + belakang) / 2, WARNA.pintu),
      batang(new THREE.Vector3(x, y0 - 0.05, z0), new THREE.Vector3(x, y1 + 0.06, z1), 0.075, WARNA.lis), // pilar A
      batang(new THREE.Vector3(x, y0 - 0.05, belakang), new THREE.Vector3(x, y1 + 0.06, belakang), 0.09, WARNA.lis),
    );
  }
  const badan = mergeGeometries(bagian);
  for (const g of bagian) g.dispose();

  const cincin = new THREE.TorusGeometry(0.18, 0.022, 8, 28).toNonIndexed();
  const jari = [
    kotak(0.34, 0.035, 0.02, 0, 0, 0, WARNA.lis), kotak(0.035, 0.18, 0.02, 0, -0.09, 0, WARNA.lis),
    kotak(0.09, 0.09, 0.03, 0, 0, 0, WARNA.dasbor),
  ].map((g) => g.toNonIndexed());
  const c = new THREE.Color(WARNA.lis);
  const col = new Float32Array(cincin.attributes.position.count * 3);
  for (let i = 0; i < col.length; i += 3) col.set([c.r, c.g, c.b], i);
  cincin.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const roda = mergeGeometries([cincin, ...jari]);
  for (const g of [cincin, ...jari]) g.dispose();

  const bahan = new THREE.MeshLambertMaterial({ vertexColors: true });
  const group = new THREE.Group();
  group.name = 'kabin';
  const poros = new THREE.Group(); // miring; setir berputar di sumbu lokalnya
  poros.position.set(mata.x, mata.y - 0.36, mata.z + 0.5);
  poros.rotation.x = SETIR_MIRING;
  const setir = new THREE.Mesh(roda, bahan);
  poros.add(setir);
  group.add(new THREE.Mesh(badan, bahan), poros);

  return {
    group,
    /** Sudut roda depan (rad, + = kiri). Setir dilihat dari belakang (+Z menjauh): belok kiri = putar berlawanan jarum jam. */
    steer(rad) { setir.rotation.z = -Math.max(-2, Math.min(2, rad * SETIR_PUTAR)); },
    dispose() {
      badan.dispose();
      roda.dispose();
      bahan.dispose();
      group.removeFromParent();
    },
  };
}
