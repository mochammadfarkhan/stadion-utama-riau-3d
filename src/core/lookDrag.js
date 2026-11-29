/**
 * Mesin keadaan "seret mouse untuk melihat" (kursor tetap terlihat, tanpa pointer lock). Murni: tanpa DOM, tanpa
 * alokasi per gerak (delta ditulis ke state.dx/dy). Dipakai CameraRig dan InteriorCameraRig.
 * - Mulai: tombol kiri (0) atau kanan (2), pointer mouse/pen; sentuh diabaikan (TouchControls yang menangani).
 * - Gerak di bawah `threshold` piksel dari titik awal bukan "melihat" (klik singkat tetap klik).
 */
export const LOOK_DRAG = Object.freeze({ threshold: 4 });

/** @returns {{active:boolean, pointerId:number, moved:boolean, threshold:number, startX:number, startY:number, lastX:number, lastY:number, dx:number, dy:number}} */
export function createLookDrag({ threshold = LOOK_DRAG.threshold } = {}) {
  return { active: false, pointerId: -1, moved: false, threshold, startX: 0, startY: 0, lastX: 0, lastY: 0, dx: 0, dy: 0 };
}

/** pointerdown: true bila seret dimulai. */
export function lookDragDown(s, e) {
  if (s.active || e.pointerType === 'touch' || (e.button !== 0 && e.button !== 2)) return false;
  s.active = true;
  s.pointerId = e.pointerId;
  s.moved = false;
  s.startX = s.lastX = e.clientX;
  s.startY = s.lastY = e.clientY;
  s.dx = s.dy = 0;
  return true;
}

/** pointermove: true bila ada delta lihat (s.dx, s.dy) yang harus diterapkan. */
export function lookDragMove(s, e) {
  if (!s.active || e.pointerId !== s.pointerId) return false;
  if (!s.moved) {
    if (Math.hypot(e.clientX - s.startX, e.clientY - s.startY) < s.threshold) return false;
    s.moved = true;
  }
  s.dx = e.clientX - s.lastX;
  s.dy = e.clientY - s.lastY;
  s.lastX = e.clientX;
  s.lastY = e.clientY;
  return s.dx !== 0 || s.dy !== 0;
}

/** pointerup/pointercancel: akhiri seret; true bila tadi benar-benar seret (bukan klik singkat). */
export function lookDragUp(s, e) {
  if (!s.active || e.pointerId !== s.pointerId) return false;
  const moved = s.moved;
  s.active = false;
  s.pointerId = -1;
  s.moved = false;
  return moved;
}

/** Jumlah rig yang memasang seret per elemen (CameraRig + InteriorCameraRig berbagi kanvas). */
const BOUND = new WeakMap();

/**
 * Pasang seret-untuk-melihat pada `dom` (kanvas): seret harus DIMULAI di `dom` (klik di UI tidak sampai ke sini),
 * setPointerCapture agar tetap berlaku di luar kanvas sampai dilepas. Kursor: grab, grabbing saat menyeret.
 * Klik kanan di kanvas tidak membuka menu konteks. Saat pointer lock aktif pada `dom`, seret diabaikan (mode lama
 * memakai mousemove terkunci). Semua listener dilepas lewat `signal`.
 * @param {HTMLElement} dom @param {(dx:number, dy:number) => void} onLook @param {AbortSignal} signal
 * @param {(() => boolean)} [enabled] seret hanya diproses bila true
 */
export function bindLookDrag(dom, onLook, signal, enabled = () => true) {
  const s = createLookDrag();
  const doc = dom.ownerDocument;
  BOUND.set(dom, (BOUND.get(dom) ?? 0) + 1);
  dom.style.cursor = 'grab';
  const locked = () => doc.pointerLockElement === dom;
  dom.addEventListener('pointerdown', (e) => {
    if (e.target !== dom || locked() || !enabled() || !lookDragDown(s, e)) return;
    try { dom.setPointerCapture?.(e.pointerId); } catch { /* pointer sudah lepas */ }
  }, { signal });
  dom.addEventListener('pointermove', (e) => {
    if (!lookDragMove(s, e)) return;
    dom.style.cursor = 'grabbing';
    onLook(s.dx, s.dy);
  }, { signal });
  const end = (e) => {
    if (!s.active || e.pointerId !== s.pointerId) return;
    lookDragUp(s, e);
    dom.style.cursor = 'grab';
    try { dom.releasePointerCapture?.(e.pointerId); } catch { /* sudah dilepas */ }
  };
  dom.addEventListener('pointerup', end, { signal });
  dom.addEventListener('pointercancel', end, { signal });
  dom.addEventListener('lostpointercapture', end, { signal });
  dom.addEventListener('contextmenu', (e) => { if (e.target === dom) e.preventDefault(); }, { signal });
  signal.addEventListener('abort', () => {
    const n = (BOUND.get(dom) ?? 1) - 1;
    BOUND.set(dom, n);
    if (n <= 0 && dom.style.cursor.startsWith('grab')) dom.style.cursor = ''; // rig lain di kanvas sama masih butuh grab
  }, { once: true });
  return s;
}
