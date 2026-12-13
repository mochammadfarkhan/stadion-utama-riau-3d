#!/usr/bin/env node
/**
 * Bidikan tampilan sekre (R29 Jalur B) — 3 sudut tetap × siang/sore/malam + waktu GPU per frame. TIDAK ikut vitest.
 *   node tools/shots/sekreLook.mjs --out renders/sekre-look/sebelum [--preset tinggi] [--wait 9000] [--only masuk-siang]
 * Vite sendiri di port 5177 (tidak bentrok dev 5173). Cetak: galat konsol, draw call, ms/frame (render sinkron + gl.finish).
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const PORT = 5177;
const { values: o } = parseArgs({ options: {
  out: { type: 'string', default: join(ROOT, 'renders', 'sekre-look') }, preset: { type: 'string', default: 'tinggi' },
  wait: { type: 'string', default: '9000' }, js: { type: 'string', default: '' }, only: { type: 'string', default: '' }, frames: { type: 'string', default: '120' },
  hujan: { type: 'boolean', default: false }, // selasar basah memantul (hujan sejak masuk; beri --wait ≥ 9000)
  ulang: { type: 'boolean', default: false }, // bidikan kedua 0,9 detik kemudian (<nama>-b.jpg): efek bergerak (riak genangan, kedip)
  'js-shot': { type: 'string', default: '' }, // ekspresi JS dievaluasi SETELAH kamera diposisikan, sebelum bidikan (mis. ubah uniform berkas sinar); hasilnya dicetak.
  // Bila diawali '[': larik JSON [{"n":"nama","js":"ekspresi"},…] → satu bidikan per varian (<nama>__<n>.jpg) dalam sesi yang sama.
} });

const SUDUT = {
  masuk: { position: [-0.45, 1.6, -3.35], target: [0.4, 1.0, 2.0], fov: 70 },
  sofa: { position: [1.4, 1.55, 0.3], target: [-2.4, 0.75, 0.3], fov: 70 },
  lemari: { position: [-0.8, 1.55, -1.2], target: [1.5, 1.1, 2.8], fov: 70 },
  genangan: { position: [-0.1, 1.55, -0.9], target: [1.3, 0.1, 1.0], fov: 70 }, // dekat genangan bocor atap
  atap: { position: [0.6, 1.5, -1.6], target: [1.45, 3.6, -0.2], fov: 70 }, // noda bocor plafon di atas genangan
  jendela: { position: [1.6, 1.5, 1.9], target: [-1.95, 1.3, -3.0], fov: 70 }, // menghadap jendela kiri dari dalam: sinar searah cahaya (berkas sinar)
  pintu: { position: [0.5, 1.5, 2.0], target: [-0.3, 1.3, -3.0], fov: 70 }, // menghadap pintu dari dalam
  keluar: { position: [0.3, 1.5, -3.7], target: [5.0, 0.0, -5.2], fov: 70 }, // dari selasar menyusuri lantai semen (basah saat --hujan)
};
const JAM = { siang: 12, sore: 16, malam: 20 };

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  for (const c of [process.env.PLAYWRIGHT_PATH, 'playwright', join(process.env.APPDATA ?? '', 'npm', 'node_modules', 'playwright')].filter(Boolean)) {
    try { return require(c); } catch { /* berikutnya */ }
  }
  throw new Error('playwright tidak ditemukan');
}

