/**
 * HANYA alat bake GI (R29 B13): dimuat dinamis oleh tools/bake/sekreGi.mjs di dalam halaman game; TIDAK diimpor kode game
 * sehingga tidak ikut bundel. Untuk tiap kelompok cahaya (sore, langit, tl, led): nyalakan hanya kelompok itu pada
 * intensitas nominal (lighting.siapkanBake), sembunyikan NPC, jeda pantulan lantai, lalu bake grid probe three
 * (LightProbeGridWebGL: kubus 16² per probe → SH L2, `bounces` putaran tambahan = multi-bounce) dan baca atlasnya ke CPU.
 * Atlas 3D tidak bisa dibaca langsung (readRenderTargetPixels tak mendukung lapisan 3D), jadi tiap irisan digambar ke
 * target 2D lalu dibaca sekali.
 */
import { DataUtils, FloatType, Mesh, NearestFilter, OrthographicCamera, PlaneGeometry, RGBAFormat, Scene, ShaderMaterial, WebGLRenderTarget } from 'three';
import { LightProbeGridWebGL } from 'three/addons/lighting/LightProbeGridWebGL.js';
import { GI_GRID, giKedalaman } from './giSekre.js';
import { GI_GRUP } from './lighting.js';

const READ_VERT = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';
const READ_FRAG = `
uniform sampler3D tAtlas;
uniform int uBaris0;
uniform int uIris;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) - ivec2(0, uBaris0);
  gl_FragColor = texelFetch(tAtlas, ivec3(p, uIris), 0);
}`;

/** Baca seluruh atlas grid → Uint16Array (half float RGBA, urutan x, y, irisan z: sama dengan Data3DTexture). */
function bacaAtlas(renderer, grid) {
  const [nx, ny, nz] = GI_GRID.resolusi;
  const kedalaman = giKedalaman(nz);
  const rt = new WebGLRenderTarget(nx, ny * kedalaman, {
    type: FloatType, format: RGBAFormat, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter,
  });
  const mat = new ShaderMaterial({
    uniforms: { tAtlas: { value: grid.texture }, uBaris0: { value: 0 }, uIris: { value: 0 } },
    vertexShader: READ_VERT, fragmentShader: READ_FRAG, depthTest: false, depthWrite: false,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), mat);
  const scn = new Scene();
  scn.add(quad);
  const cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const autoClear = renderer.autoClear;
  renderer.autoClear = false;
  for (let k = 0; k < kedalaman; k += 1) {
    rt.viewport.set(0, k * ny, nx, ny);
    renderer.setRenderTarget(rt); // WAJIB tiap irisan: viewport GL baru diambil dari rt.viewport saat setRenderTarget
    mat.uniforms.uBaris0.value = k * ny;
    mat.uniforms.uIris.value = k;
    renderer.render(scn, cam);
  }
  const f = new Float32Array(nx * ny * kedalaman * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, nx, ny * kedalaman, f);
  renderer.setRenderTarget(null);
  renderer.autoClear = autoClear;
  rt.dispose();
  mat.dispose();
  quad.geometry.dispose();
  const half = new Uint16Array(f.length);
  for (let i = 0; i < f.length; i += 1) half[i] = DataUtils.toHalfFloat(Number.isFinite(f[i]) ? Math.min(65000, Math.max(-65000, f[i])) : 0);
  return half;
}

/**
 * @param {{renderer:import('three').WebGLRenderer, scene:import('three').Scene, lighting:object, tlMaterial?:object,
 *   sembunyikan?:import('three').Object3D[], tanpa?:(fn:()=>void)=>void, bounces?:number, cubemapSize?:number,
 *   log?:(grup:string, ms:number)=>void}} o
 * @returns {{grup: Record<string, Uint16Array>}}
 */
export function bakeGiSekre({ renderer, scene, lighting, tlMaterial = null, sembunyikan = [], tanpa = (fn) => fn(), bounces = 2, cubemapSize = 16, log = () => {} }) {
  const [nx, ny, nz] = GI_GRID.resolusi;
  const grid = new LightProbeGridWebGL(...GI_GRID.ukuran, nx, ny, nz);
  grid.position.set(...GI_GRID.pusat);
  grid.updateBoundingBox();
  const grup = {};
  const awal = sembunyikan.map((o) => [o, o.visible]);
  for (const [o] of awal) o.visible = false;
  scene.add(grid); // di dalam scene: putaran bounce membaca atlas putaran sebelumnya sebagai cahaya tak langsung
  try {
    tanpa(() => {
      for (const g of GI_GRUP) {
        const t0 = performance.now();
        lighting.siapkanBake(g, { tlMaterial });
        scene.updateMatrixWorld(true); // scene sekre matrixWorldAutoUpdate=false
        grid.bake(renderer, scene, { bounces, cubemapSize, near: 0.05, far: 30 });
        grup[g] = bacaAtlas(renderer, grid);
        log(g, performance.now() - t0);
      }
    });
  } finally {
    scene.remove(grid);
    for (const [o, v] of awal) o.visible = v;
    grid.dispose();
  }
  return { grup };
}
