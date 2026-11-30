# Aset pihak ketiga (mentah, tidak di-commit)

Folder di bawah `assets-src/vendor/` di-gitignore (besar). Unduh ulang dari sumber di bawah bila perlu.

| Folder | Sumber | Versi | Lisensi | Diunduh |
|---|---|---|---|---|
| `human-base-meshes/` | Blender Studio, [Asset Bundles](https://www.blender.org/download/demo-files/) → `https://mirror.blender.org/demo/asset-bundles/human-base-meshes/human-base-meshes-bundle-v1.4.1.zip` (50,6 MB) | 1.4.1 | CC0 1.0 | 2026-10-22 |
| `mixamo/` (`karakter/`, `anim/`) | [mixamo.com](https://www.mixamo.com) (login Adobe oleh user). Animasi: Breathing Idle, Unarmed Walk Forward (In Place), Unarmed Run Forward (In Place), Sitting Idle ("Sitting Still In A Chair"), Sitting ("Sitting Cross Legged"), Typing, Talking ("General Conversation"), Drinking, Guitar Playing ("Playing A Guitar"), Laying ("Laying On Back Idle"), Sitting Talking, Writing — FBX Binary, Without Skin, 30 fps, keyframe reduction none. Karakter: 3 karakter KITA sendiri (`orang/kasual-pria-g`, `orang/pekerja-pria`, `orang/kasual-wanita-g`) diberi pose-T oleh `assets-src/blender/karakter/tpose_export.py` → `assets-src/vendor/mixamo-up/` → diunggah ke Mixamo (auto-rigger, rangka standar) → diunduh FBX pose-T sebagai `pria1/pria2/wanita1` | 2026-11-29 | Mixamo: royalti-gratis untuk proyek komersial/non-komersial termasuk game (FAQ Adobe Mixamo, diperbarui 2021-09-14); larangan menyebar ulang berkas mentah ([INFERENSI] dari tanya-jawab komunitas Adobe) → FBX mentah TIDAK di-commit, hanya GLB hasil konversi di `public/models/mixamo/`. Kredit opsional | 2026-11-29 |

## Catatan Human Base Meshes
- `GEO-body_male_stylized` dan `GEO-body_female_stylized`: 12.502 verteks / 25.000 segitiga, **topologi identik**
  (urutan poligon sama) → bisa di-morph pria↔wanita lewat shape key. Tinggi 1,80 m / 1,62 m, A-pose, tanpa rig.
- `Head - Generic Topology`: 632 segitiga (sebelum subsurf), shape key `Toon_MALE`, `Toon_FEMALE`, `Toon_Anime_Kid`, dll.
- Butuh Blender ≥ 4.2.

## Catatan Mixamo (karakter + animasi)
- Konversi: `"C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" -b --python-expr "import runpy;print(runpy.run_path(r'assets-src/blender/karakter/mixamo_convert.py')['build']())" -- --src assets-src/vendor/mixamo --out public/models/mixamo --hijab off`
  (id di tabel `GENDER` skrip; wanita mendapat varian hijab `wanita1-hijab.glb` dari `mixamo_hijab.py`, warna per NPC dari data).
- Karakter kita di-rig oleh auto-rigger Mixamo dengan **41 tulang** (tangan "mitten": hanya jempol + telunjuk), bukan 65. `anim.glb` memakai
  rangka karakter pertama; tulang yang tak ada di klip diam di pose-rest. Tidak berpengaruh pada tampilan badan.
- Mixamo menyatukan mesh yang berbagi material: rambut `wanita1` dipisah lagi oleh konverter lewat warna palet UV (`split_hair_by_palette`) supaya hijab bisa menggantikannya. `kasual-wanita-k` tidak dipakai (celana pendek + crop top tak cocok berhijab).
- Laju klip walk/run diukur dengan `MIXAMO_SPEED` (`src/entities/Mixamo.js`).
- Karakter tambahan `pria3` (kasual-pria-k), `pria4` (dokter-pria), `wanita2` (lansia-wanita, berhijab), `wanita3` (polisi-wanita = satpam)
  TIDAK lewat auto-rigger Mixamo (gagal "Unknown error while generating motion" berulang kali): `assets-src/blender/karakter/mixamo_reskin.py`
  menyalin bobot kulit dari rangka Mixamo `pria1`/`wanita1` (transfer titik terdekat, rangka diskalakan ke tinggi sasaran), lalu
  `mixamo_convert.py` seperti biasa. Aksesori (kacamata, stetoskop) digabung ke badan di `tpose_export.py`.
