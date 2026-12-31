// Pengendara: helm full-face, jaket, lengan & sarung tangan, celana, sepatu. Pose diam / merunduk (tuck).
import { SPEC } from './motor.data.js';
import { smooth, sgnPow, mix, Q, pick, K, grid, both, catmull, loft, tube, lathe, ring, blob, skinned, limb } from './motor.bentuk.js';

// ---------------------------------------------------------------- pengendara
// helm full-face: cangkang dengan dagu & spoiler, kaca reflektif menonjol, gasket, ventilasi
export function helmet([cx, cy, cf]) {
  const R = 0.158;
  const els = pick([-0.86, -0.6, -0.2, 0.14, 0.42, 0.9, 1.5708],
    [-0.86, -0.72, -0.55, -0.36, -0.18, 0, 0.17, 0.3, 0.42, 0.58, 0.8, 1.08, 1.36, 1.5708],
    [-0.86, -0.77, -0.66, -0.55, -0.42, -0.3, -0.18, -0.06, 0.06, 0.17, 0.25, 0.33, 0.42, 0.52, 0.66, 0.82, 0.98, 1.14, 1.32, 1.5708]);
  const n = pick(10, 18, 28);
  const shape = (el, az, k) => {
    const c = Math.cos(el), s = Math.sin(el), ca = Math.cos(az), low = smooth(0, 0.75, -el);
    const chin = Math.max(0, ca) ** 2 * low, nape = Math.max(0, -ca) * low;
    let x = R * k * c * Math.sin(az) * 0.95 * (1 - 0.1 * low * Math.abs(Math.sin(az))), y = R * k * s * (s < 0 ? 1.04 : 1.0);
    let f = R * k * c * ca * (ca > 0 ? 1.1 : 1.13) * (1 - 0.14 * nape) + chin * 0.052;
    // spoiler belakang
    const back = smooth(0.45, 0.95, -ca), sp = Math.exp(-(((el - 0.22) / 0.13) ** 2)) * back;
    f -= sp * 0.015; y += sp * 0.002;
    return [cx + x, cy + y, -(cf + f)];
  };
  const az = (u) => -u * Math.PI * 2;
  const visTop = (a) => 0.43 - 0.1 * (Math.abs(a) / 1.3) ** 4, visBot = (a) => -0.17 + 0.16 * (Math.abs(a) / 1.3) ** 4;
  // garis putih di puncak helm (depan sampai belakang)
  const stripe = (i, j) => (els[j] > -0.3 && Math.abs(Math.sin(az((i + 0.5) / n))) < 0.2 ? K.white : null);
  const out = [skinned(n, els.length, (i, j) => shape(els[j], az(i / n), 1), K.helm, stripe)];
  // kaca (visor): permukaan sendiri, tepinya membulat
  const nv = pick(5, 11, 17), mv = pick(3, 5, 7);
  out.push(grid(nv, mv, (i, j) => {
    const a = 1.3 - (i / (nv - 1)) * 2.6, v = j / (mv - 1);
    return shape(visBot(a) + (visTop(a) - visBot(a)) * v, a, 1.035 + 0.012 * Math.sin(v * Math.PI));
  }, K.visor));
  const rim = (fn) => [...Array(13)].map((_, i) => { const a = -1.3 + (i / 12) * 2.6, p = shape(fn(a), a, 1.035); return [p[0], p[1], -p[2]]; });
  if (Q) out.push(tube([...rim(visTop), ...rim(visBot).reverse(), rim(visTop)[0]], 0.006, K.rubber, { n: pick(3, 4, 5), steps: pick(12, 32, 60), caps: false }));
  // bantalan leher di bawah
  const neck = [...Array(13)].map((_, i) => { const p = shape(-0.84, (i / 12) * Math.PI * 2, 0.99); return [p[0], p[1], -p[2]]; });
  out.push(tube(neck, 0.014, K.rubber, { n: pick(3, 5, 7), steps: pick(12, 24, 36), caps: false }));
  if (Q) out.push(...[-1, 1].map((s) => lathe([cx + s * R * 0.9, cy - 0.002, cf + R * 0.36], [s, 0, 0.2], [[0.027, -0.006], [0.025, 0.012], [0.016, 0.016], [0, 0.017]], K.gun, { n: pick(6, 10, 14) })));
  if (Q === 2) {
    out.push(blob([cx, cy + R * 0.28, cf - R * 1.3], [0.052, 0.007, 0.02], K.black, { e: 3, rx: 0.2 }));
    for (const s of [-1, 1]) out.push(blob([cx + s * 0.036, cy - R * 0.56, cf + R * 1.14 + 0.02], [0.022, 0.008, 0.01], K.groove, { e: 3, ry: -s * 0.3 }),
      blob([cx + s * 0.05, cy + R * 0.86, cf + R * 0.45], [0.016, 0.006, 0.028], K.black, { e: 3, rx: -0.45 }));
  }
  return out;
}

