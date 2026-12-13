# R29 — Sekre: perabot Blender berkualitas + shader enak dipandang

> **Untuk eksekutor:** baca `docs/rencana/README.md`, `docs/model/RESEP.md` (§0 "percantik harus terlihat"; tanpa `generate_3d`), `docs/model/POTONGAN.md`. UKM = **ERC**, ruang **D5**.
> Dua jalur **independen** (boleh dua agen paralel, berkas berbeda): **Jalur A = agen Blender** (bentuk/GLB), **Jalur B = agen shader** (tampilan/cahaya).
> Aturan: kerja langsung di `main`, commit kecil, `npm run lint` + tes terkait sebelum push. Bidikan sebelum/sesudah dengan kamera sama; bila tak beda = gagal, lapor jujur.

## 1. Inventaris isi sekre (dicek 2026-11-30)

Ruang utama 6×6×4 m (`ROOM`), selasar luar, ruang belakang (Ruang Kedua, Ruang Ketiga, WC). Sumber data: `src/interiors/sekre/data.js`; pembangun: `src/interiors/sekre/furniture.js` + `perabot/*.js`.

**Legenda status:** GLB-Blender = sudah ada model dari skrip Blender · HQ = ada versi Tinggi (`public/models/sekre-hq`, CC0 Poly Haven + skrip) · PROSEDURAL = kotak/silinder di JS (`perabot/*.js`), paling mentah.

| ID | Barang | Jumlah | Status sekarang | Prioritas naik kelas |
|---|---|---|---|---|
| S01 | Papan struktur kabinet | 1 | kanvas/teks | rendah (isi, bukan model) |
| S02 | Papan proker | 1 | kanvas | rendah |
| S03 | Whiteboard | 1 | PROSEDURAL + kanvas | **sedang** (bingkai alumunium, tray spidol, noda hapusan) |
| S04–S05 | Kalender dinding, jadwal piket | 2 | kanvas | rendah |
| S06 | Piagam berbingkai | 4 | PROSEDURAL | sedang (bingkai kayu berprofil, kaca) |
| S07 | Piala | 3 | GLB-Blender (`s07-piala`) | sedang (variasi bentuk 3 piala, logam bertekstur) |
| S08 | Bendera meja (organisasi/UNRI/merah-putih) | 3 | PROSEDURAL | sedang (tiang+dudukan, kain melengkung) |
| S09 | Lemari arsip besi + 12 map ordner (S10) | 1 | HQ + prosedural | **tinggi** (benda paling menonjol di dinding belakang) |
| S11 | Kardus properti | 3 | HQ | rendah |
| S12 | Spanduk tergulung | 2 | PROSEDURAL | sedang |
| S13 | Dispenser galon | 1 | GLB + HQ | rendah (sudah ada) |
| S14 | Kipas berdiri | 1 | GLB + HQ | rendah (sudah ada) |
| S15 | Printer tua | 1 | GLB-Blender | sedang (tray kertas, panel tombol) |
| S16 | Meja lipat panjang hitam | 1 | HQ | rendah |
| S17 | Laptop (2) | 2 | GLB + HQ | rendah |
| S18 | Gelas kopi/plastik | 3 | PROSEDURAL | sedang (bentuk gelas, uap?) |
| S19 | Gitar akustik | 1 | GLB-Blender | **tinggi** (benda khas sekre; lubang suara, leher, senar) |
| S20 | Tas ransel | 3 | GLB-Blender | sedang (jahitan, resleting, variasi) |
| S21 | Sepatu/sandal berpasang | 4 | PROSEDURAL | **tinggi** (kecil tapi dekat kamera di pintu) |
| S22 | Karpet ambal marun | 1 | tekstur kanvas | **tinggi** (permukaan terluas; umbai/pinggiran, tebal) |
| S23 | Bantal duduk/tikar | 3 | PROSEDURAL | sedang |
| S24 | Lampu TL plafon | 4 | PROSEDURAL | sedang (rumah TL berkap, sambungan) |
| S25, S27 | Stopkontak sambungan, saklar | 2 | PROSEDURAL | rendah |
| S26 | Poster acara | 4 | kanvas | rendah |
| S28 | Stiker | 3 | kanvas | rendah |
| S29 | Jendela nako + tirai krem | 2 | PROSEDURAL (`jendela.js`, `perlengkapanErc.js`) | **tinggi** (sumber sinar sore; bilah kaca nako, teralis) |
| S30 | Pintu ganda biru | 2 daun | PROSEDURAL (`pintu.js`) | **tinggi** (pandangan pertama saat masuk) |
| – | Kursi lipat, kursi tamu ukir (2), permadani motif, jas hujan, rak siku hitam, meja detail (buku/mug/tanaman), kertas, toolbox | ±10 | HQ + prosedural | sedang |
| – | Sofa + proyektor | 1 | PROSEDURAL (`sofaProyektor.js`) | **tinggi** (sofa besar di kiri, kain/bantalan) |
| – | Perlengkapan khas ERC: ventilasi kotak, AC split, boks plastik, bola futsal | banyak | PROSEDURAL (`perlengkapanErc.js`) | sedang (AC split, bola futsal) |
| – | Ruang belakang: dinding pemisah, 2 pintu dalam, WC | 3 ruang | PROSEDURAL (`ruangBelakang.js`) | sedang |
| – | Fasad + selasar (lantai, atap, teralis, deret pintu seberang) | – | kanvas + PROSEDURAL (`room.js`) | sedang |
| – | NPC (17 profil, Mixamo) + gitar/gelas/spidol genggam | 3–6 hadir | Mixamo | di luar kartu ini |

