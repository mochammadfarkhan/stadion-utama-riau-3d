/**
 * Tabrakan kendaraan panjang (murni): tubuh diwakili titik-titik di hidung, sisi, dan buntut; collider dunia tetap
 * collider titik ({isWalkable, penetration}). Pose {x, z, yaw}, maju = (sin yaw, cos yaw).
 */
const SPACING = 2.5;   // m: jarak maksimum antar titik sisi (sudut gedung tidak lolos di sela-selanya)
const EPS = 1e-6;
const NUDGE = Object.freeze([0, 0.1, 0.2]); // m: geser ke samping minimal saat sisi menyerempet

/**
 * Titik uji relatif pusat: [maju, samping(+ = kiri)].
 * @param {number} length panjang kendaraan (m) @param {number} width lebar badan (m)
 */
export function footprintProbes(length, width) {
  const half = Math.max(0, length / 2 - 0.1);
  const side = Math.max(0, width / 2 - 0.1);
  const n = Math.max(2, Math.ceil((half * 2) / SPACING));
  const out = [[0, 0], [half, 0], [-half, 0]];
  for (let i = 0; i <= n; i += 1) {
    const f = -half + (i * half * 2) / n;
    out.push([f, side], [f, -side]);
  }
  return Object.freeze(out.map((p) => Object.freeze(p)));
}

/** Titik uji ke-i pada pose → dunia. */
function at(pose, probe) {
  const s = Math.sin(pose.yaw);
  const c = Math.cos(pose.yaw);
  const [f, l] = probe;
  return { x: pose.x + s * f + c * l, z: pose.z + c * f - s * l };
}

/** Semua titik bebas pada pose. */
export function fits(pose, probes, world) {
  return probes.every((p) => {
    const w = at(pose, p);
    return world.isWalkable(w.x, w.z);
  });
}

/**
 * Gerak `prev` → `next` sejauh yang diizinkan: penuh, tanpa berbelok, menepi (sisi serempet tiang: geser menjauh),
 * atau menyusur sumbu X / Z. Titik yang SUDAH
 * terhalang di `prev` (mis. tile baru dimuat) hanya boleh bergerak bila tidak makin dalam, jadi kendaraan tidak terkunci.
 * @returns {{x:number, z:number, yaw:number, hit:boolean}} hit: gerak dipotong (hit dan posisi = prev → mentok)
 */
export function resolveFootprint(prev, next, probes, world) {
  const depth = (p) => world.penetration?.(p.x, p.z) ?? 0;
  const before = probes.map((probe) => {
    const p = at(prev, probe);
    return world.isWalkable(p.x, p.z) ? null : depth(p);
  });
  const free = (pose, i) => {
    const p = at(pose, probes[i]);
    return world.isWalkable(p.x, p.z) || (before[i] !== null && depth(p) <= before[i] + EPS);
  };
  const ok = (pose) => probes.every((_, i) => free(pose, i));
  if (ok(next)) return { x: next.x, z: next.z, yaw: next.yaw, hit: false };
  // sisi mana yang kena (+ kiri, − kanan); seimbang (tabrak depan) → tidak menepi
  const side = probes.reduce((sum, probe, i) => (free(next, i) ? sum : sum + probe[1]), 0);
  const moved = Math.hypot(next.x - prev.x, next.z - prev.z);
  const aside = Math.abs(side) > EPS ? NUDGE.map((min) => {
    const k = -Math.sign(side) * Math.max(moved, min);
    return { x: next.x + Math.cos(prev.yaw) * k, z: next.z - Math.sin(prev.yaw) * k, yaw: prev.yaw };
  }) : [];
  const tries = [
    { x: next.x, z: next.z, yaw: prev.yaw },
    ...aside,
    { x: next.x, z: prev.z, yaw: prev.yaw },
    { x: prev.x, z: next.z, yaw: prev.yaw },
  ];
  for (const t of tries) if (ok(t)) return { ...t, hit: true };
  return { x: prev.x, z: prev.z, yaw: prev.yaw, hit: true };
}

const TURNS = Object.freeze([0, Math.PI, Math.PI / 2, -Math.PI / 2]);
const DIRS = 8;

/**
 * Tempat terdekat yang muat: posisi sekarang dulu, lalu cincin makin jauh; arah hadap lain baru dicoba bila perlu.
 * @returns {{x:number, z:number, yaw:number}|null}
 */
export function findFit(pose, probes, world, { step = 1, maxRadius = 10 } = {}) {
  for (const turn of TURNS) { // arah hadap dipertahankan selama masih ada tempat
    for (let r = 0; r <= maxRadius; r += step) {
      for (let i = 0; i < (r === 0 ? 1 : DIRS); i += 1) {
        const a = pose.yaw + Math.PI + (i / DIRS) * Math.PI * 2; // mulai dari belakang (mundur paling wajar)
        const t = { x: pose.x + Math.sin(a) * r, z: pose.z + Math.cos(a) * r, yaw: pose.yaw + turn };
        if (fits(t, probes, world)) return t;
      }
    }
  }
  return null;
}
