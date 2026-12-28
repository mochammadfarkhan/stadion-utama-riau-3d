#!/usr/bin/env node
/**
 * Pengukur unduhan & waktu muat hasil build seperti di GitHub Pages: server statis ber-gzip, cache kosong, jaringan dibatasi.
 *   npx vite build && node tools/shots/unduhan.mjs [--dist dist] [--mbps 20]
 * Cetak: detik sampai tombol Mulai aktif, detik dari klik Mulai sampai tiba (beserta tahapnya), frame terpanjang selama menu + byte terkirim per folder sampai menu siap, lalu sampai tiba di titik mulai.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';

const { values: o } = parseArgs({ options: { dist: { type: 'string', default: 'dist' }, mbps: { type: 'string', default: '20' }, menu: { type: 'string', default: '1' } } });
const DIST = resolve(o.dist);
const BASE = readFileSync(join(DIST, 'index.html'), 'utf8').match(/src="([^"]*\/)assets\//)?.[1] ?? '/'; // '/stadion-utama-riau-3d/' bila GITHUB_PAGES
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const sent = new Map(); // folder -> byte
const server = createServer((req, res) => {
  const rel = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname.replace(BASE, '/'))).replace(/^[\\/]+/, '') || 'index.html';
  try {
    const raw = readFileSync(join(DIST, rel));
    const body = ['.webp', '.woff2'].includes(extname(rel)) ? raw : gzipSync(raw);
    const dir = rel.split(/[\\/]/).slice(0, -1).slice(0, 2).join('/') || '(akar)';
    sent.set(dir, (sent.get(dir) ?? 0) + body.length);
    res.writeHead(200, { 'content-type': TYPE[extname(rel)] ?? 'application/octet-stream', ...(body === raw ? {} : { 'content-encoding': 'gzip' }) }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { chromium } = (() => {
  const require = createRequire(import.meta.url);
  for (const c of [process.env.PLAYWRIGHT_PATH, 'playwright', join(process.env.APPDATA ?? '', 'npm', 'node_modules', 'playwright')].filter(Boolean)) {
    try { return require(c); } catch { /* kandidat berikutnya */ }
  }
  throw new Error('playwright tidak ditemukan');
})();
const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const cdp = await page.context().newCDPSession(page);
await cdp.send('Network.enable');
await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: (Number(o.mbps) * 1e6) / 8, uploadThroughput: 1e6 });
const snap = () => {
  const rows = Object.fromEntries([...sent].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => [k, Math.round(v / 1024)]));
  return { totalMB: +([...sent.values()].reduce((a, b) => a + b, 0) / 1048576).toFixed(2), perFolderKB: rows };
};
await page.goto(`http://127.0.0.1:${server.address().port}${BASE}`, { waitUntil: 'commit' });
await page.waitForFunction(() => { const b = document.getElementById('start'); return b && !b.disabled; }, null, { timeout: 75000, polling: 100 })
  .catch((err) => { console.error('Mulai tidak pernah aktif:', err.message.split('\n')[0], snap(), errors); process.exit(1); });
const mulaiDetik = +(await page.evaluate(() => performance.now() / 1000)).toFixed(1);
const langkah = await page.evaluate(() => Object.fromEntries(performance.getEntriesByType('mark').filter((m) => m.name.startsWith('muat:')).map((m) => [m.name.slice(5), Math.round(m.startTime)])));
const menu = snap();
const TUNGGU_MENU = Number(o.menu) * 1000; // berapa lama pemain melihat menu sebelum menekan Mulai
const bekuMenuMs = await page.evaluate((ms) => new Promise((done) => { // jeda antar-frame terpanjang di menu = seberapa tersendat
  const t0 = performance.now(); let last = t0; let max = 0;
  const f = (t) => { max = Math.max(max, t - last); last = t; if (performance.now() - t0 < ms) requestAnimationFrame(f); else done(Math.round(max)); };
  requestAnimationFrame(f);
}), TUNGGU_MENU);
const klik = await page.evaluate(() => { const t = performance.now(); document.getElementById('start').click(); return t; });
await page.waitForTimeout(300);
await page.waitForFunction(() => document.getElementById('travel-screen')?.classList.contains('hidden'), null, { timeout: 120000, polling: 100 });
const tiba = await page.evaluate((t0) => ({
  detik: +((performance.now() - t0) / 1000).toFixed(1),
  tahap: Object.fromEntries(performance.getEntriesByType('mark').filter((m) => m.name.startsWith('tujuan:')).map((m) => [m.name.slice(7), Math.round(m.startTime - t0)])),
}), klik);
await page.waitForTimeout(3000);
console.log(JSON.stringify({ mbps: Number(o.mbps), mulaiDetik, tibaDetik: tiba.detik, bekuMenuMs, langkah, tahapTiba: tiba.tahap, menu, tiba: snap(), errors: errors.slice(0, 8) }, null, 1));
await browser.close();
server.close();
process.exit(0);
