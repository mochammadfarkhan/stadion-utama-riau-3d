/**
 * Frustum culling untuk karakter ber-skin. Bola pembatas SkinnedMesh dihitung dari satu pose saja, jadi dulu culling-nya
 * dimatikan dan SEMUA orang digambar walau di belakang kamera. Di sini bola pose rest dilonggarkan sampai memuat semua pose
 * (rebahan, duduk, lengan terentang) lalu dibagi semua salinan karakter yang sama. Bayangan aman: pass bayangan memakai
 * frustum lampunya sendiri. Matriks tulang harus sudah mutakhir saat dipanggil.
 */
const SLACK_M = 1.8; // perpindahan terjauh satu bagian badan dari pose rest: kepala/kerudung saat rebahan (±1,7 m)
const spheres = new WeakMap(); // geometri (dibagi antar salinan) -> Sphere longgar

/** @param {import('three').SkinnedMesh} mesh */
export function enableSkinnedCulling(mesh) {
  let sphere = spheres.get(mesh.geometry);
  if (!sphere) {
    mesh.computeBoundingSphere();
    sphere = mesh.boundingSphere;
    if (sphere.radius > 0) sphere.radius += SLACK_M / mesh.matrixWorld.getMaxScaleOnAxis();
    spheres.set(mesh.geometry, sphere);
  }
  mesh.boundingSphere = sphere;
  mesh.frustumCulled = sphere.radius > 0;
}
