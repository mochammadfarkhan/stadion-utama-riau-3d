# Optimasi: istilah, hasil ukur, dan langkah berikutnya

Tiga tujuan yang berbeda dan alat yang berbeda: **ringan** (FPS stabil), **enak dipandang** (gambar tajam dan terbaca), **kecil** (unduhan pemain).
Ukur dulu, baru ubah. Diperbarui 2026-12-31.

## Hasil putaran 2026-12-28

| Hal | Sebelum | Sesudah | Cara ukur |
|---|---|---|---|
| Unduhan sampai menu siap | 8,51 MB | 5,28 MB | `tools/shots/unduhan.mjs` (gzip, cache kosong) |
| Waktu sampai Mulai, 5 Mbps | 20,3 dtk | 11 dtk | sama, `--mbps 5`, 1 putaran |
| Waktu sampai Mulai, 20 Mbps | 11,4–13,7 dtk | 6,6–7,9 dtk | sama; beberapa putaran, build lama dan baru di laptop yang sama |
| Klik Mulai → tiba di sekre | 2,5–3,3 dtk | 1,1–4,1 dtk | `tibaDetik`; ±4 dtk bila langsung diklik, ±1,5 dtk bila menu sempat terbuka 8 dtk |
| Model 3D `public/models` | 29,95 MB | 11,02 MB | `npm run bake:model` |
| Memori tekstur PBR (Tinggi, rektorat) | 75,3 MB | 22,3 MB | `pbrMemory()`, KTX2 vs `?nokt2` |
| Draw call utama, Rendah: sekre / jalan / rektorat | 154 / 146 / 184 | 139 / 121 / 159 | hitung per pass, titik sama |
| Segitiga di depan stadion, Rendah | 2,34 jt | 1,95 jt | sama |
| Draw call stadion, Tinggi: depan / malam / plaza | 395 / 430 / 341 | 216 / 228 / 207 | hitung per pass utama, kawasan sekre dilepas |
| Draw call stadion, Tinggi: tepat di garis terowongan utara / di dalam | 386 / 282 | 278 / 236 | sama, tanpa mahasiswa kampus (jumlahnya berubah tiap pengukuran, +12–32); isi stadion terlihat, jadi tetap digambar |
| Segitiga di depan stadion, Tinggi | 2,21 jt | 1,31 jt | sama |

FPS dan waktu CPU sengaja tidak dicantumkan: pengukuran "sebelum" berjalan bersamaan dengan pekerjaan lain, jadi tidak adil dibandingkan.

Akar masalah yang ditemukan:
- **Resolusi adaptif tersangkut buram.** Syarat naik "frame < 80% target" mustahil tercapai saat FPS dibatasi 60/30. Sekarang resolusi dicoba naik berkala.
- **KTX2 mati diam-diam sejak a34cda0.** Bake ulang tekstur menghapus penanda `ktx2` di manifest. Sekarang dipertahankan dan dijaga tes.
- **Mulai menunggu latar menu.** Tombol kini aktif begitu dunia bisa dimainkan; latar memudar masuk setelah shadernya siap (`App.holdRender` / `releaseRender`), dan render ditahan selama layar perjalanan.
- **Shader tidak benar-benar dihangatkan.** `compileAsync` three hanya menunggu varian terakhir tiap material, dan varian bayangan dikompilasi dengan kunci yang salah (`shadowMapEnabled`), sehingga dikompilasi ulang saat dipakai. Lihat `App.precompile` dan `#compileShadow`.
- **Isi stadion digambar walau tertutup fasad.** Kursi, penonton, lapangan, dan lintasan kini dilewati saat kamera di luar dan rendah, kecuali di garis pandang terowongan gate utama ≤ 90 m (`world/stadium/interiorSight.js`, dipasang `app/stadiumInterior.js`). Diuji per piksel dari 288 titik keliling: beda paling besar 36 dari 129.600 piksel.
- **Benda kecil beda warna = satu draw call per warna.** Digabung dengan `mergeVertexColors` (gerobak, sepeda, properti, terowongan, monumen dengan `mergeColors`); 12 papan gate jadi satu atlas (`world/props/signAtlas.js`).
- **Satu orang = satu draw call (atau lebih).** Peserta senam, pejalan plaza, dan pelari kini satu mesh per kelompok dengan atlas palet (`entities/Orang.kerumunan.js`); aksesori pack orang menyatu ke badan (mahasiswa kampus memakai model Mixamo, belum tersentuh); pedagang, pemain badminton, dan skater dipanggang jadi satu mesh ber-tulang (dulu ±17 saat dekat). Kaca dan tulisan gerobak dilewati > 70 m, pedagang > 260 m.
- **Orang di belakang kamera tetap digambar.** Frustum culling karakter ber-skin dulu dimatikan (`entities/skinnedCull.js`).

## Mode realistis (hanya preset Tinggi, 2026-12-31)