12 benda interaktif (`INTERAKSI`) tetap: jangan ubah id, posisi, atau radius; model baru harus tetap muat di `dim` katalog (`ASET[..].dim`) dan di kotak tabrakan `SOLIDS`.

## 2. Jalur A — agen Blender (bentuk, upaya besar)

Tujuan: barang-barang tampak "dibuat tangan", bukan kotak. Masuk akal untuk kamera orang pertama 1,55 m dan jarak dekat 0,5–3 m.

**Cara kerja:** skrip Python di `assets-src/blender/unri/` (pola `sekre_assets.py` / `sekre_hq.py`; helper `box/cyl/torus/sphere/solidify`, ekspor lewat `assets-src/blender/export_glb.py`). Satuan meter, origin tengah alas, **depan = +Y Blender (= −Z three.js)**. Pertahankan nama material yang dipakai runtime (`unri:kipas-kepala`, `unri:kipas-baling`, `unri:layar-emisif`). Boleh pakai Blender MCP (`execute_blender_code` + `look`) untuk melihat hasil. Tanpa `generate_3d`. Keluaran GLB ke `public/models/sekre-hq/` (Tinggi) atau `public/models/unri/` (semua preset), lalu daftarkan di `data.js` (`HQ_ASET` / `GLB_ASET`); barang prosedural yang digantikan disembunyikan lewat kunci yang sudah ada di `furniture.js`.

**Teknik yang wajib dipakai (inilah "upaya besar"):**
- Bevel pada semua tepi keras (lebar 1–3 mm skala nyata) — pemantul tepi adalah pembeda terbesar "kotak" vs "benda".
- Detail sekunder: sekrup, engsel, jahitan, handle, label, retakan cat, noda pakai (vertex color atau tekstur kecil 256–512 px).
- Material PBR nyata: roughness bervariasi, logam vs cat vs plastik vs kain jelas beda; tekstur bake AO ke vertex color/peta bila perlu.
- Anggaran: model kecil ≤ 1.500 segitiga, perabot besar ≤ 6.000, tekstur ≤ 512 px (total GPU ≤ 70 MB, draw call region ≤ 250). Pakai instancing untuk barang berulang (sepatu, piala, bantal, map).
- Variasi: 3 piala bentuk berbeda; 4 pasang alas kaki berbeda jenis; 12 map ordner tidak seragam.

**Urutan kerja (satu kartu = satu commit, bidik sebelum/sesudah tiap kartu):**
1. **Pintu ganda biru + jendela nako + teralis** (S30, S29) — pandangan pertama saat masuk. Daun berbingkai panel, engsel, gagang, kaca nako berbilah, teralis besi bermotif.
2. **Sofa + proyektor** (`sofaProyektor.js`) — bantalan, sandaran, jahitan, kaki; proyektor gantung.
3. **Lemari arsip besi + map ordner** (S09/S10) — laci, gagang, kunci, kaca rak bertekstur; map ordner bervariasi.
4. **Karpet ambal marun** (S22) + permadani motif + bantal tikar (S23) — ketebalan, pinggiran berumbai, motif bake.
5. **Gitar akustik** (S19) — badan melengkung, lubang suara, jembatan, 6 senar, kepala + tuner.
6. **Whiteboard + piagam berbingkai + bendera meja** (S03, S06, S08).
7. **Alas kaki, gelas, ransel, spanduk, piala** (S21, S18, S20, S12, S07) — kecil tapi sering dekat kamera.
8. **AC split, bola futsal, kipas dinding, lampu TL berkap, stopkontak/saklar** (S24, S25, S27 + `perlengkapanErc`).
9. **Ruang belakang + WC + fasad/selasar** — kusen, ubin, kloset, bak air, kran; langkah terakhir.

