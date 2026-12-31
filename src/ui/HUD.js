import { createToastQueue } from './toastQueue.js';

const FPS_SAMPLE_INTERVAL = 0.5;
const CAMERA_LABEL = Object.freeze({ first: 'Kamera: orang pertama', third: 'Kamera: orang ketiga', angled: 'Kamera: 3/4 dari atas' });

const rupiah = (n) => 'Rp ' + Math.round(n).toLocaleString('id-ID');

/** Helper DOM kecil: el(tag, {id, className}, children...) */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  if (attrs.id) node.id = attrs.id;
  if (attrs.className) node.className = attrs.className;
  if (attrs.dataset) Object.assign(node.dataset, attrs.dataset);
  for (const [k, v] of Object.entries(attrs)) { // role, aria-*, dst. (dulu terbuang diam-diam)
    if (k !== 'id' && k !== 'className' && k !== 'dataset' && v != null) node.setAttribute(k, String(v));
  }
  for (const c of children) node.append(c);
  return node;
}

/**
 * HUD DOM: kecepatan, dompet, inventori, prompt interaksi, dialog beli, skor, FPS.
 * Hanya menulis ke DOM saat nilai berubah agar tidak memicu layout berlebih.
 */
export class HUD {
  constructor(root) {
    this.root = root;
    this.el = buildLayout(root);
    const toastEl = this.el.toast;
    this.toasts = createToastQueue({
      show: (text, ok) => {
        toastEl.textContent = text;
        toastEl.className = ok ? 'ok' : 'err';
      },
      hide: () => { toastEl.className = 'hidden'; },
    });
    this._last = {};
    this._promptListeners = new Set();
    this._fpsAcc = 0;
    this._fpsFrames = 0;
    this._fps = 0;
    this._frameMs = 0;
    this.shopOpen = false;
    this.onBuy = null;
    /** Tombol "Tutup" toko (layar sentuh/klik): jalur penutupan milik sistem toko (mis. input.press('Escape')). */
    this.onCloseShop = null;
    this.el.shopList.addEventListener('click', (e) => this.#onShopClick(e));
    this.el.shopClose.addEventListener('click', () => {
      this.el.shopClose.blur();
      if (this.onCloseShop) this.onCloseShop();
      else this.closeShop();
    });
  }

  #set(key, text) {
    if (this._last[key] === text) return;
    this._last[key] = text;
    this.el[key].textContent = text;
  }

