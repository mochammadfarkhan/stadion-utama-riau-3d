/**
 * Tujuan perjalanan cepat tambahan: gedung kampus UNRI (nama dari districts/unri buildings.json; titik = 14 m di
 * depan muka gedung), jalan besar kota (nama dari data tile OSM; titik di tepi kiri jalan), dan landmark kota
 * (city/landmarks.js). Landmark yang petak peta detailnya belum ada dikelompokkan terpisah.
 */
import { LANDMARKS } from '../city/landmarks.js';
import { TILE_SIZE } from '../geo/tiles.js';

export const GROUP_KAMPUS = 'Stadion & Kampus UNRI';
export const GROUP_JALAN = 'Jalan Kota';
export const GROUP_LANDMARK = 'Landmark Pusat Kota';
export const GROUP_LUAR = 'Landmark (jalan di sekitarnya belum ada)';

/** [id, label, [x, z] titik muncul, [x, z] pusat gedung yang dihadapi]. */
const CAMPUS = Object.freeze([
  ['gerbang-sm-amin', 'Gerbang SM Amin', [382, 697], [382, 681]],
  ['auditorium', 'Auditorium Grand Gasing', [78, 408], [133, 407]],
  ['hukum', 'Fakultas Hukum', [-18, 597], [-67, 597]],
  ['tribun', 'Tribun Stadion Mini', [-336, 957], [-306, 953]],
  ['fkip', 'Dekanat FKIP', [-971, 1003], [-971, 1045]],
  ['perpustakaan', 'Perpustakaan UNRI', [-1141, 739], [-1099, 738]],
  ['masjid-arfaunas', 'Masjid Ar-Faunas', [-1044, 1370], [-1010, 1370]],
  ['faperika', 'Dekanat FAPERIKA', [-955, 568], [-957, 532]],
  ['faperta', 'Dekanat Fakultas Pertanian', [-1216, 564], [-1219, 534]],
  ['fisip', 'Dekanat FISIP', [-1209, 1099], [-1207, 1125]],
  ['fmipa', 'Dekanat Fakultas MIPA', [-1407, 659], [-1384, 659]],
  ['ft', 'Fakultas Teknik (Gedung C)', [-1426, 427], [-1424, 389]],
  ['fe', 'Fakultas Ekonomi (Biro & Dekanat)', [-1412, 985], [-1437, 986]],
]);

/** [nama jalan (OSM), x, z, yaw searah jalan] — titik di ruas yang ramai bangunan. */
const STREETS = Object.freeze([
  ['Jalan Jenderal Sudirman', 6454, -4549, 3.13],
  ['Jalan Sisingamangaraja', 6474, -4946, 1.56],
  ['Jalan Diponegoro', 7013, -4224, 3.11],
  ['Jalan Hang Tuah', 7629, -4592, -1.62],
  ['Jalan Dokter Sutomo', 7446, -4252, 3.1],
  ['Jalan Sultan Syarif Qasim', 7148, -5835, 0],
  ['Jalan Tuanku Tambusai', 1438, -1639, -1.44],
  ['Jalan Srikandi', 1830, -415, 0.18],
  ['Jalan HR. Soebrantas', -1642, 2130, 1.57],
  ['Jalan SM Amin', 499, 1945, 3.09],
  ['Jalan Naga Sakti', -1707, -588, 1.27],
  ['Jalan Garuda Sakti', -2413, 1974, -2.81],
  ['Jalan Melati', -2188, -470, -0.79],
  ['Jalan Rajawali Sakti', 750, 1666, -0.11],
]);

const LANDMARK_IDS = Object.freeze([
  'mall-pekanbaru', 'plaza-suka-ramai', 'hotel-furaya', 'tugu-bambu-runcing', 'kantor-gubernur-riau', 'perpustakaan-soeman-hs',
  'balai-adat-melayu-riau', 'anjung-seni-idrus-tintin', 'museum-sang-nila-utama', 'masjid-raya-senapelan', 'mal-ska', 'living-world',
  'swiss-belinn-ska', 'ciputra-seraya-mall', 'plaza-citra', 'pasar-bawah', 'tugu-zapin', 'tugu-keris', 'tugu-selais', 'tugu-perjuangan',
  'monumen-skyhawk', 'jembatan-siak-1', 'jembatan-siak-3', 'jembatan-siak-4', 'flyover-ska', 'bandara-terminal', 'bandara-landasan',
]);

export const campusPlaces = () => CAMPUS.map(([id, label, [x, z], [tx, tz]]) => ({
  id: `unri-${id}`, label: `Kampus UNRI — ${label}`, x, z, yaw: Math.atan2(tx - x, tz - z), group: GROUP_KAMPUS,
}));

export const streetPlaces = () => STREETS.map(([label, x, z, yaw], i) => ({ id: `jalan-${i}`, label, x, z, yaw, group: GROUP_JALAN }));

/**
 * Landmark kota; `jauh` = titik muncul diambil di luar jejak bangunannya (lihat fastTravel.js).
 * @param {{tiles?: Array<{ix:number, iz:number}>}|null} manifest petak peta detail yang tersedia
 */
export function cityPlaces(manifest, landmarks = LANDMARKS) {
  const covered = new Set((manifest?.tiles ?? []).map((t) => `${t.ix},${t.iz}`));
  const places = LANDMARK_IDS.flatMap((id) => {
    const def = landmarks.find((l) => l.id === id);
    if (!def) return [];
    const inside = covered.has(`${Math.floor(def.x / TILE_SIZE)},${Math.floor(def.z / TILE_SIZE)}`);
    return [{ id: def.id, label: def.name, x: def.x, z: def.z, yaw: 0, group: inside ? GROUP_LANDMARK : GROUP_LUAR, jauh: true }];
  });
  return places.sort((a, b) => Number(a.group === GROUP_LUAR) - Number(b.group === GROUP_LUAR));
}
