/**
 * Penanda fokus benda interaktif (R29 Jalur B6): halo lembut hangat (sprite cincin bergradasi 64 px, blend tambah,
 * di atas kedalaman) di posisi benda yang sedang disorot (Tekan E). Berdenyut pelan; satu draw call, hanya saat fokus.
 * Melengkapi prompt HUD (prompt tetap). Dipanggil portal lewat built.setFocus(item|null).
 */
import * as THREE from 'three';

function haloTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 4, 32, 32, 31);
  grad.addColorStop(0, 'rgba(255,236,200,0)');
  grad.addColorStop(0.55, 'rgba(255,214,150,0.25)');
  grad.addColorStop(0.78, 'rgba(255,224,170,0.9)');
  grad.addColorStop(1, 'rgba(255,214,150,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createPenandaFokus() {
  const mat = new THREE.SpriteMaterial({
    map: haloTexture(), color: 0xffffff, transparent: true, opacity: 0, depthTest: false, depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  mat.name = 'sekre:penanda-fokus';
  const sprite = new THREE.Sprite(mat);
  sprite.name = 'penanda-fokus';
  sprite.renderOrder = 10;
  sprite.visible = false;
  let item = null;
  let t = 0;
  let a = 0;
  return {
    sprite,
    setFocus(next) {
      if (next === item) return;
      item = next ?? null;
      if (!item?.pos) return;
      const s = Math.min(1.4, Math.max(0.5, (item.radius ?? 1) * 0.85));
      sprite.position.set(item.pos.x, item.pos.y, item.pos.z);
      sprite.scale.set(s, s, 1);
      sprite.updateMatrixWorld(true); // scene sekre: matrixWorldAutoUpdate false
    },
    update(dt) {
      t += Number.isFinite(dt) ? dt : 0;
      const want = item ? 1 : 0;
      a += (want - a) * Math.min(1, (Number.isFinite(dt) ? dt : 0) * 8);
      mat.opacity = a * (0.55 + 0.15 * Math.sin(t * 3.2));
      sprite.visible = a > 0.01;
    },
    dispose() {
      mat.map?.dispose();
      mat.dispose();
    },
  };
}
