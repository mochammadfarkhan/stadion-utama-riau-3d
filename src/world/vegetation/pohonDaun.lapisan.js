/**
 * Lapisan gambar pohonDaun: tiga BatchedMesh daun (LOD 0/1/2) + satu BatchedMesh kulit kayu, material angin + tembus
 * cahaya, bayangan ber-alpha. Semua sumber daya milik `scope` sendiri dan lepas saat mode realistis mati.
 */
import { BatchedMesh, Color, DoubleSide, MeshBasicMaterial, MeshLambertMaterial } from 'three';
import { createResourceScope, withScope } from '../../engine/ResourceScope.js';
import { pbrSurfaceMaterial } from '../textures/pbrMaterials.js';
import { applyWind, createWindDepthMaterial } from '../shaders/wind.js';
import { BENTUK, crownCards, crownCore, frondCrown, shadowGeometry, trunkGeometry } from './pohonDaun.geo.js';
import { ALPHA_CUT } from './pohonDaun.atlas.js';

/** Kapasitas instans per LOD (tree budget) — LOD0 sengaja kecil untuk membatasi overdraw. */
export const KAPASITAS = Object.freeze([36, 520, 2600]);
/** Kapasitas pohon di peta bayangan (dekat pemain). */
export const KAPASITAS_BAYANGAN = 900;
const WIND = Object.freeze({ weightMode: 'height', heightMin: 1, heightMax: 12, amplitude: 0.45 });
const BARK_COLOR = 0xbcaa96;

/** Angin wind.js + posisi dunia BatchedMesh; daun tambah getar kecil dan cahaya tembus dari belakang. */
function patch(material, leaf) {
  applyWind(material, WIND);
  const wind = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    wind(shader, renderer);
    shader.vertexShader = shader.vertexShader.replace(
      'vec4 wWorld4 = modelMatrix * vec4(position, 1.0);',
      '#ifdef USE_BATCHING\n    vec4 wWorld4 = modelMatrix * batchingMatrix * vec4(position, 1.0);\n  #else\n    vec4 wWorld4 = modelMatrix * vec4(position, 1.0);\n  #endif',
    );
    if (!leaf) return;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      'transformed += sin(uWindTime * 5.0 + dot(position, vec3(7.1, 3.3, 5.7))) * 0.07 * uWindStrength * vec3(0.5, 1.0, 0.5);\n#include <project_vertex>',
    );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n#ifdef DOUBLE_SIDED\n  normal *= faceDirection;\n#endif')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
{
  float tembus = pow(max(dot(-normalize(vViewPosition), directionalLights[0].direction), 0.0), 3.0);
  reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(1.1, 1.25, 0.5) * directionalLights[0].color * (0.03 + 0.28 * tembus);
}
#endif`);
  };
  material.customProgramCacheKey = () => `pohonDaun:${leaf ? 'daun' : 'kulit'}:${material.type}`;
  material.userData.pbr = true; // dilewati styleMaterial
  return material;
}

function batched(capacity, geoms, material, name) {
  let verts = 0;
  let idx = 0;
  for (const g of geoms.values()) { verts += g.getAttribute('position').count; idx += g.index.count; }
  const mesh = new BatchedMesh(capacity, verts, idx, material);
  mesh.name = name;
  mesh.userData.ids = new Map();
  for (const [key, g] of geoms) mesh.userData.ids.set(key, mesh.addGeometry(g));
  geoms.forEach((g) => g.dispose());
  const first = mesh.userData.ids.values().next().value;
  const white = new Color(1, 1, 1);
  for (let i = 0; i < capacity; i += 1) {
    mesh.addInstance(first);
    mesh.setColorAt(i, white);
    mesh.setVisibleAt(i, false);
  }
  mesh.frustumCulled = false; // culling per instans oleh BatchedMesh
  mesh.receiveShadow = true;
  return mesh;
}

/** Catat posisi kamera game (dunia) tiap kali lapisan digambar; dipakai memilih LOD. */
function recordEye(mesh, eye) {
  const cull = mesh.onBeforeRender;
  mesh.onBeforeRender = function record(renderer, scene, camera, ...rest) {
    if (scene && camera.isPerspectiveCamera) eye.setFromMatrixPosition(camera.matrixWorld);
    cull.call(this, renderer, scene, camera, ...rest);
  };
}

