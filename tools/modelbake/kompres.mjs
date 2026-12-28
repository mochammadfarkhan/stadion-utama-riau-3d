#!/usr/bin/env node
/**
 * Kompres GLB di public/models (meshopt + tekstur WebP) agar unduhan kecil.   npm run bake:model [-- --out <folder>] [awalan…]
 * Jalankan setelah mengekspor GLB baru dari Blender; berkas yang sudah terkompresi dilewati.
 * Sengaja TANPA kuantisasi posisi: posisi/UV tetap Float32 dan pohon node tidak berubah, sehingga kode yang menggabung
 * geometri (mergeGeometries, instancing) aman. Hanya normal yang jadi oktahedral 8 bit; `world/assets/models.js`
 * mengembalikannya ke Float32 saat dimuat.
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, reorder, resample, textureCompress } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const MODELS = join(fileURLToPath(new URL('../../', import.meta.url)), 'public', 'models');
/** Bit posisi per rentang bbox terbesar: model 10 m -> langkah 0,15 mm. Nilai tetap float, hanya lebih mudah dikompres. */
const POSITION_BITS = 16;

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const outDir = at >= 0 ? args.splice(at, 2)[1] : MODELS;

/** Bulatkan posisi ke kisi pangkat dua (tetap Float32). */
function snapPositions(doc) {
  const seen = new Set();
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    const array = pos?.getArray();
    if (!(array instanceof Float32Array) || seen.has(pos)) continue;
    seen.add(pos);
    const min = pos.getMin([]);
    const max = pos.getMax([]);
    const range = Math.max(...max.map((v, i) => v - min[i]), 1e-6);
    const step = 2 ** Math.ceil(Math.log2(range / 2 ** POSITION_BITS));
    pos.setArray(array.map((v) => Math.round(v / step) * step));
  }
}

const listGlb = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  if (e.isDirectory()) return e.name === '_fixture' ? [] : listGlb(join(dir, e.name));
  return e.name.endsWith('.glb') ? [join(dir, e.name)] : [];
});

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

async function compress(file) {
  const rel = relative(MODELS, file).replaceAll('\\', '/');
  const before = statSync(file).size;
  const doc = await io.readBinary(new Uint8Array(readFileSync(file)));
  if (doc.getRoot().listExtensionsUsed().some((e) => e.extensionName === EXTMeshoptCompression.EXTENSION_NAME)) return null;
  doc.setLogger(new Logger(Logger.Verbosity.ERROR));
  snapPositions(doc);
  await doc.transform(
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE] }),
    resample(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 86, effort: 6 }),
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    prune({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE], keepLeaves: true, keepAttributes: true, keepIndices: true, keepSolidTextures: true }),
  );
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  const bytes = await io.writeBinary(doc);
  const small = bytes.byteLength < before;
  const target = join(outDir, rel);
  if (small || outDir !== MODELS) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, small ? bytes : readFileSync(file));
  }
  return { rel, before, after: small ? bytes.byteLength : before };
}

const files = listGlb(MODELS).filter((f) => !args.length || args.some((a) => relative(MODELS, f).replaceAll('\\', '/').startsWith(a)));
const rows = (await Promise.all(files.map(compress))).filter(Boolean);
const groups = {};
for (const r of rows) {
  const g = (groups[r.rel.split('/')[0]] ??= { berkas: 0, sebelumKB: 0, sesudahKB: 0 });
  g.berkas += 1;
  g.sebelumKB += r.before / 1024;
  g.sesudahKB += r.after / 1024;
}
for (const g of Object.values(groups)) { g.sebelumKB = Math.round(g.sebelumKB); g.sesudahKB = Math.round(g.sesudahKB); }
console.table(groups);
const sum = (k) => (rows.reduce((a, r) => a + r[k], 0) / 1048576).toFixed(2);
console.log(`${rows.length} berkas: ${sum('before')} MB -> ${sum('after')} MB (${files.length - rows.length} sudah terkompresi)`);
