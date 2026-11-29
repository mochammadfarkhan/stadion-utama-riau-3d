# Aset pihak ketiga (mentah, tidak di-commit)

Folder di bawah `assets-src/vendor/` di-gitignore (besar). Unduh ulang dari sumber di bawah bila perlu.

| Folder | Sumber | Versi | Lisensi | Diunduh |
|---|---|---|---|---|
| `human-base-meshes/` | Blender Studio, [Asset Bundles](https://www.blender.org/download/demo-files/) → `https://mirror.blender.org/demo/asset-bundles/human-base-meshes/human-base-meshes-bundle-v1.4.1.zip` (50,6 MB) | 1.4.1 | CC0 1.0 | 2026-10-22 |
| `mixamo/` (`karakter/`, `anim/`) | [mixamo.com](https://www.mixamo.com) (login Adobe oleh user). Animasi: Breathing Idle, Unarmed Walk Forward (In Place), Unarmed Run Forward (In Place), Sitting Idle ("Sitting Still In A Chair"), Sitting ("Sitting Cross Legged"), Typing, Talking ("General Conversation"), Drinking, Guitar Playing ("Playing A Guitar"), Laying ("Laying On Back Idle"), Sitting Talking, Writing — FBX Binary, Without Skin, 30 fps, keyframe reduction none. Karakter: 4 karakter KITA sendiri (`orang/kasual-pria-g`, `orang/pekerja-pria`, `karakter/preset-tactical_hijab`, `karakter/preset-cardigan_hijab`) diberi pose-T oleh `assets-src/blender/karakter/tpose_export.py` → `assets-src/vendor/mixamo-up/` → diunggah ke Mixamo (auto-rigger, rangka standar) → diunduh FBX pose-T sebagai `pria1/pria2/hijab1/hijab2` | 2026-11-29 | Mixamo: royalti-gratis untuk proyek komersial/non-komersial termasuk game (FAQ Adobe Mixamo, diperbarui 2021-09-14); larangan menyebar ulang berkas mentah ([INFERENSI] dari tanya-jawab komunitas Adobe) → FBX mentah TIDAK di-commit, hanya GLB hasil konversi di `public/models/mixamo/`. Kredit opsional | 2026-11-29 |

## Catatan Human Base Meshes
- `GEO-body_male_stylized` dan `GEO-body_female_stylized`: 12.502 verteks / 25.000 segitiga, **topologi identik**
  (urutan poligon sama) → bisa di-morph pria↔wanita lewat shape key. Tinggi 1,80 m / 1,62 m, A-pose, tanpa rig.
- `Head - Generic Topology`: 632 segitiga (sebelum subsurf), shape key `Toon_MALE`, `Toon_FEMALE`, `Toon_Anime_Kid`, dll.
- Butuh Blender ≥ 4.2.

## Catatan Mixamo (karakter + animasi)
- Konversi: `"C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" -b --python-expr "import runpy;print(runpy.run_path(r'assets-src/blender/karakter/mixamo_convert.py')['build']())" -- --src assets-src/vendor/mixamo --out public/models/mixamo --hijab off`
  (id `hijab1/hijab2` = berhijab dari sananya → manifest `bawaan: true`; id lain di tabel `GENDER` skrip).
- Karakter kita di-rig oleh auto-rigger Mixamo dengan **41 tulang** (tangan "mitten": hanya jempol + telunjuk), bukan 65. `anim.glb` memakai
  rangka karakter pertama (hijab1, 33 tulang); tulang yang tak ada di klip diam di pose-rest. Tidak berpengaruh pada tampilan badan.
- Warna verteks (tudung berwarna di preset hijab) hilang di Mixamo → tudung `hijab1` jadi putih. Dibiarkan; hasil bake ke tekstur lebih buruk (tudung hitam).
- Laju klip walk/run diukur dengan `MIXAMO_SPEED` (`src/entities/Mixamo.js`).
