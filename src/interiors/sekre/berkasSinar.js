/**
 * Berkas sinar volumetrik murah (R29 Jalur B4): dua prisma (bukaan jendela kiri bertirai + pintu) diproyeksikan dari
 * posisi SOROT_SORE sampai lantai, satu geometri/draw call, blend tambah, tanpa tulis kedalaman. Fragmen menghitung
 * titik asal sinar di bidang dinding depan → garis bilah tirai (hanya di jendela), pudar sepanjang berkas, tepi lembut
 * (sudut pandang), dan "debu" berdenyut pelan. Kekuatan 0 = tidak terlihat; fx mati (Rendah) = visible false.
 */
import * as THREE from 'three';
import { WINDOW, DOOR } from './data.js';

const MAX_LEN = 5.5;

/** Ujung sinar dari sudut c menjauhi titik lampu L sampai lantai (y = 0) atau MAX_LEN. Murni. */
export function beamEnd(L, c, maxLen = MAX_LEN) {
  const d = [c[0] - L[0], c[1] - L[1], c[2] - L[2]];
  const n = Math.hypot(...d) || 1;
  const u = d.map((v) => v / n);
  const tFloor = u[1] < -1e-4 ? -c[1] / u[1] : maxLen;
  const t = Math.min(maxLen, Math.max(0, tFloor));
  return [c[0] + u[0] * t, c[1] + u[1] * t, c[2] + u[2] * t];
}

/** Prisma tanpa tutup dari persegi bukaan (4 sudut berurutan) → [posisi, panjang 0..1] untuk tiap verteks. */
function prism(L, corners, pos, len) {
  const ends = corners.map((c) => beamEnd(L, c));
  for (let i = 0; i < 4; i += 1) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    const ea = ends[i];
    const eb = ends[(i + 1) % 4];
    pos.push(...a, ...b, ...eb, ...a, ...eb, ...ea);
    len.push(0, 0, 1, 0, 1, 1);
  }
}

const VERT = /* glsl */`
attribute float aLen;
varying vec3 vW;
varying vec3 vN;
varying float vLen;
void main() {
  vLen = aLen;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */`
uniform vec3 uL;
uniform vec3 uWarna;
uniform float uKuat;
uniform float uT;
varying vec3 vW;
varying vec3 vN;
varying float vLen;
void main() {
  float s = (ZWIN - uL.z) / (vW.z - uL.z);
  vec2 o = uL.xy + (vW.xy - uL.xy) * s;
  float jendela = step(WX0, o.x) * step(o.x, WX1);
  float bilah = mix(1.0, smoothstep(0.1, 0.35, abs(fract(o.x / 0.1) - 0.5)), jendela);
  float fade = (1.0 - vLen) * smoothstep(0.0, 0.1, vLen);
  vec3 V = normalize(cameraPosition - vW);
  float soft = pow(abs(dot(normalize(vN), V)), 1.2);
  float debu = 0.8 + 0.2 * sin(uT * 0.6 + vW.y * 3.1 + vW.x * 2.3);
  float dekat = smoothstep(0.4, 1.8, distance(cameraPosition, vW)); // kamera di dalam berkas: tidak membasuh layar
  float pintu = mix(0.4, 1.0, jendela);
  gl_FragColor = vec4(uWarna * (uKuat * fade * soft * bilah * debu * dekat * pintu), 1.0);
}`;

/** @param {number[]} L posisi sumber (ruang-lokal), mis. SOROT_SORE.pos */
export function createBerkasSinar(L) {
  const w0 = WINDOW.x - WINDOW.w / 2;
  const w1 = WINDOW.x + WINDOW.w / 2;
  const z = WINDOW.z + 0.02;
  const pos = [];
  const len = [];
  prism(L, [[w0, WINDOW.sill, z], [w1, WINDOW.sill, z], [w1, WINDOW.sill + WINDOW.h, z], [w0, WINDOW.sill + WINDOW.h, z]], pos, len);
  prism(L, [[DOOR.x0, 0.02, z], [DOOR.x1, 0.02, z], [DOOR.x1, DOOR.h, z], [DOOR.x0, DOOR.h, z]], pos, len);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aLen', new THREE.Float32BufferAttribute(len, 1));
  geo.computeVertexNormals();
  const f = (v) => v.toFixed(3);
  const mat = new THREE.ShaderMaterial({
    name: 'sekre:berkas-sinar',
    uniforms: { uL: { value: new THREE.Vector3(...L) }, uWarna: { value: new THREE.Color(0xffc48a) }, uKuat: { value: 0 }, uT: { value: 0 } },
    defines: { ZWIN: f(z), WX0: f(w0), WX1: f(w1) },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'berkas-sinar';
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.visible = false;
  return {
    mesh,
    /** @param {number} kuat 0.. (0 = sembunyi) @param {number} t detik @param {boolean} fx */
    update(kuat, t, fx = true) {
      mat.uniforms.uKuat.value = kuat;
      mat.uniforms.uT.value = t;
      mesh.visible = fx && kuat > 0.002;
    },
  };
}