**Selesai bila:** tiap kartu punya bidikan sebelum/sesudah yang terlihat beda; lint + tes `tests/interiorSekre.test.js` lulus; tidak ada benda keluar dari `dim`/tabrakan; draw call interior naik ≤ 15 total; `.blend` + `.py` di-commit.

## 3. Jalur B — agen shader (tampilan, enak dipandang)

Tujuan: sekre tampak hangat, hidup, dan konsisten dengan target seni "low poly jenuh, bayangan tegas" (memori `perangkat-rtx-3050-rujukan-seni`) **tanpa** menambah beban lewat anggaran RTX 3050. Fokus: material, cahaya, dan pasca-proses khusus interior. Titik masuk: `src/interiors/sekre/lighting.js`, `room.js` (material plester/keramik/plafon), `furniture.js` (material perabot), `src/core/postprocessing/` (grading, outline, AO, efek layar), `src/engine/styleState.js`.

**Peringatan:** aturan lama di `lighting.js` — jumlah lampu & `castShadow` **tetap** sepanjang hidup interior (tanpa kompilasi ulang shader), dan jangan sampai lampu `castShadow` tanpa peta bayangan (akar putih pudar, memori `akar-render-putih-shadow-map-null`). Cek konsol GL setelah tiap perubahan.

**Daftar kerja (urut dampak):**
1. **Grading khusus interior** — preset terpisah dari luar ruangan: highlight hangat (lampu TL putih-kuning, sinar sore oranye), bayangan sejuk-biru; kontras sedikit naik; vinyet halus. Pakai `gradingShader.js` yang ada (parameter per-interior lewat uniform), bukan pass baru.
2. **AO interior** — kontak gelap di sudut dinding/lantai, bawah meja/sofa/lemari (SSAO/GTAO murah atau AO ter-bake ke vertex color/lightmap sederhana untuk ruang statis). Ini kemungkinan perbaikan paling terlihat.
3. **Material dinding/lantai/plafon** — plester dengan noda lembap & bekas tangan di sekitar saklar, ubin keramik dengan pantulan kabur (roughness bervariasi, `envMapIntensity` sudah ada), plafon bernoda; semua lewat peta roughness/normal kecil atau `onBeforeCompile` ringan (tanpa tekstur baru yang menambah > 8 MB GPU).
4. **Cahaya volumetrik murah** — berkas sinar sore lewat jendela/pintu (kerucut tambah-blend bergradasi, bergaris bilah tirai) menyempurnakan `SOROT_SORE` + debu melayang (`MOTES`) yang sudah ada; berkedip halus saat TL starter. **[Prisma digantikan ray-marching, item 12]**
5. **Bloom/glow** — layar laptop, tabung TL, LED ungu, dan pintu terang ke selasar (`bloomIntensity` sudah ada di grading) tanpa mengaburkan teks papan.
6. **Outline lembut** (`OutlinePass.js`) untuk benda interaktif saat disorot (ganti penanda sekarang bila ada) + sedikit toon-step pada bayangan perabot agar selaras gaya kota.
7. **Kain & logam** — shader kain sederhana (fresnel/sheen palsu) untuk sofa, karpet, tirai; spekular logam pada lemari/kipas/pintu besi; kaca nako dengan pantulan env + bilah.
8. **Perbaikan malam/siang** — transisi TL otomatis 17:30, warna cahaya langit per jam, hujan meredupkan; pastikan tidak ada lompatan eksposur saat masuk/keluar (`setExposure` di App).
9. **Ukur** — jalankan `tools/shots/*` (port dev 5173, `--wait 9000` untuk malam) pada 3 sudut tetap (masuk, ke arah sofa, ke arah lemari) × siang/sore/malam; bandingkan FPS sebelum/sesudah di RTX 3050 (target ≥ 60, tak lebih dari −10%).