// pose: diam, atau merunduk (ngebut). Tangan & pinggul tetap, bahu dan kepala turun-maju.
// sudut condong tambahan saat ngebut [badan, leher] (radian); sport sudah condong dari sananya
const TUCK = { bebek: [0.48, 0.28], matik: [0.48, 0.28], sport: [0.31, 0.02], trail: [0.44, 0.26] };
const lean = (from, to, a) => { // putar titik [x, y, f] ke depan terhadap from (bidang y-f)
  const y = to[1] - from[1], f = to[2] - from[2], c = Math.cos(a), s = Math.sin(a);
  return [to[0], from[1] + y * c - f * s, from[2] + f * c + y * s];
};
function pose(id, tuck) {
  const P = SPEC[id].rider, [body, neck] = TUCK[id];
  const sho = lean(P.hip, P.sho, body * tuck);
  const head = lean(P.sho, P.head, neck * tuck).map((v, i) => v + sho[i] - P.sho[i]);
  return { ...P, sho, head };
}
// siku untuk pose merunduk: lengan atas & bawah sepanjang pose tegak, menekuk ke luar-bawah
function elbow(A, W, E0, A0, W0) {
  const l1 = Math.hypot(...E0.map((v, i) => v - A0[i])), l2 = Math.hypot(...W0.map((v, i) => v - E0[i]));
  const d = W.map((v, i) => v - A[i]), D = Math.min(l1 + l2 - 0.002, Math.hypot(...d)), u = d.map((v) => v / Math.hypot(...d));
  const x = (l1 * l1 - l2 * l2 + D * D) / (2 * D), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const pole = [0.5, -0.82, -0.28], k = pole[0] * u[0] + pole[1] * u[1] + pole[2] * u[2];
  const n = pole.map((v, i) => v - u[i] * k), L = Math.hypot(...n);
  return A.map((v, i) => v + u[i] * x + (n[i] / L) * h);
}
export const headAt = (id, tuck) => { const h = pose(id, tuck).head; return [0, h[1] - 0.064, h[2]]; };

// kepala (helm) berdiri sendiri supaya bisa menoleh & tetap datar saat miring
export const riderHead = (id) => [helmet(headAt(id, 0))];

