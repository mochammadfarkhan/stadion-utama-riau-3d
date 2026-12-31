/**
 * Bahan kendaraan: Lambert (ikut cahaya, bayangan, dan kabut scene) ditambah sedikit kilap dan lampu yang menyala.
 * Atribut verteks aSurf = (kilap, pijar, ikutCat). Dengan `map` (atlas armada), alfa atlas berarti:
 * 1 = ikut warna instance, 0,5 = warna sendiri, 0,2 = kaca. Tanpa `map` (motor) warna sudah ada di verteks.
 * `userData.nightEmissive` dibaca registry lampu malam (time.registerEmissive) bila mesh didaftarkan.
 */
import * as THREE from 'three';

/** Kekuatan lampu (emissiveIntensity) siang dan malam. */
export const PIJAR = Object.freeze({ siang: 0.35, malam: 2.4 });

/**
 * Sifat permukaan → kilap 0..1. Makin halus makin mengilap; logam dan lapisan bening menambah.
 * @param {number} kasar 0..1
 */
export function kilapDari(kasar, logam = 0, bening = 0) {
  const t = Math.min(1, Math.max(0, (kasar - 0.1) / 0.55));
  return (1 - t * t * (3 - 2 * t)) * (0.6 + 0.4 * Math.min(1, Math.max(logam, bening)));
}

const ganti = (src, chunk, isi) => src.replace(`#include <${chunk}>`, isi);

/** Tambal shader Lambert bawaan three (diekspor agar tes memastikan semua sisipan masih kena setelah naik versi). */
export function patchBahan(shader, atlas) {
  shader.vertexShader = `attribute vec3 aSurf;
varying vec3 vSurf;
varying vec3 vCat;
${ganti(shader.vertexShader, 'color_vertex', `#include <color_vertex>
  vSurf = aSurf;
  vCat = vec3( 1.0 );
${atlas ? `  #ifdef USE_INSTANCING_COLOR
    vCat = instanceColor.rgb;
    vColor.rgb = color.rgb; // warna instance hanya untuk bagian bercat (lihat fragment)
  #endif` : ''}`)}`;

  let f = `varying vec3 vSurf;
varying vec3 vCat;
float gKilap = 0.0;
${shader.fragmentShader}`;
  // kilap matahari & lampu: ditambahkan per sumber cahaya, jadi ikut tertutup bayangan
  f = ganti(f, 'lights_lambert_pars_fragment', `#include <lights_lambert_pars_fragment>
void RE_Direct_Kendaraan( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Lambert( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  float kilat = pow( saturate( dot( reflect( - geometryViewDir, geometryNormal ), directLight.direction ) ), 48.0 );
  reflectedLight.directSpecular += directLight.color * kilat * gKilap * 0.12;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Kendaraan`);
  if (atlas) {
    f = ganti(f, 'map_fragment', `vec4 tx = texture2D( map, vMapUv );
  float kaca = 1.0 - smoothstep( 0.24, 0.36, tx.a );
  diffuseColor.rgb *= tx.rgb * mix( vec3( 1.0 ), vCat, vSurf.z * clamp( tx.a * 2.0 - 1.0, 0.0, 1.0 ) );
  gKilap = mix( vSurf.x, 1.0, kaca );`);
  }
  f = ganti(f, 'color_fragment', `#include <color_fragment>
${atlas ? '' : '  gKilap = vSurf.x;'}`);
  f = ganti(f, 'emissivemap_fragment', 'totalEmissiveRadiance = diffuseColor.rgb * vSurf.y * emissive;');
  // pantulan langit palsu di sudut landai
  f = ganti(f, 'opaque_fragment', `outgoingLight += reflectedLight.directSpecular;
  float tepi = 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) );
  outgoingLight += irradiance * RECIPROCAL_PI * gKilap * ( 0.04 + 0.45 * tepi * tepi * tepi );
  #include <opaque_fragment>`);
  shader.fragmentShader = f;
}

/**
 * @param {{map?: THREE.Texture|null, name?: string, pijar?: number}} [opts] pijar tetap (mis. lampu rem) bila diberikan
 * @returns {THREE.MeshLambertMaterial}
 */
export function createBahanKendaraan({ map = null, name = 'kendaraan', pijar } = {}) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, map, emissive: 0xffffff, emissiveIntensity: pijar ?? PIJAR.siang });
  mat.name = name;
  mat.userData.nightEmissive = { on: pijar ?? PIJAR.malam, off: pijar ?? PIJAR.siang };
  const atlas = Boolean(map);
  mat.onBeforeCompile = (shader) => patchBahan(shader, atlas);
  mat.customProgramCacheKey = () => (atlas ? 'kendaraan-atlas' : 'kendaraan');
  return mat;
}