Saklar `graphics.realistis` → `styleState.realistis` (`engine/styleState.js`, dengar lewat `onStyleState`). Mati = tampilan kartun lama persis. Auto-turun kualitas (< 45 FPS terus-menerus) hanya melepas efek beratnya (`styleState.realistisBerat`: rumput lebat, pohon daun, pasca-proses); langit dan material tetap. Dilepas dua kali = tetap mati sampai setelan diubah.

| Teknik (istilah) | Di game ini | Berkas |
|---|---|---|
| Atmospheric scattering, awan raymarch, IBL (PMREM) | langit, awan bervolume, mendung saat hujan, pantulan langit di benda | `world/SkyRealistis.js`, `config/realistis.js` |
| SSR (screen-space reflection) + genangan dari noise | lantai basah memantul saat hujan | `core/postprocessing/pantulanShader.js` |
| SSAO, contact shadow, god rays | gelap di sudut, bayangan tipis di kaki benda, berkas matahari | `core/postprocessing/RealistisPass.js`, `config/pascaRealistis.js` |
| Rumput instanced + masker | ±170 ribu bilah mengikuti kamera, 2 draw call; masker dihitung dicicil per frame | `world/GrassLebat*.js` |
| Leaf card, LOD, inti buram (kurangi overdraw), bayangan khusus | pohon stadion, kampus, kota | `world/vegetation/pohonDaun*.js` |
| PBR, variasi makro (anti-tiling) | aspal, paving, beton, tanah, lapangan, dinding | `world/textures/tanahRealistis.js`, `permukaanDetail.js`, `city/groundDetail.js` |

Biaya di RTX 3050 Laptop (1600×900 × 1,25; GPU sedang panas dan berjalan ±1 GHz dari maks 2,1): waktu GPU mati → nyala: kampus 6,6 → 9–13 ms, depan sekre 14,3 → 18–19 ms, tugu 10 → 14 ms, parkiran hujan 11,3 → 18 ms (timer GPU membesar saat dibatasi vsync); median frame tetap 16,7 ms di keempatnya. Bersepeda: sama lancarnya dengan mode mati setelah pemuatan awal. HP belum diuji.

Pelajaran: `tools`/headless yang sibuk memicu auto-turun, jadi kunci `timer.getDelta` ≤ 1/60 saat membidik; bidikan diam tidak memperlihatkan sentakan (masker rumput sempat membekukan game 1–2 detik tiap 8 m), jadi selalu ukur sambil bersepeda.

### Sentakan di kampus (2026-12-31)

- **Auto-turun mengganti material = shader dikompilasi ulang satu per satu**, game beku 1,2–4,3 dtk justru saat GPU sedang berat. Kini auto-turun tidak menyentuh material; saklar manual memakai `App.recompile()` (paralel, gambar terakhir tetap di layar; 4,7 → ±0,9 dtk).
- **Rincian petak kota (atap, pohon, marka) dibangun sekaligus**, sampai 33 ms dalam satu frame. Kini generator (`tileDetailSteps`) dicicil 3 ms per frame oleh `TileLoader` (40 ms selama layar muat, 12 ms di mode peta).
- Tanah kampus, masker rumput, dan ikatan klip mahasiswa juga dipotong lebih kecil; `pointInPolygon` tanpa destrukturisasi (dulu ±150 MB sampah memori per 45 dtk).
- Cara ukur: seret pemain melintasi kampus ±45 dtk, lalu lihat ms tiap sistem per frame dari profil CPU. FPS tidak bisa dipercaya bila proyek lain sedang memakai CPU.

## Mode peta (K), 2026-12-31

RTX 3050 Laptop, Chromium headless, layar 1536×864 ×1,25 (= 1920×1080), kamera sama. `awal` = sesudah intro K, `tengah` = zoom 3, `jauh` = zoom 14. Angka per frame termasuk pass bayangan.

| Hal | awal | tengah | jauh |
|---|---|---|---|
| Draw call (adegan + bayangan, Rendah) | 199 → 152 | 297 → 261 | 154 → 136 |
| Segitiga (juta) | 1,99 → 1,21 | 3,37 → 1,03 | 3,10 → 2,89 |
| Memori geometri (MB) | 226 → 188 | 215 → 176 | 292 → 217 |

Lain-lain: kamera diam → 30 fps (dulu 60 di Sedang/Tinggi); AO kota setengah resolusi 2,3–4,2 → 0,8–1,3 ms GPU (indikatif, mesin sedang dipakai); `updateMatrixWorld` 2,7 → 1,4 ms (7.453 → 2.409 objek ditelusuri); simpul bangunan jauh −30% (diindeks); memuat kota jauh ±3,6 → 1,4 dtk CPU; peta lengkap sesudah K 14–25 dtk (pencicilan 3 ms/frame dari 7101914 membuatnya 32–62 → jatah 12 ms di mode peta; sebelum pencicilan 13–19).

Yang dipakai: blok kota jauh tanpa isi di layar tidak digambar (`farCity.js`, sel hunian 500 m); pohon petak bertajuk 8 segitiga di atas 3 km dan atap/marka dipadatkan 36 → 12 byte/simpul (`tileMerge.js`); gabungan jarak jauh berposisi Int16; bayangan diam dipakai ulang, entitas & minimap tersembunyi dijeda (`app/cityPreview.js`).