// badan atas: jaket, lengan, sarung tangan (ikut condong; dua pose = morph)
export function riderTop(id, tuck = 0) {
  const P = pose(id, tuck), H = P.hip, S = P.sho;
  const dy = S[1] - H[1], df = S[2] - H[2], len = Math.hypot(dy, df);
  const ny = df / len, nf = -dy / len; // arah punggung
  const rows = [[-0.06, 0.11, 0.07, 0.07], [0.02, 0.148, 0.105, 0.098], [0.10, 0.15, 0.108, 0.1], [0.22, 0.136, 0.096, 0.092], [0.34, 0.134, 0.095, 0.095], [0.48, 0.148, 0.108, 0.11], [0.63, 0.172, 0.126, 0.126],
    [0.77, 0.192, 0.134, 0.124], [0.88, 0.212, 0.124, 0.108], [0.96, 0.205, 0.11, 0.092], [1.03, 0.168, 0.093, 0.078], [1.09, 0.108, 0.07, 0.066], [1.14, 0.06, 0.052, 0.052]];
  const st = catmull(rows, pick(1, 2, 2));
  const zero = (r) => [r[0], 0.004, 0.004, 0.004];
  st.unshift(zero(st[0])); st.push(zero(st[st.length - 1]));
  const n = pick(10, 20, 24);
  const point = ([t, hw, bk, fr], a) => {
    const c = Math.cos(a), s = Math.sin(a);
    // lipatan pinggang & ketiak, alur tulang punggung, punuk balap
    const crease = 1 + 0.045 * Math.exp(-(((t - 0.22) / 0.13) ** 2)) * Math.sin(t * 75 + 2 * Math.sin(a * 3)) + 0.025 * Math.exp(-(((t - 0.72) / 0.1) ** 2)) * Math.sin(t * 60 + c * 9) * Math.abs(c);
    let o = sgnPow(s, 0.8) * (s > 0 ? bk : fr);
    if (s > 0) {
      o *= 1 - 0.09 * Math.exp(-((c / 0.16) ** 2)) * smooth(0.15, 0.4, t) * (1 - smooth(0.75, 0.95, t));
      if (id === 'sport') o += 0.052 * Math.exp(-(((t - 0.85) / 0.11) ** 2) - (c / 0.42) ** 2);
    }
    const w = hw * sgnPow(c, 0.8) * crease; o *= crease;
    return [w, H[1] + dy * t + ny * o, -(H[2] + df * t + nf * o)];
  };
  // jaket: panel samping & kuk bahu gelap, pita pantul di punggung (menggantikan tekstur asli)
  const jacketPaint = (i, j) => {
    const t = (st[j][0] + st[j + 1][0]) / 2, a = Math.PI * 1.5 - ((i + 0.5) / n) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    if (s > 0.55 && t > 0.44 && t < 0.54) return K.reflect;
    if ((Math.abs(c) > 0.9 && t < 0.75) || (s > 0 && t > 0.9) || t < 0.08) return K.jacketDk;
    return null;
  };
  const out = [skinned(n, st.length, (i, j) => point(st[j], Math.PI * 1.5 - (i / n) * Math.PI * 2), K.jacket, jacketPaint)];
  // kerah
  const neck = [0, S[1] + (dy / len) * 0.06, S[2] + (df / len) * 0.06], head = headAt(id, tuck);
  out.push(limb([neck, mix(neck, head, 0.45), mix(neck, head, 0.8)], [[0, 0.084], [0.45, 0.066], [1, 0.062]], K.jacketDk, { front: [0, 0, 1], n: pick(8, 12, 18), segs: pick(2, 4, 6) }));
  // lengan
  const [hx, hy, hf] = P.hand, sport = id === 'sport';
  const SA = [0.115, S[1] - 0.085, S[2] - 0.008], A = [0.208, S[1] - 0.072, S[2] + 0.004];
  const grip = [hx, hy + 0.018, hf - 0.03], S0 = SPEC[id].rider.sho, A0 = [0.208, S0[1] - 0.072, S0[2] + 0.004];
  const E0 = [(0.25 + hx) * (sport ? 0.6 : 0.625), (A0[1] + hy) / 2 - 0.085 + (sport ? 0.01 : 0), (A0[2] + hf) / 2 - 0.055];
  const E = tuck ? elbow(A, grip, E0, A0, grip) : E0;
  const W = mix(E, grip, 0.82);
  const arm = [limb([SA, A, mix(A, E, 0.55), E, mix(E, W, 0.5), W], [[0, 0.062], [0.14, 0.078], [0.3, 0.064], [0.55, 0.05], [0.68, 0.054], [0.9, 0.041], [1, 0.042]], K.jacket, {
    front: [0.75, -0.3, -0.55], n: pick(7, 11, 14), segs: pick(8, 22, 26),
    folds: [[0.56, 0.11, 0.0065, 95], [0.2, 0.07, 0.0042, 80], [0.87, 0.06, 0.0038, 110]], bumps: [[0.56, 0.06, 0.012]],
  })];
  // sarung tangan: manset panjang, telapak, jari, pelindung buku jari
  const Wg = mix(E, W, 0.9), palm = [hx - 0.003, hy + 0.012, hf - 0.006];
  arm.push(limb([Wg, W, palm], [[0, 0.047], [0.35, 0.046], [0.65, 0.033], [1, 0.035]], K.glove, { front: [0, 1, 0], n: pick(6, 10, 14), segs: pick(3, 7, 10) }));
  arm.push(blob([hx, hy + 0.01, hf + 0.002], [0.047, 0.035, 0.045], K.glove, { e: 2.5 }));
  if (Q) {
    arm.push(ring(mix(Wg, W, 0.6), W.map((v, i) => v - E[i]), 0.041, 0.008, K.armor));
    arm.push(tube([[hx - 0.035, hy, hf - 0.02], [hx - 0.052, hy - 0.022, hf + 0.008], [hx - 0.038, hy - 0.03, hf + 0.03]], 0.0135, K.glove, { caps: 'round' }));
    arm.push(blob([hx + 0.003, hy + 0.04, hf + 0.016], [0.042, 0.011, 0.016], K.armor, { e: 2.6 }));
  }
  if (Q === 2) for (let i = 0; i < 4; i++) {
    const x = hx - 0.033 + i * 0.022;
    arm.push(tube([[x, hy + 0.03, hf + 0.022], [x, hy + 0.012, hf + 0.047], [x, hy - 0.024, hf + 0.034]], 0.0108, K.glove, { n: 6, caps: 'round' }));
  }
  out.push(...both(...arm));
  return out;
}

