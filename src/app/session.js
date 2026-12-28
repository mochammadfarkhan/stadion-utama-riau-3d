/**
 * Sesi permainan & menu utama (dipindah dari main.js tanpa perubahan perilaku).
 */
import { requestLandscape } from '../ui/orientation.js';
import { mountSettingsPanel } from '../ui/mountSettingsPanel.js';

/** Sesi: false selama menu utama terbuka (kamera orbit latar, tombol game diabaikan). */
export const session = { started: false };

/**
 * Mulai/Lanjutkan: SELALU ke titik mulai (depan sekre ERC) lewat startFresh; kemajuan (cerita, dompet, kebun, tas)
 * tidak disentuh. startFresh null (distrik UNRI gagal) → perilaku lama: pulihkan tempat terakhir.
 * @returns {Promise<unknown>}
 */
export function startAtSekre({ restore = null, startFresh = null }) {
  if (startFresh) return Promise.resolve(startFresh());
  return Promise.resolve(restore?.());
}

/**
 * Menu utama: Mulai/Lanjutkan, Mulai dari awal, Pengaturan. Kursor selalu terlihat (seret untuk melihat);
 * pointer lock hanya bila setelan camera.kunciKursor (rig.requestLock tidak berbuat apa-apa bila mati).
 * @returns {Promise<{panel: object|null, dispose(): void}>} hasil mountSettingsPanel
 */
export function setupMenu({ app, rig, hud, store, touchUi, touch, menu, story, input = null, restore = null, startFresh = null, resetGame = () => story.reset() }) {
  let panel = null;
  let started = false;
  let wantSettings = false; // Pengaturan diklik sebelum panel (dipasang asinkron) siap: buka begitu terpasang
  const openSettings = () => {
    wantSettings = !panel;
    if (!panel) return;
    menu.away(true);
    panel.togglePanel?.(true);
  };
  const begin = () => {
    started = true;
    session.started = true;
    rig.exitPov(); // akhiri orbit latar menu
    menu.hide();
    if (touch) {
      touchUi.setVisible(true); // pointer lock tidak ada di ponsel; kontrol layar menggantikannya
      requestLandscape(); // layar penuh + kunci landscape (gestur pengguna = tombol Mulai)
    } else {
      rig.requestLock(); // mode lama saja (kunciKursor); default kursor tetap terlihat
    }
  };
  menu.on({
    // Mulai/Lanjutkan: selalu dari sekre ERC (kemajuan tetap). Layar perjalanan menutupi.
    start: () => { begin(); startAtSekre({ restore, startFresh }); },
    newGame: () => { resetGame(); begin(); startFresh?.(); }, // cerita + dompet + kebun + tas; mulai di depan sekre ERC
    settings: openSettings,
  });
  // Kembalikan hasil pemasangan panel agar composition root dapat memanggil dispose()-nya.
  return mountSettingsPanel({
    store, app, rig, hud, input,
    onPanelToggle: (open) => { if (!open && !started) menu.away(false); }, // panel ditutup sebelum mulai: menu muncul lagi
  }).then((mounted) => {
    panel = mounted.panel;
    if (panel && wantSettings && !started) openSettings();
    if (!mounted.panel) {
      // tanpa panel: klik kanvas mengunci pointer bila kunciKursor (panel memasang handler sendiri, cek isPointerOverUI)
      app.renderer.domElement.addEventListener('click', () => {
        if (started && !hud.shopOpen && !touch) rig.requestLock();
      });
    }
    return mounted;
  });
}
