#!/usr/bin/env node
/**
 * Alat ukur tumpang tindih UI (HUD) — TIDAK ikut vitest.
 *   SIM_PORT=5182 node tools/shots/uiTumpang.mjs --label sebelum [--sizes 1280x720,1024x600] [--states jalan,tas] [--sentuh]
 * Untuk tiap ukuran layar × keadaan: kumpulkan getBoundingClientRect elemen HUD yang tampil, cetak pasangan yang
 * BERIRISAN (luas > 0, induk-anak bersarang dikecualikan) sebagai tabel teks + renders/ui-tumpang/<label>/hasil.json,
 * dan simpan bidikan <ukuran>-<keadaan>.jpg di folder yang sama.
 *
 * Kebijakan modal (sama dengan hud.css): panel modal (tas, toko, jurnal, perjalanan cepat) hanya boleh menutupi HUD
 * yang DISEMBUNYIKAN selama modal terbuka. Jadi aturannya tetap satu: tidak ada irisan antar elemen yang tampil.
 * --gaya asli: tema dasar gelap (default kartun = perkamen).
 * --sentuh: tambahan konteks sentuh (hasTouch, isMobile) 812×375 dengan keadaan jalan/prompt/tas.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { openSim, settleAt, ROOT } from '../../tests/e2e/harness.unri.mjs';

const { values: o } = parseArgs({ options: {
  label: { type: 'string', default: 'sesudah' },
  sizes: { type: 'string', default: '1280x720,1600x900,1920x1080,1024x600' },
  states: { type: 'string', default: 'jalan,prompt,toast,tas,toko,jurnal,pindah,kota,sekre' },
  sentuh: { type: 'boolean', default: false },
  shots: { type: 'boolean', default: true },
  gaya: { type: 'string', default: 'kartun' }, // kartun (perkamen, default pemain) | asli (tema dasar gelap)
} });
const OUT = join(ROOT, 'renders', 'ui-tumpang', o.label);
mkdirSync(OUT, { recursive: true });
const SIZES = o.sizes.split(',').map((s) => s.split('x').map(Number));
const WANT = new Set(o.states.split(','));

/** Elemen HUD yang diukur: [nama, selektor]. Label dunia (CSS2D, #city-labels) bukan HUD dan tidak diukur. */
const SELECTORS = [
  ['kiri-atas', '#hud-top-left'], ['kanan-atas', '#hud-top-right'], ['skor', '#hud-score'], ['prompt', '#hud-prompt'],
  ['toast', '#hud-toast'], ['toko', '#hud-shop'], ['kartu-misi', '#story-card'], ['dialog', '#story-dialog'],
  ['jurnal', '#story-journal'], ['tombol-pindah', '#hud-travel'], ['menu-pindah', '#fast-travel'], ['minimap', '#minimap2d'],
  ['atribusi', '#map-attribution'], ['hotbar', '#hotbar'], ['nama-item', '#hotbar-held'], ['tas', '#inventory-panel'],
  ['rail', '.ui-rail'], ['panel-setelan', '.ui-root.is-open .ui-panel'], ['bilah-kota', '#city-controls'],
  ['aksi', '#action-main'], ['dock', '#action-dock'], ['kartu-info', '#info-card'],
  ['joystick', '.touch-stick'], ['tombol-sentuh', '.touch-actions'],
];

function measureInPage(selectors) {
  const vw = innerWidth;
  const vh = innerHeight;
  const shown = (el) => {
    if (el.closest('[hidden]')) return false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === 'none' || Number(cs.opacity) < 0.05) return false;
    }
    return getComputedStyle(el).visibility !== 'hidden';
  };
  const items = [];
  for (const [name, sel] of selectors) {
    for (const el of document.querySelectorAll(sel)) {
      if (!shown(el)) continue;
      const r = el.getBoundingClientRect();
      const x0 = Math.max(0, r.left); const y0 = Math.max(0, r.top);
      const x1 = Math.min(vw, r.right); const y1 = Math.min(vh, r.bottom);
      if (x1 - x0 <= 2 || y1 - y0 <= 2) continue; // tak tampak / sr-only
      items.push({ name, el, rect: { x0: Math.round(x0), y0: Math.round(y0), x1: Math.round(x1), y1: Math.round(y1) } });
    }
  }
  const pairs = [];
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i]; const b = items[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.rect.x1, b.rect.x1) - Math.max(a.rect.x0, b.rect.x0);
      const h = Math.min(a.rect.y1, b.rect.y1) - Math.max(a.rect.y0, b.rect.y0);
      if (w > 0 && h > 0) pairs.push({ a: a.name, b: b.name, w, h, luas: w * h });
    }
  }
  return { tampil: items.map(({ name, rect }) => ({ name, ...rect })), irisan: pairs };
}

