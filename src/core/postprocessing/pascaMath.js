/** Logika murni pasca-proses realistis (dites). */

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Intensitas hujan 0..1 → kekuatan pantulan basah 0..1; di bawah ambang = 0 (pass dilewati). */
export function kebasahan(rain, penuh) {
  if (!(rain > 0.01)) return 0;
  return smooth(0.01, penuh, rain);
}

/**
 * Bobot berkas matahari 0..1: matahari di depan kamera, dekat layar, di atas ufuk, siang, tidak hujan.
 * @param {{depan:number, x:number, y:number, tinggi:number, hour:number, rain:number}} s
 *   depan = kosinus sudut arah pandang ↔ matahari; x,y = posisi layar (0..1); tinggi = komponen y arah matahari.
 */
export function bobotSinar({ depan, x, y, tinggi, hour, rain }) {
  if (!(depan > 0.2) || hour < 5.8 || hour > 18.6) return 0;
  const luar = Math.max(0, -x, x - 1, -y, y - 1);
  const rendah = 1 - 0.7 * smooth(0.35, 0.85, tinggi); // siang terik: berkas tipis
  return smooth(0.2, 0.6, depan) * (1 - smooth(0.1, 0.55, luar)) * smooth(-0.02, 0.1, tinggi) * rendah * (1 - clamp01(rain * 2));
}