Tampilan (beda piksel bidikan beku): awal dan jauh ≤ 0,6% piksel berbeda nyata; tengah ±10% karena bentuk tajuk (luas hijau tetap 22%). Atap mode jalan tidak berubah.

Pelajaran: `roofs.js` memasang `matrixAutoUpdate = false`, jadi skala kuantisasi butuh `updateMatrix()` (tanpa itu atap hilang tanpa galat — tertangkap dari bidikan).

Berikutnya bila masih berat: geometri petak `jauh` masih 1,2 juta segitiga (atap 0,5 juta) → versi jauh tanpa detail atap; bangunan jauh 1,4 juta segitiga → ambang `farDetail` lebih agresif.

## Istilah

### Ringan dijalankan
| Istilah | Arti | Di game ini |
|---|---|---|
| Draw call | satu perintah gambar dari CPU ke GPU | anggaran ≤ 250; kampus lolos; stadion 196–278, tergantung titik |
| Instancing / BatchedMesh | banyak benda digambar dalam satu perintah (satu bentuk / banyak bentuk) | kursi, rumput, pohon / pohon UKM, motor |
| Frustum culling | yang di luar pandangan tidak digambar | ✅ termasuk orang (baru) |
| Occlusion culling | yang tertutup benda lain tidak digambar | belum; baru perlu bila terukur |
| LOD / HLOD | versi sederhana untuk benda jauh / satu blok jauh digabung | ✅ orang, gedung, kursi (baru) / kota jauh |
| Overdraw | piksel yang sama dicat berkali-kali (kaca, air) | kecil |
| Baking | cahaya dihitung sekali di awal | GI sekre |
| Streaming | dunia dimuat per potongan saat didekati | tile kota, region |
| Resolusi dinamis | resolusi turun saat berat, naik saat ringan | ✅ diperbaiki |
| Shader warm-up | shader disiapkan sebelum dipakai agar tidak tersendat | ✅ di layar muat |
| Frame budget / pacing | jatah 16,7 ms per frame / jarak antarframe rata | batas FPS |

### Enak dipandang
| Istilah | Arti | Catatan |
|---|---|---|
| Art direction, palet | aturan gaya dan daftar warna terbatas | paling murah dan paling berdampak |
| Siluet, value | bentuk luar dan beda terang-gelap | uji bidikan dalam hitam-putih |
| Visual hierarchy | yang penting paling menonjol | latar lebih kalem daripada benda interaktif |
| Ambient occlusion, GI | gelap di sudut, cahaya pantulan | bake bila bisa |
| Tone mapping, color grading | pemetaan terang dan warna suasana | AgX + `gradingShader` |
| Fog / perspektif udara | yang jauh memudar | murah, memberi kedalaman |
| Anti-aliasing | tepi tidak bergerigi | FXAA |
| Game feel / juice | respons gerak, suara, partikel yang memuaskan | kartu R13, R17, R18 |

### Kecil diunduh
| Istilah | Arti | Di game ini |
|---|---|---|
| Meshopt | kompresi model dan animasi | ✅ semua GLB (baru) |
| KTX2 (UASTC / ETC1S) | tekstur yang tetap terkompresi di GPU | ✅ 13 set; hemat memori GPU, bukan unduhan |
| Quantization | angka disimpan kurang teliti | hanya normal; posisi tetap Float32 agar penggabungan geometri aman |
| Code splitting, lazy loading | kode/aset dimuat saat dibutuhkan | sebagian |
| Tekstur prosedural | gambar dibuat oleh kode | atlas, dekal |

Tidak dikejar: pindah WebGPU, Draco (meshopt sudah cukup), impostor, CSM, dan menulis ulang riwayat git (tidak mengubah unduhan pemain).
Pembekuan matriks objek statis juga tidak: penyumbangnya tulang karakter tersembunyi yang sudah dilewati.

## Berikutnya, urut dampak
1. **Beku ±1,3 dtk satu kali di menu** saat latar stadion pertama tergambar (hanya bila menu dibiarkan ±5 dtk): frame pertama menunggu GPU. Mencicil `getUniforms` sudah dicoba, tidak menolong.
2. **Stadion masih 267–278 draw call di garis terowongan utara:** isi stadion ikut tergambar di sana; sisanya pemain bola (11), kursi (17), tanah distrik, dan tile kota.
3. **Atlas kanvas 2048² (±21 MB per lembar di GPU):** bake ke KTX2, periksa keterbacaan tulisan.
4. **Chunk utama 1,2 MB (487 KB gzip):** pisahkan interior sekre, `gi.data.js` 92 KB lebih dulu.

Sumber utama: [dokumentasi three.js](https://threejs.org/docs/), [Khronos KTX Artist Guide](https://github.com/KhronosGroup/3D-Formats-Guidelines/blob/main/KTXArtistGuide.md),
[meshoptimizer](https://github.com/zeux/meshoptimizer), [MDN WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices),
[batas GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits).
