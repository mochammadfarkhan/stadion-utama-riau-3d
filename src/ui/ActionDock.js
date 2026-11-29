/**
 * ActionDock: tombol interaksi lewat UI (kursor selalu tampil, jadi semua bisa diklik).
 * - Tombol aksi BESAR "[E] <aksi>" di tumpukan bawah HUD (#hud-bottom), tampil saat ada prompt interaksi.
 * - Deretan tombol kecil (Tas, Jurnal, Kendaraan, Kamera, Pindah, Kota; kontekstual Ganti benih, Keluar) di kiri bawah.
 * Murni tampilan: klik memanggil onPress(kode tombol) — jalur yang sama dengan keyboard (input.press). Tombol mana
 * yang tampil ditentukan ui/actionDockModel.js (bitmask); DOM ditulis hanya saat berubah. Tanpa innerHTML data.
 */
import { h } from './dom.js';
import { DOCK_BUTTONS } from './actionDockModel.js';
import './actionDock.css';

/**
 * @param {{root?:HTMLElement, bottom?:HTMLElement|null, onPress:(code:string)=>void}} opts
 *   root: induk deretan tombol (default #hud), bottom: wadah tumpukan bawah untuk tombol aksi (default #hud-bottom)
 */
export function createActionDock({ root = document.getElementById('hud') ?? document.body, bottom = document.getElementById('hud-bottom'), onPress }) {
  const abort = new AbortController();
  const { signal } = abort;
  /** Klik/Enter/Space → satu press; blur agar Space/Enter berikutnya tidak memicu tombol ini lagi. */
  const bind = (btn, code) => btn.addEventListener('click', () => { onPress(code); btn.blur(); }, { signal });

  const mainLabel = h('span', 'action-main-label');
  const main = h('button', 'hidden', { id: 'action-main', type: 'button', children: [h('kbd', 'action-key', { text: 'E' }), mainLabel] });
  bind(main, 'KeyE');

  const buttons = DOCK_BUTTONS.map((b) => {
    const btn = h('button', 'dock-btn', {
      type: 'button', 'data-id': b.id, title: `${b.title} (${b.key})`, 'aria-label': `${b.title} (${b.key})`,
      children: [h('span', 'dock-label', { text: b.label }), h('kbd', 'action-key', { text: b.key })],
    });
    btn.hidden = true;
    bind(btn, b.code);
    return btn;
  });
  const dock = h('div', 'hidden', { id: 'action-dock', role: 'toolbar', 'aria-label': 'Tombol permainan', children: buttons });

  (bottom ?? root).append(main);
  root.append(dock);

  let mask = 0;
  let label = null;
  return {
    /** Label aksi E (null = sembunyikan tombol aksi). */
    setAction(next) {
      if (next === label) return;
      label = next;
      main.classList.toggle('hidden', !next);
      mainLabel.textContent = next ?? '';
      main.setAttribute('aria-label', next ? `${next} (E)` : 'Interaksi (E)');
    },
    /** Bitmask dari dockMask(); DOM ditulis hanya bila berubah (aman dipanggil tiap frame). */
    setMask(next) {
      if (next === mask) return;
      mask = next;
      for (let i = 0; i < buttons.length; i += 1) buttons[i].hidden = !(mask & (1 << i));
      dock.classList.toggle('hidden', mask === 0);
    },
    get mask() { return mask; },
    dispose() {
      abort.abort();
      main.remove();
      dock.remove();
    },
  };
}