const PAGE = {
  async enter(hujan) {
    const s = window.__sim;
    s.rig.exitPov();
    s.store.set('sky.advanceTime', false);
    s.store.set('weather.raining', Boolean(hujan));
    await s.fastTravel('unri-sekre');
    const t0 = performance.now();
    while (!s.app.scene.getObjectByName('region:unri-lembaga')?.userData.lembagaReady && performance.now() - t0 < 90000) await new Promise((r) => setTimeout(r, 200));
    const d = s.portal.doors().find((x) => x.interiorId === 'sekre');
    s.teleport(d.world.x, d.world.z, d.worldYaw + Math.PI);
    await new Promise((r) => setTimeout(r, 1500));
    await s.portal.enter('sekre', { door: d });
    await s.portal.current.built.ready;
    await new Promise((r) => setTimeout(r, 4000)); // tirai 'Menuju sekre' & fade selesai
    return s.portal.state;
  },
  async shot({ hour, pose, wait }) {
    const s = window.__sim;
    s.store.set('sky.hour', hour);
    document.body.classList.add('is-photo');
    const cur = s.portal.current;
    cur.rig.setPhoto(true);
    cur.rig.applyPreset(pose);
    await new Promise((r) => setTimeout(r, wait));
    return true;
  },
  timing(frames) {
    const s = window.__sim;
    const r = s.app.renderer;
    const gl = r.getContext();
    const px = new Uint8Array(4);
    // loop sinkron tak memberi sistem giliran: tandai frame baru tiap iterasi agar render pantulan lantai ikut terukur
    const tick = s.portal.current?.built?.systems?.find((x) => x.id === 'interior.sekre.pantulan');
    const frame = () => { tick?.update(0); s.app.renderFrame(); };
    for (let i = 0; i < 10; i += 1) frame();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t0 = performance.now();
    for (let i = 0; i < frames; i += 1) frame();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // satu sinkron di akhir: throughput, bukan latensi
    const ms = (performance.now() - t0) / frames;
    r.info.reset();
    frame();
    return { exp: Math.round(r.toneMappingExposure * 1000) / 1000, ms: Math.round(ms * 100) / 100, calls: r.info.render.calls, tex: r.info.memory.textures, geo: r.info.memory.geometries };
  },
};

async function main() {
  mkdirSync(o.out, { recursive: true });
  const vite = await import(pathToFileURL(join(ROOT, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href);
  const server = await vite.createServer({ root: ROOT, configFile: join(ROOT, 'vite.config.js'), server: { port: PORT, strictPort: true, hmr: false, fs: { strict: false } }, logLevel: 'error' });
  await server.listen();
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu', '--force_high_performance_gpu'] });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`${m.type()}: ${m.text()}`); });
    await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load', timeout: 180000 });
    await page.waitForFunction(() => window.__sim?.app && window.__sim.fastTravel && window.__sim.portal, null, { timeout: 240000 });
    await page.evaluate((p) => window.__sim.store.set('graphics.preset', p), o.preset);
    await page.getByText('Mulai Petualangan').click().catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
    console.log('state', await page.evaluate(PAGE.enter, o.hujan));
    if (o.js) console.log('js', JSON.stringify(await page.evaluate(o.js))); // dev: mis. "window.__sim.app.post.cityAoPass.uniforms.uDebug.value=1"
    const gpu = await page.evaluate(() => { const gl = window.__sim.app.renderer.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : '?'; });
    console.log('gpu', gpu);
    for (const [jam, hour] of Object.entries(JAM)) {
      for (const [sudut, pose] of Object.entries(SUDUT)) {
        const name = `${sudut}-${jam}`;
        if (o.only && !o.only.split(',').includes(name)) continue;
        await page.evaluate(PAGE.shot, { hour, pose, wait: jam === 'malam' ? Number(o.wait) : 3000 });
        const varian = o['js-shot'].startsWith('[') ? JSON.parse(o['js-shot']) : [{ n: '', js: o['js-shot'] }];
        for (const v of varian) {
          if (v.js) {
            console.log('js-shot', name, v.n, JSON.stringify(await page.evaluate(v.js)));
            await new Promise((r) => setTimeout(r, 700)); // beri waktu satu-dua frame dengan nilai baru
          }
          await page.screenshot({ path: join(o.out, `${name}${v.n ? `__${v.n}` : ''}.jpg`), type: 'jpeg', quality: 88 });
        }
        if (o.ulang) {
          await new Promise((r) => setTimeout(r, 900));
          await page.screenshot({ path: join(o.out, `${name}-b.jpg`), type: 'jpeg', quality: 88 });
        }
        const t = await page.evaluate(PAGE.timing, Number(o.frames));
        console.log('shot', name, JSON.stringify(t));
      }
    }
  } finally {
    console.log('errors', JSON.stringify([...new Set(errors)].slice(0, 20), null, 1));
    await browser.close();
    await server.close();
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => process.exit());