const wait = (page, ms) => page.waitForTimeout(ms);

/** Mulai sesi (tanpa klik menu), jalan kaki, berdiri 3 m di depan pintu sekre ERC (prompt pintu tampil). */
async function prepare(page, gaya = o.gaya) {
  await page.evaluate(async () => {
    const s = window.__sim;
    s.session.started = true;
    await s.fastTravel('unri-sekre-ukm');
  });
  await settleAt(page, { x: -96.65, z: 1005.5, yaw: Math.PI / 2, hour: 11, waitMs: 2500 });
  await page.evaluate((g) => {
    const s = window.__sim;
    for (let i = 0; i < 3 && s.ents.bike.mode !== 'jalan'; i += 1) s.ents.bike.cycleMode();
    s.store.set('graphics.gayaGrafis', g); // kartun = tema perkamen (default pemain)
  }, gaya);
}

/** Dialog cerita dipastikan tampil (pembuka "Kak Nisa" bisa sudah lewat di simpanan uji). */
function ensureDialog() {
  const d = document.getElementById('story-dialog');
  if (d && d.classList.contains('hidden')) {
    d.querySelector('.story-dialog-text').textContent = 'Kak Nisa: Selamat datang di sekre ERC! Coba masuk lewat pintu itu, lalu sapa anak-anak di dalam.';
    d.classList.remove('hidden');
  }
}

/** Pindah sedikit dari pintu (tanpa prompt) atau kembali ke depan pintu. */
async function standAt(page, nearDoor) {
  await page.evaluate((near) => {
    const s = window.__sim;
    if (!near) { s.teleport(-102.5, 1005.5, Math.PI / 2); return; }
    // Pintu sekre terdekat dari titik mulai; berdiri 0,8 m di depannya (dalam radius pemicu pintu).
    const d = s.portal.doors().filter((x) => x.interiorId === 'sekre')
      .sort((a, b) => Math.hypot(a.world.x + 96.65, a.world.z - 1005.5) - Math.hypot(b.world.x + 96.65, b.world.z - 1005.5))[0];
    const dx = -96.65 - d.world.x; const dz = 1005.5 - d.world.z; const len = Math.hypot(dx, dz) || 1;
    s.teleport(d.world.x + (dx / len) * 0.8, d.world.z + (dz / len) * 0.8, Math.atan2(-dx, -dz));
  }, nearDoor);
  await wait(page, 700);
}

const STATES = {
  async jalan(page) { await standAt(page, false); await page.evaluate(ensureDialog); },
  async prompt(page) { await standAt(page, true); await page.evaluate(ensureDialog); },
  async toast(page) {
    await standAt(page, true);
    await page.evaluate(ensureDialog);
    await page.evaluate(() => window.__sim.hud.toast('Contoh pemberitahuan yang cukup panjang untuk menguji lebar maksimum toast', true));
    await wait(page, 250);
  },
  async tas(page) { await standAt(page, true); await page.evaluate(() => window.__sim.input.press('KeyI')); await wait(page, 400); },
  async toko(page) {
    await standAt(page, true);
    await page.evaluate(() => window.__sim.hud.openShop({ name: 'Warung Kak Ros', items: [
      { id: 'a', name: 'Es teh manis', price: 5000 }, { id: 'b', name: 'Nasi goreng', price: 15000 }, { id: 'c', name: 'Air mineral', price: 4000 },
    ] }));
    await wait(page, 300);
  },
  async jurnal(page) { await standAt(page, true); await page.evaluate(() => window.__sim.story.toggleJournal()); await wait(page, 300); },
  async pindah(page) { await standAt(page, true); await page.evaluate(() => window.__sim.input.press('KeyG')); await wait(page, 400); },
};
const UNDO = {
  async tas(page) { await page.evaluate(() => window.__sim.input.press('KeyI')); await wait(page, 300); },
  async toko(page) { await page.evaluate(() => window.__sim.hud.closeShop()); },
  async jurnal(page) { await page.evaluate(() => window.__sim.story.toggleJournal()); await wait(page, 200); },
  async pindah(page) { await page.evaluate(() => window.__sim.input.press('KeyG')); await wait(page, 300); },
};

const results = [];
async function record(page, size, state) {
  const r = await page.evaluate(measureInPage, SELECTORS);
  results.push({ ukuran: size, keadaan: state, ...r });
  const tag = `${size}-${state}`;
  const line = r.irisan.length ? r.irisan.map((p) => `${p.a}×${p.b} (${p.w}×${p.h})`).join(', ') : '-';
  const names = r.tampil.map((t) => t.name).join(',');
  console.log(`${tag.padEnd(22)} irisan ${String(r.irisan.length).padStart(2)}  ${line}   [tampil: ${names}]`);
  if (o.shots) await page.screenshot({ path: join(OUT, `${tag}.jpg`), type: 'jpeg', quality: 78 });
}

