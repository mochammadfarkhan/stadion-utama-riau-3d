# Model kendaraan 3D (`armada.glb`)

`armada.glb` = salinan `kendaraan.glb` dari game GasPol Bareng (hanya ganti nama). Berkas lain di folder ini
(`angkot.glb`, `bus-kota.glb`) buatan proyek ini dan bukan bagian dari daftar di bawah.

Semua berlisensi **Creative Commons Attribution 4.0 (CC BY 4.0)**: https://creativecommons.org/licenses/by/4.0/

Halaman Sketchfab tidak bisa dibuka dari lingkungan pembuatan. Nama, penulis, dan lisensi di bawah dibaca dari
berkas kredit repositori GitHub tempat tiap model diambil (tautan di kolom terakhir), bukan dari Sketchfab langsung.

| Di game | Karya asli | Penulis | Sumber asli | Diambil dari |
|---|---|---|---|---|
| mobil: hatchback, sedan, MPV/van, SUV | "Generic passenger car pack" | comrade1280 | https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5 | https://github.com/LarryPundiramen1/backseat-assets (`CREDITS.md`) |
| truk boks 1 | "LCT 3000 '95" | Daniel Zhabotinsky | https://sketchfab.com/3d-models/663a0953c038434a918cb85725c88ffa | sama (`v2/`) |
| truk boks 2 | "LCT 3000 '07 - Low poly model" | Daniel Zhabotinsky | https://sketchfab.com/3d-models/3be03b6a43aa41898c9ca806b8787052 | sama (`v2/`) |
| angkot | "Chevrolet Damas" | own.guest | https://sketchfab.com/3d-models/chevrolet-damas-70f8556e4b3840e7b975f0e000b54757 | https://github.com/malgcheong/racing-seoul (`NOTICE`) |
| bus | "1998 Hyundai Aero Space Coach Bus" | ImperialBlue3D | https://sketchfab.com/3d-models/1998-hyundai-aero-space-coach-bus-b51273fe6c19486eb71e95bc9c5c7032 | https://github.com/malgcheong/racing-seoul (`NOTICE`) |

## Perubahan dari karya asli

- Disederhanakan menjadi tiga tingkat detail (LOD), diskalakan ke ukuran tapak di game, arah dan alas disamakan.
- Geometri dikompres meshopt tanpa filter (datanya sama persis, ukuran berkas jadi setengah).
- Tekstur dikemas ulang menjadi satu atlas WebP; cat diubah jadi abu-abu netral supaya bisa diwarnai per kendaraan.
- Interior, pelat nomor, tulisan, dan logo dihapus; kaca dibuat tidak tembus pandang; roda jauh diganti cakram.
- Angkot: arah muka segitiga diperbaiki, ditambah garis strip dan lensa lampu. Bus: ditambah tiang dan lis jendela.
- Saat dimuat di proyek ini (`src/shared/kendaraan/armada.js`): diputar menghadap +Z, dipusatkan, bahan diganti
  Lambert, dan segitiga gelap yang berimpit dengan atap angkot diturunkan 1,5 cm.

Tidak ada merek atau logo mobil asli yang ditampilkan di game. Penggunaan model tidak berarti penulisnya
mendukung game ini.

Motor dan pengendaranya bukan dari berkas ini: dibuat dari kode (`src/shared/kendaraan/motor*.js`), dipindah dari
GasPol Bareng.
