/**
 * Geometri & bahan lalu lintas untuk dua BatchedMesh (mobil, motor): semua jenis dan tingkat detail masing-masing
 * satu draw call. Cat per instance: mobil lewat atlas armada, motor lewat topeng cat per verteks (aCat).
 * Motor jauh memakai bentuk ±200 segitiga (model rinci ±6,6 rb hanya dekat kamera).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadArmada, MOBIL_IDS } from '../shared/kendaraan/armada.js';
import { motorGeometry, MOTOR_COLORS } from '../shared/kendaraan/motor.js';
import { createBahanKendaraan } from '../shared/kendaraan/bahan.js';

export const MOTOR_NEAR = Object.freeze(['matik', 'bebek', 'sport']);
export const PARKED_NEAR = Object.freeze(['matik', 'bebek']);
export const PROXY = Object.freeze({ rider: 'jauh', parked: 'jauh:p' });

/** Tambalan shader warna instance BatchedMesh (sesudah patchBahan). */
export function patchBatch(shader, atlas) {
  const colorAt = 'getBatchingColor( getIndirectIndex( gl_DrawID ) ).rgb';
  const body = atlas
    ? `vCat = ${colorAt};\n  vColor.rgb = color.rgb;`
    : `vColor.rgb = color.rgb * mix( vec3( 1.0 ), ${colorAt}, aCat );`;
  shader.vertexShader = shader.vertexShader.replace('vCat = vec3( 1.0 );', `vCat = vec3( 1.0 );
#ifdef USE_BATCHING_COLOR
  ${body}
#endif`);
  if (!atlas) shader.vertexShader = `attribute float aCat;\n${shader.vertexShader}`;
}

export function createBatchMaterial({ map = null, name }) {
  const mat = createBahanKendaraan({ map, name });
  const base = mat.onBeforeCompile;
  const atlas = Boolean(map);
  mat.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer);
    patchBatch(shader, atlas);
  };
  mat.customProgramCacheKey = () => (atlas ? 'lalulintas-atlas' : 'lalulintas-polos');
  return mat;
}

/** Geometri motor dengan topeng cat: verteks yang berbeda antara cat putih dan hitam = ikut warna instance. */
export function paintable(id, rider) {
  const white = motorGeometry(id, '#ffffff', { rider }).geometry;
  const black = motorGeometry(id, '#000000', { rider }).geometry;
  const a = white.getAttribute('color').array;
  const b = black.getAttribute('color').array;
  const mask = new Float32Array(a.length / 3);
  for (let i = 0; i < mask.length; i += 1) mask[i] = a[i * 3] !== b[i * 3] || a[i * 3 + 1] !== b[i * 3 + 1] || a[i * 3 + 2] !== b[i * 3 + 2] ? 1 : 0;
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'aSurf', 'color']) g.setAttribute(name, white.getAttribute(name));
  g.setAttribute('aCat', new THREE.BufferAttribute(mask, 1));
  g.setIndex(white.index);
  return g;
}

/** Motor sederhana (maju +Z) dengan atribut bertipe sama seperti motorGeometry. */
export function proxyMotor(rider) {
  const parts = [];
  const add = (geo, color, { cat = 0, glow = 0 } = {}) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    const n = g.attributes.position.count;
    const c = cat ? new THREE.Color(0.88, 0.88, 0.88) : new THREE.Color(color);
    const col = new Uint16Array(n * 3);
    const surf = new Float32Array(n * 3);
    const nor = new Int16Array(n * 3);
    for (let i = 0; i < n; i += 1) {
      col.set([c.r * 65535, c.g * 65535, c.b * 65535], i * 3);
      surf.set([0.2, glow, 0], i * 3);
      const src = g.attributes.normal;
      nor.set([src.getX(i) * 32767, src.getY(i) * 32767, src.getZ(i) * 32767], i * 3);
    }
    g.deleteAttribute('uv');
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    g.setAttribute('aSurf', new THREE.BufferAttribute(surf, 3));
    g.setAttribute('aCat', new THREE.BufferAttribute(new Float32Array(n).fill(cat), 1));
    parts.push(g);
  };
  const box = (w, h, d, x, y, z, color, opts) => add(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color, opts);
  for (const z of [0.66, -0.6]) add(new THREE.CylinderGeometry(0.27, 0.27, 0.12, 8).rotateZ(Math.PI / 2).translate(0, 0.27, z), '#15161a');
  box(0.32, 0.3, 1.05, 0, 0.6, -0.04, '', { cat: 1 }); // badan
  box(0.3, 0.46, 0.16, 0, 0.82, 0.5, '', { cat: 1 }); // tameng depan
  box(0.66, 0.07, 0.07, 0, 1.08, 0.46, '#1b1c20'); // setang
  box(0.16, 0.1, 0.05, 0, 0.93, 0.6, '#fff2c8', { glow: 1 });
  box(0.14, 0.08, 0.05, 0, 0.74, -0.58, '#ff2a1a', { glow: 1 });
  if (rider) {
    box(0.36, 0.18, 0.5, 0, 0.9, -0.1, '#2b3142'); // paha
    box(0.32, 0.46, 0.15, 0, 0.64, 0.17, '#2b3142'); // betis
    box(0.42, 0.6, 0.25, 0, 1.28, -0.24, '#4a5568'); // badan atas
    box(0.27, 0.27, 0.29, 0, 1.73, -0.17, '', { cat: 1 }); // helm
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.setIndex([...Array(merged.attributes.position.count).keys()]);
  return merged;
}

/** Warna cat motor seperti yang dipanggang motorGeometry (sedikit diredam). */
export function motorPaint(hex, out = new THREE.Color()) {
  out.set(hex);
  const lum = out.r * 0.2126 + out.g * 0.7152 + out.b * 0.0722;
  return out.setRGB(out.r * 0.88 + lum * 0.12, out.g * 0.88 + lum * 0.12, out.b * 0.88 + lum * 0.12);
}

/**
 * @param {{baseUrl?: string, load?: typeof loadArmada}} [opts]
 * @returns {Promise<{motor: {material: THREE.Material, geometries: Record<string, THREE.BufferGeometry>},
 *   car: {material: THREE.Material, geometries: Record<string, THREE.BufferGeometry>},
 *   colors(model: string): string[]}>} kunci mobil: `<id>` = jauh, `<id>:d` = dekat
 */
export async function loadTrafficModels({ baseUrl = '/', load = loadArmada } = {}) {
  const armada = await load({ baseUrl });
  const carGeo = {};
  let map = null;
  for (const id of MOBIL_IDS) {
    for (const [level, key] of [[0, id], [1, `${id}:d`]]) {
      const mesh = armada.createInstances(id, level, 1);
      carGeo[key] = mesh.geometry;
      map ??= mesh.material.map;
      mesh.dispose();
    }
  }
  const motorGeo = { [PROXY.rider]: proxyMotor(true), [PROXY.parked]: proxyMotor(false) };
  for (const id of MOTOR_NEAR) motorGeo[id] = paintable(id, true);
  for (const id of PARKED_NEAR) motorGeo[`${id}:p`] = paintable(id, false);
  return {
    motor: { material: createBatchMaterial({ name: 'motorLaluLintas' }), geometries: motorGeo },
    car: { material: createBatchMaterial({ map, name: 'armadaLaluLintas' }), geometries: carGeo },
    colors: (model) => (MOBIL_IDS.includes(model) ? armada.colors(model) : [...MOTOR_COLORS]),
  };
}