async function enterSekre(page) {
  return page.evaluate(async () => {
    const s = window.__sim;
    const doors = s.portal.doors().filter((d) => d.interiorId === 'sekre');
    const d = doors.sort((a, b) => Math.hypot(a.world.x + 96.65, a.world.z - 1005.5) - Math.hypot(b.world.x + 96.65, b.world.z - 1005.5))[0];
    await s.portal.enter('sekre', { door: d });
    const t0 = performance.now();
    while (s.portal.state !== 'inside' && performance.now() - t0 < 30000) await new Promise((r) => setTimeout(r, 200));
    await new Promise((r) => setTimeout(r, 1200));
    // Berdiri dekat barang interaktif pertama dan menghadapnya (prompt "Tekan E — …").
    const cur = s.portal.current;
    const it = cur.built.interactables.find((x) => x?.pos);
    if (!it) return 'tanpa barang';
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      cur.walker.state = { ...cur.walker.state, x: it.pos.x + 0.35 * Math.sin(yaw + Math.PI), z: it.pos.z + 0.35 * Math.cos(yaw + Math.PI), vx: 0, vz: 0 };
      cur.rig.yaw = yaw;
      await new Promise((r) => setTimeout(r, 400));
      if (document.getElementById('hud-prompt').textContent) return `prompt: ${document.getElementById('hud-prompt').textContent}`;
    }
    return 'prompt tidak muncul';
  });
}

/** Agen lain menyunting berkas serentak: WebSocket HMR Vite dimatikan agar halaman tidak dimuat ulang di tengah ukur. */
const noHmr = (p) => p.addInitScript(() => {
  window.WebSocket = class { constructor() { this.readyState = 0; } addEventListener() {} removeEventListener() {} send() {} close() {} };
});
const sim = await openSim({ width: SIZES[0][0], height: SIZES[0][1], beforeGoto: noHmr });
const { page } = sim;
try {
  await prepare(page);
  const outside = ['jalan', 'prompt', 'toast', 'tas', 'toko', 'jurnal', 'pindah'].filter((s) => WANT.has(s));
  for (const [w, h] of SIZES) {
    await page.setViewportSize({ width: w, height: h });
    await wait(page, 600);
    for (const st of outside) {
      await STATES[st](page);
      await record(page, `${w}x${h}`, st);
      if (UNDO[st]) await UNDO[st](page);
    }
  }
  if (WANT.has('kota')) {
    await page.evaluate(() => window.__sim.input.press('KeyK'));
    await wait(page, 4000);
    for (const [w, h] of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      await wait(page, 800);
      await record(page, `${w}x${h}`, 'kota');
    }
    await page.evaluate(() => window.__sim.rig.exitPov());
    await wait(page, 2500);
  }
  if (WANT.has('sekre')) {
    await standAt(page, true);
    console.log('sekre:', await enterSekre(page));
    for (const [w, h] of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      await wait(page, 600);
      await record(page, `${w}x${h}`, 'sekre');
    }
    await page.evaluate(() => window.__sim.portal.exit()).catch(() => {});
    await wait(page, 1500);
  }
  if (o.sentuh) {
    const ctx = await page.context().browser().newContext({ viewport: { width: 812, height: 375 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
    const tp = await ctx.newPage();
    await noHmr(tp);
    await tp.goto(page.url(), { waitUntil: 'load', timeout: 180000 });
    await tp.waitForFunction(() => window.__sim?.app && window.__sim.district, null, { timeout: 240000 });
    await tp.evaluate(() => {
      document.getElementById('overlay')?.classList.add('hidden');
      document.body.classList.remove('is-menu');
      const s = window.__sim;
      s.rig.exitPov();
      s.store.set('sky.advanceTime', false);
      s.store.set('camera.mode', 'third');
      s.store.set('graphics.preset', 'rendah');
      document.getElementById('touch-ui')?.classList.remove('hidden');
    });
    await prepare(tp);
    for (const st of ['jalan', 'prompt', 'tas']) {
      await STATES[st](tp);
      await record(tp, '812x375sentuh', st);
      if (UNDO[st]) await UNDO[st](tp);
    }
    await ctx.close();
  }
  const total = results.reduce((n, r) => n + r.irisan.length, 0);
  writeFileSync(join(OUT, 'hasil.json'), JSON.stringify({ total, galat: sim.errors.slice(0, 10), hasil: results }, null, 1));
  console.log(`TOTAL irisan: ${total}  (hasil: ${join(OUT, 'hasil.json')})`);
  if (sim.errors.length) console.log('galat halaman:', JSON.stringify(sim.errors.slice(0, 5)));
} finally {
  await sim.close();
}
process.exit(0);