10. **Pantulan** (2026-12-13, mengikuti rujukan "water and wet tile reflections → real-time planar reflections") — `pantulan.js`: keramik krem + semen selasar basah (hujan) memantul lewat cermin datar (satu render scene tambahan, target HalfFloat setengah resolusi, dipicu `scene.onBeforeRender`; bahan lantai ditambal `onBeforeCompile`: `radiance` env PBR diganti isi pantulan, BRDF three yang menimbang fresnel/roughness; nat ubin kusam memutus pantulan). `probeRuang.js`: CubeCamera 128² di tengah ruang, ditangkap ulang hanya bila jam/TL/hujan berubah, dipakai kaca nako/lemari, logam, cat besi sebagai env (env scene tetap). Aktif di Sedang/Tinggi (`graphics.efekInterior`); Rendah tak berubah. Biaya terukur RTX 3050 laptop 1280×720: +0,4–0,6 ms/frame (+8–10%), +50–130 draw call (render pantulan). Penguat artistik `PANTULAN.gain` = 3,5 (fisik murni = 1 nyaris tak terlihat) [INFERENSI, disetel dari bidikan `renders/pantulan/`]. Ukur: `tools/shots/sekreLook.mjs` (`--hujan` + sudut `keluar` untuk selasar basah).
11. **Genangan lantai** (2026-12-13, `genangan.js`) [INFERENSI: pemanis, bukan fakta sekre]: tiga sumber air di ruang utama: bocor atap (timur-tengah, noda coklat di plafon tepat di atasnya lewat `pakaiPermukaan(…, {bocor})`), tetes AC di bawah unit split, dan jejak basah dari pintu (hanya saat hujan). Bentuk lonjong acak bertepi bergelombang, ubin jadi gelap kelabu-biru, roughness ≈ 0 (pantulan lantai tampak tajam), nat terisi air, cincin kotoran tipis di batas air, bintik sorot lampu titik diredam; riak tetesan menggeser titik pantul + cincin gelap menjalar. Radius mengikuti kebasahan ruang (`room.basah`: hujan basah cepat, kering lambat; `dasar` = fraksi radius saat kering). Aktif bersama pantulan (Sedang/Tinggi), biaya shader terukur ≈ 0 ms. Ukur: `sekreLook.mjs` sudut `genangan` + `atap`, `--hujan`, `--ulang` (bidikan kedua untuk riak). Tes data: `tests/sekreGenangan.test.js` (di dalam ruang, tidak di bawah perabot/karpet).
12. **Berkas sinar ray-marching** (2026-12-13, `core/postprocessing/BerkasSinarPass.js`, mengganti prisma item 4): pass pasca-proses sesudah AO. Tiap piksel menembak sinar di dalam kotak udara ruang (`SEKRE_BERKAS.kotak`), dipotong di permukaan (DepthTexture adegan), ≤ 28 langkah adaptif dengan jitter IGN; cahaya tersebar = E(lampu) × terlihat-oleh-lampu × fase Henyey-Greenstein (g 0,5) × kepadatan debu (noise 3D yang hanyut). "Terlihat" dibaca dari PETA BAYANGAN ASLI sorot sore dan matahari jendela (`sampler2DShadow`, cookie tirai `spot.map`): bilah nako/teralis, bayangan orang & perabot di udara sama dengan bercak di lantai, dan berkas menyusut bersama lampunya. March setengah resolusi, upsample bilateral 5×5 sadar-jarak, ditambah aditif ke readBuffer (pola OutlinePass menghindari feedback loop). Aktif hanya bila ada lampu bayangan menyala (kini sorot 15:00–17:30; matahari langsung tak pernah lolos selasar) dan `graphics.efekInterior`; di luar itu biaya nol. Biaya GPU terukur (timer query) RTX 3050 laptop ≈ 0,9 ms/frame saat aktif. `SEKRE_BERKAS.kepadatan` 1,4 adalah penguat artistik [INFERENSI] (fisik murni 0,22 nyaris tak terlihat). Ukur: `sekreLook.mjs` sudut `jendela`/`pintu`, `--js-shot` (varian parameter, `[{"n":..,"js":..}]`). Tes: `tests/berkasSinarPass.test.js`, `tests/sekreLook.test.js`.
13. **GI terbake** (2026-12-13, `giSekre.js` + `giBake.js` + `tools/bake/sekreGi.mjs`; rujukan "pre-baked multi-bounce diffuse GI"): memakai `LightProbeGridWebGL` bawaan three 0,186 (probe SH L2, dibaca otomatis semua bahan PBR lewat `USE_LIGHT_PROBES_GRID`). Kisi 7×5×7 probe di ruang utama (inset 0,35 m dari dinding). Atlas di-bake OFFLINE per kelompok cahaya — sorot sore, langit (spot jendela/pintu + warna latar), TL, LED — masing-masing sendirian pada intensitas nominal, hemisfer/env/NPC dimatikan, kubus 16² per probe, 2 putaran bounce (jadi 3 pantulan); GI linear terhadap intensitas, jadi saat main atlas dicampur di CPU dengan bobot = intensitas lampu sekarang / nominal (`lighting.giBobot`) × `GI_GAIN` per kelompok (sore 0,55, langit 0,8, TL 0,7, LED 1,2: penguat artistik [INFERENSI]; fisik murni 1 terlalu terang-krem untuk sore) lalu diunggah ke `Data3DTexture` ±2200 texel (setengah float). Data: `gi.data.js` (±94 KB, dihasilkan alat, jangan sunting tangan). Bake ulang bila denah/perabot/lampu berubah banyak: `node tools/bake/sekreGi.mjs` (±75 detik, GPU asli, Vite port 5178). Aktif di Sedang/Tinggi (`graphics.efekInterior`); Rendah: grid tak pernah dipasang (bahan tidak membaca probe). Biaya GPU terukur (timer query seluruh frame) ≈ +0,05 ms; RAM/GPU ≈ 0. Efek terlihat: plafon & sudut yang tadinya hitam/datar menerima pantulan hangat (sore/TL), dinding krem alih-alih abu dingin. Jebakan yang sudah dihindari: (a) `LightProbeGrid` tak bisa dibaca langsung (3D target) → irisan digambar ke target 2D, `setRenderTarget` WAJIB dipanggil ulang tiap irisan agar viewport GL berganti; (b) sampler bayangan butuh DepthTexture ber-compare. Tes: `tests/sekreGi.test.js` (data tak kosong, kisi di dalam ruang, campuran, pasang/lepas).