/** BatchedMesh yang hanya digambar di peta bayangan (three memanggil onBeforeShadow → onBeforeRender dengan scene null). */
function shadowOnly(mesh) {
  const cull = mesh.onBeforeRender;
  mesh.onBeforeRender = function onlyShadow(renderer, scene, ...rest) {
    if (scene === null) cull.call(this, renderer, scene, ...rest);
    else this._multiDrawCount = 0; // hasil seleksi bayangan dihitung ulang tiap pass bayangan
  };
}

/**
 * @param {import('three').Texture} atlas
 * @param {import('three').Object3D} scene
 * @param {import('three').Vector3} eye diisi posisi kamera
 */
export function createLapisan(atlas, scene, eye) {
  const scope = createResourceScope('pohonDaun');
  return withScope(scope, () => {
    const own = (key, res) => scope.get(`pohonDaun:${key}`, () => res, { dispose: (r) => r.dispose() });
    own('atlas-dipakai', { dispose() {} });
    const leafMat = own('daun', patch(new MeshLambertMaterial({ map: atlas, vertexColors: true, alphaTest: ALPHA_CUT, side: DoubleSide }), true));
    leafMat.alphaToCoverage = true;
    leafMat.shadowSide = DoubleSide;
    const depth = own('depth', patch(createWindDepthMaterial(WIND), true));
    depth.map = atlas;
    depth.alphaTest = ALPHA_CUT;
    depth.side = DoubleSide;
    const barkMat = own('kulit', patch(pbrSurfaceMaterial('bark', { color: BARK_COLOR }), false));
    const names = Object.keys(BENTUK);
    const leaves = [0, 1, 2].map((lod) => {
      const geoms = new Map(names.map((n) => [n, crownCards(n, lod)]));
      geoms.set('pelepah', frondCrown(lod));
      const mesh = own(`lod${lod}`, batched(KAPASITAS[lod], geoms, leafMat, `daunPohonLod${lod}`));
      mesh.receiveShadow = lod === 0;
      mesh.renderOrder = 1; // sesudah semua benda buram: early-z membuang fragmen daun yang tertutup
      mesh.sortObjects = true; // depan → belakang
      recordEye(mesh, eye);
      scene.add(mesh);
      return mesh;
    });
    const trunks = new Map();
    for (const n of names) { trunks.set(`${n}:0`, trunkGeometry(n, true)); trunks.set(`${n}:1`, trunkGeometry(n, false)); }
    const bark = own('batang', batched(KAPASITAS[0] + KAPASITAS[1] + KAPASITAS[2], trunks, barkMat, 'batangPohonDaun'));
    bark.sortObjects = false;
    scene.add(bark);
    // inti tajuk buram: slot 0..K0-1 = pasangan LOD0, K0.. = pasangan LOD1
    const cores = new Map();
    for (const n of names) { cores.set(`${n}:0`, crownCore(n, 0)); cores.set(`${n}:1`, crownCore(n, 1)); }
    const coreMat = own('inti', patch(new MeshLambertMaterial({ map: atlas, vertexColors: true }), false));
    const core = own('tajuk-inti', batched(KAPASITAS[0] + KAPASITAS[1], cores, coreMat, 'intiPohonDaun'));
    core.receiveShadow = false;
    core.sortObjects = false;
    recordEye(core, eye);
    scene.add(core);
    // pelempar bayangan: tak digambar di layar (jumlah gambar dinolkan), hanya di peta bayangan
    const casters = new Map([...names, 'pelepah'].map((n) => [n, shadowGeometry(n)]));
    const hidden = own('tak-terlihat', new MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    const shade = own('bayangan', batched(KAPASITAS_BAYANGAN, casters, hidden, 'bayanganPohonDaun'));
    shade.castShadow = true;
    shade.receiveShadow = false;
    shade.customDepthMaterial = depth;
    shade.sortObjects = false;
    shadowOnly(shade);
    scene.add(shade);
    return {
      leaves,
      bark,
      core,
      shade,
      dispose() {
        for (const m of [...leaves, bark, core, shade]) m.removeFromParent();
        scope.dispose();
      },
    };
  });
}
