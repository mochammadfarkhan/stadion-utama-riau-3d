/**
 * Kilau kain palsu (R29 Jalur B7): sheen murah lewat onBeforeCompile — tepi yang menyamping terhadap kamera (fresnel
 * pangkat 3) mendapat tambahan cahaya difus berwarna bahan, seperti bulu kain/beludru yang menangkap cahaya. Tanpa
 * tekstur, tanpa MeshPhysicalMaterial (sheen fisik lebih mahal). Kunci program per kekuatan agar berbagi shader.
 */
export function pakaiKilauKain(mat, kuat = 0.6) {
  const k = kuat.toFixed(2);
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', /* glsl */`
      {
        float kilau = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 3.0);
        outgoingLight += (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) * kilau * ${k} * 2.0;
      }
      #include <opaque_fragment>`);
  };
  const key = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${key ? key() : ''}|kilau-kain-${k}`;
  mat.needsUpdate = true;
  return mat;
}
