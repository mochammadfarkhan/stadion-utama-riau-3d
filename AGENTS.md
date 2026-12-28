# Aturan kerja (Simulator Stadion Utama Riau + Kampus UNRI)

Proyek hobi: **cepat dan sederhana mengalahkan lengkap**. Bahasa: Indonesia. Kerjakan sampai tuntas, lapor ≤ 8 baris (apa berubah, cara mencoba, yang belum yakin).

## Alur
- `grep` dulu, buka hanya berkas terkait. Satu agen langsung mengerjakan; subagent hanya untuk riset/audit besar.
- Cek cepat: `npm run lint` + tes berkas terkait (`node node_modules/vitest/vitest.mjs run <path>`). Suite penuh + `npm run build` hanya sebelum push kode besar.
- Visual: 1–2 bidikan yang dibaca sendiri (`tools/shots/*`, port dev 5173, `--wait 9000` untuk malam); lewati bila bukan visual.
- Tes hanya untuk logika berisiko (matematika, data, collider, bake). Tidak ada tes visual/layout.

## Git
- Semua langsung di `main`: tanpa branch, PR, worktree. Mulai sesi `git pull --ff-only`; commit kecil lalu push (push = deploy GitHub Pages, jadi kode harus lulus lint + tes dulu).
- `git add <file>` dan `git commit -m "…"` sebagai dua perintah terpisah (hook memblokir gabungan). Hanya `git add` berkas yang diubah sendiri.
- Perubahan user yang belum di-commit jangan disentuh; jangan stash/reset/hapus berkas user.

## Aturan
- Fitur baru langsung aktif (default) kecuali diminta opt-in.
- "Percantik" harus terlihat dari kamera game: bidik sebelum dan sesudah dengan kamera sama; bila sulit dibedakan = gagal, lapor jujur (`docs/model/RESEP.md` §0).
- Fakta mengalahkan gaya: tandai `[INFERENSI]` bila bukan dari sumber; jangan mengarang nama (UKM user = **ERC**, ruang D5).
- Anggaran: draw call region ≤ 250, tekstur GPU ≤ 70 MB, konten berulang lewat generator + instancing.

## Baca hanya bila menyentuh area itu
- Arsitektur/lapisan/region: `docs/ARSITEKTUR.md` (lapisan ESLint tidak boleh impor lintas). Koordinat: +X timur, +Z selatan (meter).
- Perbaikan dari kritik: `docs/rencana/README.md` (satu kartu = satu commit). Kota: `docs/kota/PLAN.md`.
- Model 3D: `docs/model/RESEP.md` (tanpa `generate_3d`); detail landmark kecil: `docs/model/POTONGAN.md` + `src/city/parts.data.js`.
- Blender: `"C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b --python-expr "import runpy;print(runpy.run_path(r'<skrip>')['build']())"`; skrip di `assets-src/blender/`.
- Setelah mengekspor GLB baru ke `public/models/`: `npm run bake:model` (meshopt; yang sudah terkompresi dilewati). Istilah, angka, dan langkah optimasi: `docs/OPTIMASI.md`.
- Sekre (cahaya, pantulan, berkas sinar, GI): `docs/rencana/R29-sekre-blender-shader.md` B10–B13. GI terbake dibuat ulang dengan `node tools/bake/sekreGi.mjs` bila denah/perabot/lampu sekre berubah banyak; bidik: `tools/shots/sekreLook.mjs` (`--js-shot` varian parameter).
- Alat pratinjau (dev): `/ruang-uji.html` (`tools/shots/uji.mjs --q "orang=…&anim=…"`), `/kit-gallery.html` (`kit=K14&fokus=0`, `malam=1`; bidik semua: `tests/e2e/kitGallery.shot.mjs --out renders/galeri-kit`).
- Arsip rencana lama ada di luar repo (`../stadion-arsip/`): jangan dibaca.
