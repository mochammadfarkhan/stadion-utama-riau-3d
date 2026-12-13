#!/usr/bin/env node
/**
 * Bake GI sekre (R29 B13): masuk sekre di Chromium headless (Vite sendiri di port 5178), lalu jalankan
 * src/interiors/sekre/giBake.js di dalam halaman (GPU asli) dan tulis atlas ke src/interiors/sekre/gi.data.js.
 *   node tools/bake/sekreGi.mjs [--bounces 2] [--cubemap 16] [--preset tinggi] [--dry]
 * Ulangi bila denah/perabot/material/lampu sekre berubah banyak (gi.data.js hanya data; tes menjaga bentuknya).
 * TIDAK ikut vitest.
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const PORT = 5178;
const { values: o } = parseArgs({ options: {
  bounces: { type: 'string', default: '2' }, cubemap: { type: 'string', default: '16' }, preset: { type: 'string', default: 'tinggi' },
  dry: { type: 'boolean', default: false }, // hanya cetak statistik, tanpa menulis gi.data.js
} });

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  for (const c of [process.env.PLAYWRIGHT_PATH, 'playwright', join(process.env.APPDATA ?? '', 'npm', 'node_modules', 'playwright')].filter(Boolean)) {
    try { return require(c); } catch { /* berikutnya */ }
  }
  throw new Error('playwright tidak ditemukan');
}

const PAGE = {
  async enter() {
    const s = window.__sim;
    s.rig.exitPov();
    s.store.set('sky.advanceTime', false);
    s.store.set('weather.raining', false);
    await s.fastTravel('unri-sekre');
    const t0 = performance.now();
    while (!s.app.scene.getObjectByName('region:unri-lembaga')?.userData.lembagaReady && performance.now() - t0 < 90000) await new Promise((r) => setTimeout(r, 200));
    const d = s.portal.doors().find((x) => x.interiorId === 'sekre');
    s.teleport(d.world.x, d.world.z, d.worldYaw + Math.PI);
    await new Promise((r) => setTimeout(r, 1500));
    await s.portal.enter('sekre', { door: d });
    await s.portal.current.built.ready;
    await new Promise((r) => setTimeout(r, 4000));
    return s.portal.state;
  },
  async bake({ bounces, cubemap }) {
    const s = window.__sim;
    const built = s.portal.current.built;
    const d = built.debug;
    const { bakeGiSekre } = await import('/src/interiors/sekre/giBake.js');
    const log = [];
    const t0 = performance.now();
    const r = bakeGiSekre({
      renderer: s.app.renderer, scene: built.scene, lighting: d.lighting, tlMaterial: d.materials.tl,
      sembunyikan: [d.npcs.group], tanpa: (fn) => d.pantulan.tanpa(fn), bounces, cubemapSize: cubemap,
      log: (g, ms) => log.push([g, Math.round(ms)]),
    });
    const grup = {};
    const stat = {};
    for (const [g, u16] of Object.entries(r.grup)) {
      const u8 = new Uint8Array(u16.buffer);
      let bin = '';
      for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
      grup[g] = btoa(bin);
      // statistik: rata-rata & maks koefisien SH0 (R,G,B) ≈ kecerahan ambien (x0.886 = irradiansi)
      const f = (h) => { const e = (h >> 10) & 31; const m = h & 1023; return (h & 0x8000 ? -1 : 1) * (e === 0 ? 2 ** -14 * (m / 1024) : 2 ** (e - 15) * (1 + m / 1024)); };
      let sum = 0; let max = 0; let n = 0;
      for (let i = 0; i < u16.length; i += 4) { const v = f(u16[i]); sum += v; n += 1; if (v > max) max = v; }
      stat[g] = { sh0Rata: +(sum / n).toFixed(4), sh0Maks: +max.toFixed(4) };
    }
    return { ms: Math.round(performance.now() - t0), log, grup, stat };
  },
};

async function main() {
  const vite = await import(pathToFileURL(join(ROOT, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href);
  const server = await vite.createServer({ root: ROOT, configFile: join(ROOT, 'vite.config.js'), server: { port: PORT, strictPort: true, hmr: false, fs: { strict: false } }, logLevel: 'error' });
  await server.listen();
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu', '--force_high_performance_gpu'] });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    page.setDefaultTimeout(0);
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (['error'].includes(m.type())) errors.push(`${m.type()}: ${m.text()}`); });
    await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load', timeout: 180000 });
    await page.waitForFunction(() => window.__sim?.app && window.__sim.fastTravel && window.__sim.portal, null, { timeout: 240000 });
    await page.evaluate((p) => window.__sim.store.set('graphics.preset', p), o.preset);
    await page.getByText('Mulai Petualangan').click().catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
    console.log('state', await page.evaluate(PAGE.enter));
    const hasil = await page.evaluate(PAGE.bake, { bounces: Number(o.bounces), cubemap: Number(o.cubemap) });
    console.log('bake', hasil.ms, 'ms', JSON.stringify(hasil.log));
    console.log('statistik', JSON.stringify(hasil.stat));
    if (!o.dry) {
      const isi = `/** Atlas GI sekre. DIHASILKAN oleh \`node tools/bake/sekreGi.mjs\` (bounces ${o.bounces}, kubus ${o.cubemap}²) — jangan disunting tangan. */\n`
        + `export const GI_DATA = Object.freeze({\n  versi: 1,\n  grup: {\n${Object.entries(hasil.grup).map(([g, b]) => `    ${g}: '${b}',`).join('\n')}\n  },\n});\n`;
      writeFileSync(join(ROOT, 'src', 'interiors', 'sekre', 'gi.data.js'), isi);
      console.log('ditulis gi.data.js', isi.length, 'byte');
    }
  } finally {
    console.log('galat konsol', JSON.stringify([...new Set(errors)].slice(0, 10), null, 1));
    await browser.close();
    await server.close();
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => process.exit());
