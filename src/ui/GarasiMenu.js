/**
 * Panel Garasi (tombol F): pilih kendaraan. Pola sama dengan FastTravelMenu (vanilla DOM, tanpa innerHTML):
 * klik/ketuk = pilih, panah/angka memindah sorotan, Spasi/Enter konfirmasi. Ditampilkan/ditutup oleh app/garasi.js.
 */
import './garasi.css';

const el = (doc, tag, props = {}, ...children) => {
  const node = Object.assign(doc.createElement(tag), props);
  node.append(...children);
  return node;
};

const TWO_DIGIT_MS = 900;

/**
 * Angka yang diketik → indeks item (nomor mulai 1). Dua angka berurutan dibaca sebagai satu nomor bila ada.
 * @returns {{typed:string, index:number}} index −1 = tidak ada item bernomor itu
 */
export function digitPick(typed, digit, count) {
  const two = typed + digit;
  const next = Number(two) >= 1 && Number(two) <= count ? two : String(digit);
  const n = Number(next);
  return { typed: next, index: n >= 1 && n <= count ? n - 1 : -1 };
}

export class GarasiMenu {
  /**
   * @param {HTMLElement} root
   * @param {{items: Array<{id:string, label:string, group:string, info?:string}>, onPick:(id:string)=>void,
   *   credit?:string, touch?:boolean, now?:() => number}} opts
   */
  constructor(root, { items, onPick, credit = '', touch = false, now = () => Date.now() }) {
    const doc = root.ownerDocument ?? document;
    this.ids = items.map((i) => i.id);
    this.selected = 0;
    this._typed = '';
    this._typedAt = 0;
    this._now = now;
    const grid = el(doc, 'div', { className: 'garasi-grid' });
    let group = null;
    this.items = items.map((item, i) => {
      if (item.group !== group) {
        group = item.group;
        grid.append(el(doc, 'div', { className: 'garasi-group', textContent: group }));
      }
      const b = el(doc, 'button', { type: 'button', className: 'garasi-item' },
        el(doc, 'span', { className: 'garasi-no', textContent: String(i + 1) }),
        el(doc, 'span', { className: 'garasi-name', textContent: item.label }),
        el(doc, 'small', { textContent: item.info ?? '' }));
      b.dataset.id = item.id;
      b.addEventListener('click', () => {
        this.hide();
        onPick(item.id);
      });
      grid.append(b);
      return b;
    });
    const close = el(doc, 'button', { type: 'button', className: 'garasi-close', textContent: touch ? 'Tutup' : 'Tutup (F)' });
    close.addEventListener('click', () => this.hide());
    this.panel = el(doc, 'div', { id: 'garasi', className: 'hidden' },
      el(doc, 'h2', {}, 'Garasi'),
      el(doc, 'p', { className: 'garasi-hint', textContent: touch ? 'Ketuk kendaraan untuk naik' : 'Panah / angka memilih · Spasi / Enter naik · Esc / F tutup' }),
      grid,
      el(doc, 'p', { className: 'garasi-credit', textContent: credit }),
      close);
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-label', 'Garasi');
    root.append(this.panel);
  }

  get open() { return !this.panel.classList.contains('hidden'); }

  /** Buka dengan sorotan pada kendaraan yang sedang dipakai. */
  show(currentId) {
    this.panel.classList.remove('hidden');
    this.panel.ownerDocument.exitPointerLock?.();
    this._typed = '';
    this.items.forEach((b, i) => b.setAttribute('aria-current', String(this.ids[i] === currentId)));
    this.#select(Math.max(0, this.ids.indexOf(currentId)));
  }

  hide() {
    const active = this.panel.ownerDocument.activeElement;
    if (active && this.panel.contains(active)) active.blur(); // Space tidak tertahan di tombol tersembunyi (klakson)
    this.panel.classList.add('hidden');
  }

  /** Sorot berikutnya (dir = 1) / sebelumnya (−1), berputar. */
  focusNext(dir = 1) {
    if (!this.open) return;
    const n = this.items.length;
    this.#select((this.selected + Math.sign(dir || 1) + n) % n);
  }

  /** Angka 0–9 dari keyboard: menyorot nomor itu (dua angka untuk 10 ke atas). */
  pickDigit(digit) {
    if (!this.open) return;
    const t = this._now();
    const r = digitPick(t - this._typedAt < TWO_DIGIT_MS ? this._typed : '', digit, this.items.length);
    this._typed = r.typed;
    this._typedAt = t;
    if (r.index >= 0) this.#select(r.index);
  }

  confirm() {
    if (this.open) this.items[this.selected]?.click();
  }

  #select(i) {
    this.selected = i;
    this.items.forEach((b, j) => b.classList.toggle('selected', j === i));
    const b = this.items[i];
    b?.focus({ preventScroll: true });
    b?.scrollIntoView?.({ block: 'nearest' });
  }

  dispose() { this.panel.remove(); }
}
