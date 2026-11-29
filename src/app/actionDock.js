/**
 * Perekat ActionDock (ui/ActionDock.js): prompt HUD → tombol aksi E, keadaan permainan → tombol dock yang tampil.
 * HUD.setPrompt tetap satu-satunya pintu masuk prompt (sistem lama tidak berubah); dock berlangganan lewat hud.onPrompt.
 * Klik tombol = input.press(kode), jalur yang sama dengan keyboard, jadi aturan boleh/tidaknya tetap di keymap & sistem.
 */
import { createActionDock } from '../ui/ActionDock.js';
import { actionLabel, dockMask } from '../ui/actionDockModel.js';

const SYSTEM_ID = 'actionDock'; // ada di KEEP_INSIDE (app/interiorPortal.js): dock tetap hidup di sekre (Kamera & Keluar)

/**
 * @param {{app:{addSystem:Function, removeSystem:Function}, hud:object, input:{press(code:string):void}, rig:object,
 *   portal:{inside:boolean, busy:boolean}, travel:{busy:boolean, menu:{open:boolean}|null}, inventory:{open:boolean},
 *   story:{journal:{open:boolean}}, session:{started:boolean}, touch:boolean, hasCity:boolean}} deps
 */
export function setupActionDock({ app, hud, input, rig, portal, travel, inventory, story, session, touch, hasCity }) {
  const ui = createActionDock({ onPress: (code) => input.press(code) });
  document.body.classList.add('has-action-main'); // pil teks #hud-prompt jadi khusus pembaca layar (hud.css)
  const offPrompt = hud.onPrompt((text) => ui.setAction(actionLabel(text)));
  hud.onCloseShop = () => input.press('Escape'); // tombol Tutup toko = Esc (keymap → handleShopKey: kunci pointer dsb.)
  /** Keadaan dock: satu objek dipakai ulang tiap frame (tanpa alokasi). */
  const s = {
    started: false, touch, pov: null, inside: false, portalBusy: false, travelBusy: false,
    modal: false, frozen: false, seed: false, hasCity, hasTravel: Boolean(travel?.menu),
  };
  app.addSystem({
    id: SYSTEM_ID,
    phase: 'ui',
    update: () => {
      s.started = session.started;
      s.pov = rig.povId ?? null;
      s.inside = Boolean(portal.inside);
      s.portalBusy = Boolean(portal.busy);
      s.travelBusy = Boolean(travel?.busy);
      s.frozen = Boolean(rig.freezesBike);
      s.modal = Boolean(inventory?.open || hud.shopOpen || story.journal?.open || travel?.menu?.open);
      ui.setMask(dockMask(s));
    },
  });
  return {
    /** Kotak benih kebun (farm onSeedContext): tombol "Ganti benih (B)". */
    setSeed(on) { s.seed = Boolean(on); },
    dispose() {
      app.removeSystem(SYSTEM_ID);
      offPrompt();
      hud.onCloseShop = null;
      document.body.classList.remove('has-action-main');
      ui.dispose();
    },
  };
}
