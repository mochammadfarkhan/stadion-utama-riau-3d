// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CameraRig } from '../src/core/CameraRig.js';
import { InteriorCameraRig } from '../src/core/InteriorCameraRig.js';

const cam = () => new THREE.PerspectiveCamera(60, 1, 0.1, 100);

/** jsdom tidak punya PointerEvent: MouseEvent + pointerId/pointerType. */
function fire(target, type, { x = 0, y = 0, button = 0, id = 1, pointerType = 'mouse' } = {}) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button, buttons: type === 'pointerup' ? 0 : 1 });
  Object.defineProperty(e, 'pointerId', { value: id });
  Object.defineProperty(e, 'pointerType', { value: pointerType });
  target.dispatchEvent(e);
}

function drag(start, path, opts) {
  fire(start, 'pointerdown', { x: 100, y: 100, ...opts });
  for (const [x, y] of path) fire(start, 'pointermove', { x, y, ...opts });
  fire(start, 'pointerup', { x: path.at(-1)[0], y: path.at(-1)[1], ...opts });
}

const made = [];
afterEach(() => { while (made.length) made.pop().dispose(); document.body.replaceChildren(); });

function setup() {
  const canvas = document.createElement('canvas');
  const button = document.createElement('button');
  document.body.append(canvas, button);
  const rig = new CameraRig(cam(), canvas);
  made.push(rig);
  return { canvas, button, rig };
}

describe('CameraRig: seret mouse tanpa pointer lock', () => {
  it('seret kiri di kanvas mengubah yawOffset dan pitch tanpa lock; kursor grab', () => {
    const { canvas, rig } = setup();
    expect(canvas.style.cursor).toBe('grab');
    const pitch = rig.pitch;
    drag(canvas, [[110, 100], [160, 130]]);
    expect(document.pointerLockElement ?? null).toBe(null);
    expect(rig.yawOffset).toBeLessThan(0);
    expect(rig.pitch).toBeGreaterThan(pitch);
    expect(canvas.style.cursor).toBe('grab');
  });

  it('seret tombol kanan juga melihat', () => {
    const { canvas, rig } = setup();
    drag(canvas, [[160, 100]], { button: 2 });
    expect(rig.yawOffset).toBeLessThan(0);
  });

  it('seret yang dimulai di elemen UI tidak memutar kamera', () => {
    const { button, rig } = setup();
    drag(button, [[110, 100], [300, 200]]);
    expect(rig.yawOffset).toBe(0);
  });

  it('klik singkat (< ambang) dan sentuh tidak memutar kamera', () => {
    const { canvas, rig } = setup();
    drag(canvas, [[102, 101]]);
    drag(canvas, [[300, 200]], { pointerType: 'touch' });
    expect(rig.yawOffset).toBe(0);
  });

  it('kunciKursor false (default): requestLock tidak memanggil requestPointerLock; true = perilaku lama', () => {
    const { canvas, rig } = setup();
    let calls = 0;
    canvas.requestPointerLock = () => { calls += 1; };
    expect(rig.kunciKursor).toBe(false);
    rig.requestLock();
    expect(calls).toBe(0);
    rig.kunciKursor = true;
    rig.requestLock();
    expect(calls).toBe(1);
  });

  it('dispose melepas listener seret', () => {
    const { canvas, rig } = setup();
    rig.dispose();
    drag(canvas, [[200, 100]]);
    expect(rig.yawOffset).toBe(0);
  });
});

describe('InteriorCameraRig: seret mouse tanpa pointer lock', () => {
  it('seret di kanvas mengubah yaw; seret dari tombol tidak', () => {
    const canvas = document.createElement('canvas');
    const button = document.createElement('button');
    document.body.append(canvas, button);
    const rig = new InteriorCameraRig(cam(), canvas);
    made.push(rig);
    drag(button, [[300, 100]]);
    expect(rig.yaw).toBe(0);
    drag(canvas, [[160, 100]]);
    expect(rig.yaw).toBeLessThan(0);
  });
});