**Selesai bila:** tiga sudut × tiga waktu menunjukkan beda yang jelas; tidak ada error GL di konsol; FPS dalam target; semua efek punya saklar kualitas (Rendah memangkas AO/volumetrik/bloom) lewat `src/config/quality.js`; tes logika murni (mis. `limitSaturation`) tetap lulus.

## 3b. Jalur C — gambar AI (Nano Banana) untuk detail konten [USULAN 2026-12-13, menunggu go user]

Latar: selisih terbesar dengan gambar kolam rujukan user adalah detail konten (grunge, noda, puing, tekstur kotor), bukan teknik render: pantulan, genangan, berkas sinar, dan GI sudah ada (B10–B13). Apakah proyek rujukan memakai gambar AI **tidak bisa dipastikan dari tangkapan layar** [INFERENSI]; tabel tekniknya (GI terbake, pantulan planar, berkas ray-marching) tidak membutuhkannya, tetapi tekstur/decal kotor memang lazim dibuat dengan gambar AI atau pindaian foto.

- **Alat**: `mcp__blender__generate_image` (Nano Banana; hasil PNG ke disk). Berbayar per panggilan, jadi **tanya user dulu: go + batas jumlah gambar**. Jalankan lewat subagen per kelompok supaya gambar tidak memenuhi konteks utama; subagen hanya mengembalikan path + catatan.
- **Alur**: (1) gambar rujukan per sudut sekre (masuk, sofa, lemari, jendela, pintu, plafon) yang diikuti skrip Blender untuk mengubah bentuk (kebiasaan "ikuti gambar Flow"; shader/tekstur saja tidak cukup menurut user); (2) tekstur bisa-diulang untuk ubin lusuh, cat dinding bernoda, plafon bocor, semen selasar → dibuat mulus (sharp/PIL) lalu dipak satu atlas RGBA 1024² (R kotoran, G noda air, B aus tepi, A cat mengelupas ≈ 5,3 MB) dan disampel di `permukaan.js` (di bawah anggaran 70 MB); (3) decal noda/retak; (4) lukisan latar jendela (selasar/kampus).
- **Aturan**: tanpa teks atau nama karangan di poster/papan (nama ERC/D5 ditulis sendiri); hasil AI hanya masukan, tetap diperiksa dengan bidikan sebelum/sesudah dari kamera game; hak pakai gambar AI [INFERENSI: periksa ketentuan layanan]; bake GI diulang (`node tools/bake/sekreGi.mjs`) bila bentuk ruang berubah banyak.
- **Tahap usulan**: 1) ±6 gambar rujukan sudut; 2) ±4 tekstur bisa-diulang; 3) pasang + bidik + ukur memori tekstur.

