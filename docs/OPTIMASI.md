# Optimasi: istilah, hasil ukur, dan langkah berikutnya

Tiga tujuan yang berbeda dan alat yang berbeda: **ringan** (FPS stabil), **enak dipandang** (gambar tajam dan terbaca), **kecil** (unduhan pemain).
Ukur dulu, baru ubah. Diperbarui 2026-12-28.

## Hasil putaran 2026-12-28

| Hal | Sebelum | Sesudah | Cara ukur |
|---|---|---|---|
| Unduhan sampai menu siap | 8,51 MB | 5,28 MB | `tools/shots/unduhan.mjs` (gzip, cache kosong) |
| Waktu sampai Mulai, 5 Mbps | 20,3 dtk | 14,8 dtk | sama, `--mbps 5`, 1 putaran |
| Waktu sampai Mulai, 20 Mbps | ±11 dtk | ±11 dtk | sama; yang lama = gambar peta ±2 dtk + tahap shader/jeda ±4 dtk, bukan unduhan |
| Model 3D `public/models` | 29,95 MB | 11,02 MB | `npm run bake:model` |
| Memori tekstur PBR (Tinggi, rektorat) | 75,3 MB | 22,3 MB | `pbrMemory()`, KTX2 vs `?nokt2` |
| Draw call utama, Rendah: sekre / jalan / rektorat | 154 / 146 / 184 | 139 / 121 / 159 | hitung per pass, titik sama |
| Segitiga di depan stadion, Rendah | 2,34 jt | 1,95 jt | sama |

FPS dan waktu CPU sengaja tidak dicantumkan: pengukuran "sebelum" berjalan bersamaan dengan pekerjaan lain, jadi tidak adil dibandingkan.

Akar masalah yang ditemukan:
- **Resolusi adaptif tersangkut buram.** Syarat naik "frame < 80% target" mustahil tercapai saat FPS dibatasi 60/30. Sekarang resolusi dicoba naik berkala.
- **KTX2 mati diam-diam sejak a34cda0.** Bake ulang tekstur menghapus penanda `ktx2` di manifest. Sekarang dipertahankan dan dijaga tes.
- **Orang di belakang kamera tetap digambar.** Frustum culling karakter ber-skin dulu dimatikan (`entities/skinnedCull.js`).

## Istilah

### Ringan dijalankan
| Istilah | Arti | Di game ini |
|---|---|---|
| Draw call | satu perintah gambar dari CPU ke GPU | anggaran ≤ 250; kampus lolos, stadion ±470 belum |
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
1. **Waktu sampai Mulai:** pangkas tahap "Menggambar peta" (±2 dtk) dan tunggu `START_BUTTON_WAIT_MS` (sampai 4 dtk); ukur juga waktu tiba di sekre, bukan hanya tombol.
2. **Stadion ±470 draw call:** kabut menutup tanah dan gedung distrik yang jauh; gabungkan properti fasad dan tribun.
3. **Atlas kanvas 2048² (±21 MB per lembar di GPU):** bake ke KTX2, periksa keterbacaan tulisan.
4. **Chunk utama 1,2 MB (487 KB gzip):** pisahkan interior sekre, `gi.data.js` 92 KB lebih dulu.

Sumber utama: [dokumentasi three.js](https://threejs.org/docs/), [Khronos KTX Artist Guide](https://github.com/KhronosGroup/3D-Formats-Guidelines/blob/main/KTXArtistGuide.md),
[meshoptimizer](https://github.com/zeux/meshoptimizer), [MDN WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices),
[batas GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits).
