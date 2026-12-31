/**
 * Garasi: tombol F (keyboard, tombol layar "Mode", RS gamepad) membuka panel pilih kendaraan; ganti hanya saat hampir
 * berhenti. Model mobil (armada.glb, 1,2 MB) dimuat saat pertama memilih mobil, jadi unduhan awal tidak bertambah.
 * Sistem 'garasi' (fase input) HARUS didaftarkan sebelum portal/inventory/kebun/keymap: selama panel terbuka semua
 * tombol game ditelan di sini.
 */
import { GarasiMenu } from '../ui/GarasiMenu.js';
import { GRUP_GARASI, KENDARAAN, KENDARAAN_BY_ID, KREDIT_MOBIL } from '../config/kendaraan.js';
import { canSwitchMode } from '../sim/bikePhysics.js';
import { loadArmada } from '../shared/kendaraan/armada.js';
import { session } from './session.js';

const PREV = Object.freeze(['KeyW', 'ArrowUp', 'KeyA', 'ArrowLeft']);
const NEXT = Object.freeze(['KeyS', 'ArrowDown', 'KeyD', 'ArrowRight']);
const CONFIRM = Object.freeze(['Space', 'Enter', 'NumpadEnter']);
export const SLOW_DOWN = 'Berhenti dulu untuk ganti kendaraan';

const infoOf = (k) => (k.fisika ? `maks ${Math.round(k.fisika.sprintSpeed * 3.6)} km/j` : 'jalan & kebun');

/**
 * @param {{app:object, input:object, hud:object, rig:{freezesBike:boolean}, ents:{bike:object}, time?:object|null,
 *   audioBus?:object|null, baseUrl?:string, touch?:boolean, isBlocked?:() => boolean, root?:HTMLElement,
 *   load?:typeof loadArmada}} opts isBlocked: di interior, perjalanan, atau panel lain terbuka
 */
export function setupGarasi({
  app, input, hud, rig, ents, time = null, audioBus = null, baseUrl = '/', touch = false, isBlocked = () => false,
  root = document.body, load = loadArmada,
}) {
  let request = 0; // pilihan terakhir menang (muat model mobil bisa lama)
  const lampu = new Set();

  async function pilih(id) {
    const def = KENDARAAN_BY_ID[id];
    if (!def) return false;
    const bike = ents.bike;
    if (bike.mode === id) return true;
    const mine = (request += 1);
    if (!canSwitchMode(bike.state.v)) { hud.toast(SLOW_DOWN, false); return false; }
    if (def.jenis === 'traktor' && !bike.hasTractor) { hud.toast('Traktor belum termuat', false); return false; }
    try {
      if (def.jenis === 'mobil' && !bike.hasArmada) {
        hud.toast('Memuat model mobil…', true);
        bike.setArmada(await load({ baseUrl }));
      }
      const model = bike.prepare(id);
      if (model && !lampu.has(model)) {
        lampu.add(model);
        time?.registerEmissive(model);
        await app.warmup?.(model); // shader dikompilasi sebelum tampil (tanpa frame beku)
      }
    } catch (err) {
      console.error('Model kendaraan gagal dimuat:', err);
      hud.toast('Model mobil gagal dimuat', false);
      return false;
    }
    if (mine !== request) return false;
    if (!canSwitchMode(bike.state.v)) { hud.toast(SLOW_DOWN, false); return false; }
    const spot = bike.fitSpot(id);
    if (!spot) { hud.toast(`Tidak cukup ruang untuk ${def.label.toLowerCase()} di sini`, false); return false; }
    bike.setMode(id);
    bike.place(spot);
    audioBus?.sfx?.('tick');
    hud.toast(`Mode: ${def.label}`, true);
    return true;
  }

  const menu = new GarasiMenu(root, {
    items: KENDARAAN.map((k) => ({ id: k.id, label: k.label, group: GRUP_GARASI[k.jenis], info: infoOf(k) })),
    onPick: (id) => { pilih(id); },
    credit: KREDIT_MOBIL,
    touch,
  });

  const pressed = (codes) => codes.reduce((hit, c) => input.consumePress(c) || hit, false);

  function toggle() {
    if (menu.open) return menu.hide();
    if (rig.freezesBike) return null;
    if (!canSwitchMode(ents.bike.state.v)) return hud.toast(SLOW_DOWN, false);
    return menu.show(ents.bike.mode);
  }

  app.addSystem({
    id: 'garasi',
    phase: 'input',
    update: () => {
      if (!session.started || isBlocked()) { // di dalam sekre dsb.: F milik sistem lain
        if (menu.open) menu.hide();
        return;
      }
      if (input.consumePress('KeyF')) toggle();
      if (!menu.open) return;
      if (input.consumePress('Escape')) menu.hide();
      if (pressed(PREV)) menu.focusNext(-1);
      if (pressed(NEXT)) menu.focusNext(1);
      for (let d = 0; d <= 9; d += 1) if (pressed([`Digit${d}`, `Numpad${d}`])) menu.pickDigit(d);
      if (pressed(CONFIRM)) menu.confirm();
      input.endFrame(); // tombol lain tidak tembus ke permainan di bawah panel
    },
  });

  return {
    menu,
    pilih,
    get open() { return menu.open; },
    dispose() {
      app.removeSystem('garasi');
      menu.dispose();
    },
  };
}
