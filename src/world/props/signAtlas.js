/**
 * Satukan papan teks (`sign-panel` dari Signage.createSign, satu kanvas per papan) menjadi satu mesh + satu tekstur atlas,
 * supaya 12 papan nomor gate = 1 draw call. Tampilan tidak berubah: piksel kanvas disalin 1:1.
 */
import { CanvasTexture, Matrix4, Mesh, MeshLambertMaterial, SRGBColorSpace } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const COLUMNS = 2;

/** Susun ukuran kanvas ke kolom terpendek. @returns {{width:number, height:number, cells:Array<{x:number,y:number,w:number,h:number}>}} */
export function packColumns(sizes, columns = COLUMNS) {
  const colW = Math.max(...sizes.map((s) => s.w));
  const used = Array.from({ length: Math.min(columns, sizes.length) }, () => 0);
  const cells = sizes.map(({ w, h }) => {
    const c = used.indexOf(Math.min(...used));
    const cell = { x: c * colW, y: used[c], w, h };
    used[c] += h;
    return cell;
  });
  return { width: colW * used.length, height: Math.max(...used), cells };
}

/** Petakan UV 0..1 papan ke selnya di atlas (kanvas berasal dari kiri-atas, V dari bawah). */
export function remapUv(uv, cell, width, height) {
  for (let i = 0; i < uv.count; i += 1) {
    uv.setXY(i, (cell.x + uv.getX(i) * cell.w) / width, 1 - (cell.y + (1 - uv.getY(i)) * cell.h) / height);
  }
}

/** @param {import('three').Group} group grup papan (diubah di tempat) @returns {import('three').Group} group yang sama */
export function mergeSigns(group) {
  const bySide = new Map();
  group.traverse((o) => {
    if (o.name !== 'sign-panel' || !o.material?.map?.isCanvasTexture) return; // tanpa document: papan polos, biarkan
    const list = bySide.get(o.material.side) ?? [];
    list.push(o);
    bySide.set(o.material.side, list);
  });
  group.updateMatrixWorld(true);
  const inv = new Matrix4().copy(group.matrixWorld).invert();
  for (const [side, panels] of bySide) {
    if (panels.length < 2) continue;
    const pack = packColumns(panels.map((p) => ({ w: p.material.map.image.width, h: p.material.map.image.height })));
    const canvas = document.createElement('canvas');
    canvas.width = pack.width;
    canvas.height = pack.height;
    const ctx = canvas.getContext('2d');
    const geos = panels.map((p, i) => {
      const cell = pack.cells[i];
      ctx.drawImage(p.material.map.image, cell.x, cell.y);
      const g = p.geometry.clone().applyMatrix4(new Matrix4().multiplyMatrices(inv, p.matrixWorld));
      remapUv(g.attributes.uv, cell, pack.width, pack.height);
      return g;
    });
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = panels[0].material.map.anisotropy;
    const mesh = new Mesh(mergeGeometries(geos, false), new MeshLambertMaterial({ map, side }));
    mesh.name = 'sign-panel';
    geos.forEach((g) => g.dispose());
    for (const p of panels) {
      p.removeFromParent();
      p.geometry.dispose();
      p.material.map.dispose();
      p.material.dispose();
    }
    group.add(mesh);
  }
  return group;
}
