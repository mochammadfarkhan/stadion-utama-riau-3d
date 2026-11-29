import { describe, expect, it } from 'vitest';
import { LOOK_DRAG, createLookDrag, lookDragDown, lookDragMove, lookDragUp } from '../src/core/lookDrag.js';

const ev = (o = {}) => ({ pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100, ...o });

describe('lookDrag (seret mouse untuk melihat, kursor tetap terlihat)', () => {
  it('tombol kiri dan kanan memulai seret; tengah dan sentuh tidak', () => {
    expect(lookDragDown(createLookDrag(), ev())).toBe(true);
    expect(lookDragDown(createLookDrag(), ev({ button: 2 }))).toBe(true);
    expect(lookDragDown(createLookDrag(), ev({ button: 1 }))).toBe(false);
    expect(lookDragDown(createLookDrag(), ev({ pointerType: 'touch' }))).toBe(false);
    expect(lookDragDown(createLookDrag(), ev({ pointerType: 'pen' }))).toBe(true);
  });

  it('gerak di bawah ambang bukan "melihat"; melewati ambang mengeluarkan delta sejak titik awal', () => {
    const s = createLookDrag();
    lookDragDown(s, ev());
    expect(lookDragMove(s, ev({ clientX: 102, clientY: 101 }))).toBe(false);
    expect(s.moved).toBe(false);
    expect(lookDragMove(s, ev({ clientX: 100 + LOOK_DRAG.threshold + 1, clientY: 100 }))).toBe(true);
    expect(s.dx).toBe(LOOK_DRAG.threshold + 1);
    expect(s.dy).toBe(0);
    expect(lookDragMove(s, ev({ clientX: 110, clientY: 97 }))).toBe(true);
    expect(s.dx).toBe(110 - (100 + LOOK_DRAG.threshold + 1));
    expect(s.dy).toBe(-3);
  });

  it('klik singkat tanpa gerak: lookDragUp = false (bukan seret); seret nyata = true', () => {
    const a = createLookDrag();
    lookDragDown(a, ev());
    lookDragMove(a, ev({ clientX: 101 }));
    expect(lookDragUp(a, ev())).toBe(false);
    expect(a.active).toBe(false);
    const b = createLookDrag();
    lookDragDown(b, ev());
    lookDragMove(b, ev({ clientX: 140 }));
    expect(lookDragUp(b, ev())).toBe(true);
    expect(b.active).toBe(false);
  });

  it('gerak tanpa seret aktif atau dari pointer lain diabaikan', () => {
    const s = createLookDrag();
    expect(lookDragMove(s, ev({ clientX: 300 }))).toBe(false);
    lookDragDown(s, ev());
    expect(lookDragMove(s, ev({ pointerId: 7, clientX: 300 }))).toBe(false);
    expect(lookDragUp(s, ev({ pointerId: 7 }))).toBe(false);
    expect(s.active).toBe(true);
  });

  it('seret kedua tidak menimpa seret yang sedang berjalan', () => {
    const s = createLookDrag();
    lookDragDown(s, ev());
    expect(lookDragDown(s, ev({ pointerId: 2, button: 2 }))).toBe(false);
    expect(s.pointerId).toBe(1);
  });

  it('ambang dapat diatur', () => {
    const s = createLookDrag({ threshold: 10 });
    lookDragDown(s, ev());
    expect(lookDragMove(s, ev({ clientX: 108 }))).toBe(false);
    expect(lookDragMove(s, ev({ clientX: 111 }))).toBe(true);
  });
});