  setSpeed(kmh) { this.#set('speed', `${Math.round(kmh)} km/j`); }

  setWallet(wallet) {
    this.#set('wallet', rupiah(wallet.balance));
    const counts = countItems(wallet.items);
    this.#set('items', counts.length ? counts.join(' · ') : 'Belum beli apa-apa');
  }

  setScore(score) { this.#set('score', `PSPS ${score.a} – ${score.b} TAMU`); }

  /** Pil skor hanya di kawasan stadion; DOM ditulis hanya saat berubah. */
  setScoreVisible(visible) {
    const v = Boolean(visible);
    if (this._scoreVisible === v) return;
    this._scoreVisible = v;
    this.el.score.classList.toggle('hidden', !v);
  }

  /** Indikator jam & cuaca, mis. "16:30 · Sore · Cerah". */
  setTime(hourText, presetName, weatherName) {
    const preset = presetName ? presetName.charAt(0).toUpperCase() + presetName.slice(1) : '';
    this.#set('time', [hourText, preset, weatherName].filter(Boolean).join(' · '));
  }

  /** Mode kamera pemain: tanpa baris tetap di HUD; toast sekali saat mode BERUBAH (bukan panggilan pertama). */
  setCameraMode(mode) {
    if (this._camHidden !== true) {
      this.el.cam.classList.add('hidden');
      this._camHidden = true;
    }
    if (this._camMode !== undefined && this._camMode !== mode) this.toast(CAMERA_LABEL[mode] ?? CAMERA_LABEL.third, true);
    this._camMode = mode;
  }

  /** Teks kamera: nama POV aktif (dengan petunjuk keluar) atau mode kamera pemain. */
  setCameraView(mode, povLabel = null, freezesBike = false) {
    if (!povLabel) return this.setCameraMode(mode);
    if (this._camHidden !== false) {
      this.el.cam.classList.remove('hidden');
      this._camHidden = false;
    }
    const hint = freezesBike ? 'kendaraan dibekukan · V/0 kembali' : 'kendaraan aktif · V/0 kembali';
    return this.#set('cam', `POV: ${povLabel} (${hint})`);
  }

  /** Satu-satunya pintu masuk prompt interaksi ("Tekan E — …"); dipanggil tiap frame, DOM & pendengar hanya saat berubah. */
  setPrompt(text) {
    const t = text ?? '';
    if (this._last.prompt === t) return;
    this.#set('prompt', t);
    this.el.prompt.classList.toggle('hidden', !t);
    for (const fn of this._promptListeners) fn(t);
  }

  /** Dengarkan perubahan prompt (ActionDock: tombol aksi E). Langsung dipanggil sekali; kembalikan pelepas. */
  onPrompt(fn) {
    this._promptListeners.add(fn);
    fn(this._last.prompt ?? '');
    return () => this._promptListeners.delete(fn);
  }

  /** Tampilkan/sembunyikan baris FPS (settings performance.showStats). */
  setStatsVisible(visible) {
    this.el.fps.classList.toggle('hidden', !visible);
  }

  tickFps(dt) {
    this._fpsAcc += dt;
    this._fpsFrames += 1;
    if (this._fpsAcc < FPS_SAMPLE_INTERVAL) return;
    this._fps = Math.round(this._fpsFrames / this._fpsAcc);
    this._frameMs = (this._fpsAcc / this._fpsFrames) * 1000;
    this.#set('fps', `${this._fps} fps`);
    this._fpsAcc = 0;
    this._fpsFrames = 0;
  }

  /** FPS rata-rata sampel terakhir (untuk Info panel Performa). */
  get fps() { return this._fps ?? 0; }
  get fpsText() { return `${this.fps} fps`; }
  get frameMs() { return this._frameMs ?? 0; }

  /** @param {{name:string, items:{id:string,name:string,price:number}[]}} vendor */
  openShop(vendor) {
    this.shopOpen = true;
    this.el.shopTitle.textContent = vendor.name;
    this.el.shopList.replaceChildren(
      ...vendor.items.map((it) =>
        el('button', { dataset: { id: it.id } }, el('span', {}, it.name), el('b', {}, rupiah(it.price))),
      ),
    );
    this.el.shop.classList.remove('hidden');
  }

  closeShop() {
    this.shopOpen = false;
    this.el.shop.classList.add('hidden');
  }

  toast(text, ok = true) {
    this.toasts.push(text, ok);
  }

  #onShopClick(e) {
    const btn = e.target.closest('button[data-id]');
    if (!btn || !this.onBuy) return;
    btn.blur(); // cegah Space/Enter memicu pembelian ulang
    this.onBuy(btn.dataset.id);
  }
}

function countItems(items = []) {
  const map = new Map();
  for (const it of items) map.set(it.name, (map.get(it.name) ?? 0) + 1);
  return [...map.entries()].map(([name, n]) => `${name} ×${n}`);
}

function buildLayout(root) {
  const speed = el('div', { id: 'hud-speed', className: 'big' }, '0 km/j');
  const cam = el('div', { id: 'hud-cam', className: 'muted hidden' }, '');
  const fps = el('div', { id: 'hud-fps', className: 'muted' }, '– fps');
  const time = el('div', { id: 'hud-time' }, '16:30 · Sore · Cerah');
  const wallet = el('div', { id: 'hud-wallet', className: 'big' }, 'Rp 0');
  const items = el('div', { id: 'hud-items', className: 'muted' }, 'Belum beli apa-apa');
  const score = el('div', { id: 'hud-score', className: 'pill' }, 'PSPS 0 – 0 TAMU');
  const prompt = el('div', { id: 'hud-prompt', className: 'pill hidden', 'aria-live': 'polite' });
  const toast = el('div', { id: 'hud-toast', className: 'hidden', role: 'status', 'aria-live': 'polite' });
  const shopTitle = el('h2', { id: 'hud-shop-title' });
  const shopList = el('div', { id: 'hud-shop-list' });
  const shopHint = el('p', { className: 'muted' }, 'Klik item untuk membeli · Esc / E untuk tutup');
  const shopClose = el('button', { id: 'hud-shop-close', type: 'button' }, 'Tutup (Esc)');
  const shop = el('div', { id: 'hud-shop', className: 'hidden', role: 'dialog', 'aria-labelledby': 'hud-shop-title' }, shopTitle, shopList, shopHint, shopClose);

  // Tata letak berbasis wadah (hud.css "Sistem posisi HUD"): kolom kiri (kecepatan + kartu misi dari StoryHUD),
  // kolom atas-tengah (skor + toast), tumpukan bawah-tengah (dialog cerita, tombol aksi, hotbar). Modul lain
  // menempelkan elemennya ke wadah ini lewat id (#hud-left, #hud-bottom) agar tidak ada posisi tetap yang saling tindih.
  root.replaceChildren(
    el('div', { id: 'hud-left' }, el('div', { id: 'hud-top-left' }, speed, time, cam, fps)),
    el('div', { id: 'hud-top-right' }, el('div', { className: 'label' }, 'Dompet'), wallet, items),
    el('div', { id: 'hud-top-center' }, score, toast),
    el('div', { id: 'hud-bottom' }),
    prompt, shop,
  );
  return { speed, time, cam, fps, wallet, items, score, prompt, toast, shop, shopTitle, shopList, shopClose };
}