// pinggul, kaki, sepatu (diam di motor)
export function riderLegs(id) {
  const P = SPEC[id].rider, H = P.hip, [kx, ky, kf] = P.knee, [fx, fy, ff] = P.foot;
  const out = [blob([0, H[1] + 0.008, H[2]], [0.152, 0.1, 0.128], K.pants, { e: 2.4 }), ring([0, H[1] + 0.072, H[2] + 0.008], [0, 1, 0.2], 0.108, 0.012, K.armor)];
  const h = [0.082, H[1] + 0.005, H[2] - 0.01], k = [kx, ky, kf], ank = [fx, fy + 0.1, ff - 0.017];
  const leg = [limb([h, mix(h, k, 0.45), mix(h, k, 0.84), k, mix(k, ank, 0.18), mix(k, ank, 0.55), ank], [[0, 0.085], [0.14, 0.098], [0.34, 0.078], [0.5, 0.063], [0.63, 0.067], [0.78, 0.056], [0.92, 0.047], [1, 0.05]], K.pants, {
    front: [0.2, 0.8, 0.55], n: pick(7, 11, 13), segs: pick(8, 22, 26),
    folds: [[0.09, 0.08, 0.0065, 95], [0.5, 0.09, 0.0058, 120], [0.91, 0.06, 0.0048, 130]], bumps: [[0.49, 0.055, 0.016]],
  })];
  if (Q && id === 'sport') leg.push(blob([kx + 0.056, ky - 0.012, kf + 0.012], [0.01, 0.046, 0.032], K.gun, { e: 3.2 }));
  leg.push(limb([[fx - 0.004, fy + 0.205, ff - 0.03], [fx, fy + 0.11, ff - 0.022], [fx, fy + 0.012, ff - 0.01]], [[0, 0.05], [0.3, 0.054], [0.68, 0.042], [1, 0.05]], K.boot, { front: [0, 0, 1], n: pick(7, 12, 18), segs: pick(3, 8, 10), bumps: [[0.35, 0.18, 0.009]] }));
  leg.push(loft([[ff - 0.085, fy - 0.004, 0.038, 0.038, 0.034, fx], [ff - 0.045, fy + 0.002, 0.054, 0.06, 0.046, fx], [ff + 0.045, fy - 0.006, 0.056, 0.042, 0.038, fx], [ff + 0.12, fy - 0.014, 0.046, 0.03, 0.03, fx], [ff + 0.155, fy - 0.018, 0.02, 0.015, 0.017, fx]], K.boot, {
    n: pick(8, 12, 16), steps: pick(1, 2, 2), e: 2.6, paint: ({ s, f }) => (s < -0.6 ? K.groove : f > ff + 0.1 && s > 0.2 ? K.armor : null),
  }));
  if (Q) for (const [y, rad] of [[0.165, 0.052], [0.085, 0.046]]) leg.push(ring([fx, fy + y, ff - 0.024], [0, 1, -0.12], rad, 0.007, K.armor));
  if (Q) leg.push(blob([fx, fy + 0.035, ff - 0.066], [0.02, 0.026, 0.012], K.armor, { e: 3 }), blob([fx, fy + 0.04, ff - 0.079], [0.006, 0.018, 0.004], K.reflect, { e: 3 })); // penguat tumit
  if (Q === 2) leg.push(blob([fx + 0.048, fy + 0.085, ff - 0.022], [0.006, 0.014, 0.018], K.alu, { e: 4 }), blob([fx + 0.03, fy - 0.02, ff + 0.1], [0.016, 0.012, 0.028], K.gun, { e: 3 }));
  out.push(...both(...leg));
  return out;
}