## 4. Koordinasi dua agen

- Jalur A menyentuh: `assets-src/blender/unri/*`, `public/models/*`, `data.js` (`HQ_ASET`/`GLB_ASET`), `perabot/*.js`.
- Jalur B menyentuh: `lighting.js`, `room.js`, `src/core/postprocessing/*`, `config/quality.js`, material di `furniture.js`.
- Titik temu: nama material GLB (Jalur B menyetel parameter material lewat nama, jadi Jalur A **tidak boleh** mengganti nama material yang sudah ada tanpa mencatatnya di `BACA-SAYA` kartu) dan vertex color AO (bila Jalur A mem-bake AO, Jalur B tidak menumpuk AO ruang-layar di barang itu).
- Hindari konflik: `furniture.js` hanya diedit Jalur A untuk daftar barang dan Jalur B untuk material; commit kecil, `git pull --ff-only` sebelum tiap commit.

## 5. BACA-SAYA Jalur A (status 2026-11-30)

**Selesai A1–A9** (commit `feat(sekre): … (R29 A1)` … `(R29 A9)`), semua preset. Skrip: `assets-src/blender/unri/sekre_r29.py`
(`build()` = semua, `build('stem', png=True)` = satu + pratinjau Workbench). GLB di `public/models/unri/`, `.blend` di sebelah skrip.

- **Cara pasang:** `BLENDER_ASET` di `data.js` (`kunci`, `glb`, `items`, opsional `tint`) → `perabot/blenderAset.js` memuat lalu
  **menggabung per kelas material** (1 draw call per kelas untuk seluruh R29). `kunci` = kunci `proc()` di `furniture.js`, tanda
  `userData.r29` di `boards.js` (bingkai whiteboard/piagam), atau id `GLB_ASET` (S07/S20: GLB lama tidak dimuat). `?sekrelama` di URL
  = perabot lama (bidikan A/B pada pohon kerja yang sama).
- **Material (titik temu Jalur B):** kelas `r29:cat`, `r29:cat-kilap`, `r29:logam`, `r29:krom`, `r29:karet` memakai material GLB;
  `r29:kain`→`m.kain`, `r29:kulit`→`m.kulit`, `r29:kayu`→`m.kayuHalus`, `r29:plastik`→`m.plastik`, `r29:besi`→`m.catBesi`,
  `r29:kaca`→`m.glass`, `r29:tl`→`m.tl` (`KELAS_BAHAN`). Menyetel bahan sekre itu otomatis ikut ke model R29.
- **Ganti nama material (dicatat):** GLB `s19-gitar-akustik` (path sama, ikut ke tangan NPC): `unri:gitar-kayu/leher/hitam` +
  `unri:senar` → `r29:cat-kilap/kayu/plastik/logam`. GLB lama S07/S20 (`unri:emas`, `unri:alas-kayu`, `unri:marmer`,
  `unri:tas-kain`, `unri:tas-aksen`) tidak dimuat lagi kecuali `?sekrelama`. Nama runtime `unri:kipas-*` dan `unri:layar-emisif` tidak disentuh.
- **AO sudah dipanggang** ke warna verteks semua model R29 (sinar BVH + bidang lantai/dinding): AO layar tidak wajib di barang ini.
- **Ukur (Rendah, pose sama, `?sekrelama` vs baru):** pose ruang penuh 79 → 69 draw call (kontainer S07/S20 hilang), dekat 1 barang
  +3…+6; segitiga ruang penuh ±48 rb → ±106 rb (gabungan R29 tidak ter-cull). Bidikan: `renders/r29a/<langkah>/{lama,baru}-*.jpg`.
- **Perbaikan data ikut langkah:** armatur S24 kini di titik lampu `TL_POS` (dulu lewat `kx`: lampu ruang belakang tergeser ke
  dinding x −3); bola futsal dipindah ke depan sofa (dulu `kx(−1,7)` = di dalam sofa, tak terlihat); matras = puzzle busa alfabet
  sesuai foto (bukan ambal marun).
- **Belum:** fasad/selasar (ada di `room.js`, wilayah Jalur B); kipas dinding (tidak ada di foto/data); S01/S02 bingkai papan,
  S11 kardus, S15 printer, meja/robot/kursi ruang belakang masih prosedural/lama.
