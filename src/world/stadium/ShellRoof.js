/**
 * Atap cincin oval profil lengkung (panel Kalzip putih/silver) + normal map standing seam
 * + listplank GRC di tepi luar & dalam.
 */
import {
  DoubleSide, Group, Mesh, MeshStandardMaterial, Vector2,
} from 'three';
import { COLORS } from '../../config/constants.js';
import { Materials } from '../materials.js';
import { metalSeamTexture, TILE_M } from '../textures/surfaces.js';
import { outerEllipse } from './ovalFrame.js';
import { ROOF_PROFILE, roofYAt } from './profiles.js';
import { buildRingGeometry } from './ringGeometry.js';

const WAVE_REPEAT = 220;          // jumlah gelombang per keliling (standing seam ±4 m)
const ROOF_DEPTH_M = 55;          // perkiraan lebar atap (k 0→1) untuk repeat tekstur arah V
const ROOF_NORMAL_SCALE = 0.45;
const ROOF_ROUGHNESS = 0.4;
const LISTPLANK_HEIGHT = 2.4;
const LISTPLANK_OUTER_K = -0.012;
const LISTPLANK_INNER_K = 1.012;

/**
 * Peta metal standing seam: U geometri = 0..WAVE_REPEAT per keliling, jadi
 * repeat.x = (keliling / tile) / WAVE_REPEAT agar seam tetap tiap 0,4 m;
 * V = 0..1 melintang atap → repeat.y = lebar atap / tile.
 */
function roofSeamMaps() {
  const tile = TILE_M.metalSeam;
  const src = metalSeamTexture();
  const repeatX = outerEllipse().perimeter / tile / WAVE_REPEAT;
  const repeatY = ROOF_DEPTH_M / tile;
  const map = src.map.clone();
  const normalMap = src.normalMap.clone();
  map.repeat.set(repeatX, repeatY);
  normalMap.repeat.set(repeatX, repeatY);
  map.needsUpdate = true;
  normalMap.needsUpdate = true;
  return { map, normalMap };
}

/** Material atap: metal seam (map + normal map seam, menggantikan sinus polos). */
function createRoofMaterial() {
  const mat = new MeshStandardMaterial({
    color: COLORS.roofSilver,
    metalness: 0.6,
    roughness: ROOF_ROUGHNESS,
    ...roofSeamMaps(),
    normalScale: new Vector2(ROOF_NORMAL_SCALE, ROOF_NORMAL_SCALE),
    side: DoubleSide,
  });
  mat.name = 'roof';
  mat.userData.baseRoughness = ROOF_ROUGHNESS;
  return mat;
}

/** Band listplank vertikal pada k tertentu, tepat di bawah tepi atap. */
function createListplank(k, name) {
  const top = roofYAt(Math.min(Math.max(k, 0), 1)) + 0.3;
  const geom = buildRingGeometry({
    profile: [{ k, y: top - LISTPLANK_HEIGHT }, { k, y: top }],
    flip: k > 0.5,
  });
  const mesh = new Mesh(geom, Materials.grc());
  mesh.name = name;
  mesh.castShadow = true;
  return mesh;
}

/** @param {{listplank?:boolean}} opts */
export function createRoof({ listplank = true } = {}) {
  const group = new Group();
  group.name = 'roof';
  const sheet = new Mesh(buildRingGeometry({ profile: ROOF_PROFILE, uvRepeat: WAVE_REPEAT }), createRoofMaterial());
  sheet.name = 'roof-sheet';
  sheet.castShadow = true;
  sheet.receiveShadow = true;
  group.add(sheet);
  if (listplank) {
    group.add(createListplank(LISTPLANK_OUTER_K, 'listplank-outer'));
    group.add(createListplank(LISTPLANK_INNER_K, 'listplank-inner'));
  }
  return group;
}
