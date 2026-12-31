// Bagian khas motor: sok, mesin, knalpot, rantai, roda, garpu, setang, spion, spakbor, jok, lampu.
import * as THREE from 'three';
import { BIKE_GEOM, SPEC } from './motor.data.js';
import { clamp, sgnPow, vec, mix, Q, pick, K, from, grid, both, loft, onLoft, tube, cyl, lathe, ring, blob, panel, decal } from './motor.bentuk.js';

// ---------------------------------------------------------------- potongan khas motor
export function spring(a, b, R, wire, turns, sk) {
  const va = vec(a), ax = vec(b).sub(va);
  const U = new THREE.Vector3(1, 0, 0), V = ax.clone().normalize().cross(U).normalize();
  const pts = [], n = turns * pick(4, 6, 9);
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * turns * Math.PI * 2;
    const p = va.clone().addScaledVector(ax, i / n).addScaledVector(U, Math.cos(t) * R).addScaledVector(V, Math.sin(t) * R);
    pts.push([p.x, p.y, -p.z]);
  }
  return tube(pts, wire, sk, { n: pick(3, 4, 6), steps: n });
}

export function shock(a, b, coil) {
  const mid = mix(a, b, 0.55);
  if (Q === 0) return [tube([a, b], 0.028, coil)];
  return [cyl(a, mid, 0.013, K.chrome), cyl(mid, b, 0.024, K.gun), spring(mix(a, b, 0.08), mix(a, b, 0.86), 0.028, 0.0065, 7, coil),
    ring(a, [1, 0, 0], 0.016, 0.009, K.iron), ring(b, [1, 0, 0], 0.016, 0.009, K.iron)];
}

// silinder mesin bersirip pendingin
export function finned(a, b, r, count) {
  const out = [cyl(a, b, r * 0.72, K.engine)];
  const d = mix(a, b, 1).map((v, i) => v - a[i]), L = Math.hypot(...d);
  const k = pick(3, count, count + 2);
  for (let i = 0; i < k; i++) {
    const c = mix(a, b, (i + 0.5) / k), h = d.map((v) => (v / L) * 0.0035);
    out.push(cyl(c.map((v, j) => v - h[j]), c.map((v, j) => v + h[j]), r, K.fin, r, pick(6, 12, 18)));
  }
  return out;
}

// tutup kopling: piringan cembung + baut
export function cover(c, dir, r, sk) {
  const s = Math.sign(dir);
  const out = [lathe(c, [dir, 0, 0], [[r, 0], [r, 0.012], [r, 0.012], [r * 0.82, 0.026], [r * 0.45, 0.03], [r * 0.45, 0.03], [r * 0.3, 0.038], [0, 0.04]], sk)];
  if (Q === 2) for (let i = 0; i < 6; i++) {
    const t = (i / 6) * Math.PI * 2 + 0.3, y = c[1] + Math.cos(t) * r * 0.86, f = c[2] + Math.sin(t) * r * 0.86;
    out.push(cyl([c[0] + s * 0.012, y, f], [c[0] + s * 0.028, y, f], 0.0075, K.chrome, 0.0075, 6));
  }
  return out;
}

export function muffler(a, b, r0, r1, r2, body, tip = K.chrome) {
  const d = b.map((v, i) => v - a[i]), L = Math.hypot(...d);
  r1 *= 0.8; r2 *= 0.72;
  return lathe(a, d, [[0, 0], [r0, 0], [r0, 0], [r1 * 0.96, L * 0.2], [r1, L * 0.45], [r2 * 1.02, L * 0.9], [r2 * 1.02, L * 0.9],
    [r2 * 1.1, L * 0.905], [r2 * 1.1, L * 0.95], [r2 * 0.92, L * 0.985], [r2 * 0.5, L], [r2 * 0.46, L + 0.018], [r2 * 0.36, L + 0.018], [r2 * 0.32, L - 0.02], [0, L - 0.02]],
  body, { paint: (j) => (j >= 12 ? K.groove : j >= 6 ? tip : null) });
}

// rantai: keliling dua gir [y, f, jari] di bidang x
export function chain(x, F, R) {
  const df = R[1] - F[1], dy = R[0] - F[0], d = Math.hypot(df, dy), base = Math.atan2(dy, df), g = Math.acos((F[2] - R[2]) / d);
  const pt = (C, a) => [C[0] + Math.sin(a) * C[2], C[1] + Math.cos(a) * C[2]]; // [y, f]
  const path = [pt(F, base - g)];
  for (let i = 0; i <= 8; i++) path.push(pt(R, base - g + (2 * g * i) / 8));
  for (let i = 0; i <= 6; i++) path.push(pt(F, base + g + ((2 * Math.PI - 2 * g) * i) / 6));
  if (Q === 0) return [tube(path.map(([y, f]) => [x, y, f]), 0.009, K.iron, { steps: 24, n: 3, caps: false })];
  const lens = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1]));
  const total = lens.reduce((s, v) => s + v, 0), count = Math.round(total / pick(0.05, 0.036, 0.028)), out = [];
  let seg = 0, start = 0;
  for (let k = 0; k < count; k++) {
    const s = (k / count) * total;
    while (s > start + lens[seg]) start += lens[seg++];
    const a = path[seg], b = path[seg + 1], t = (s - start) / lens[seg];
    const geo = new THREE.BoxGeometry(k % 2 ? 0.02 : 0.013, k % 2 ? 0.014 : 0.018, (total / count) * 0.82);
    geo.rotateX(Math.atan2(b[0] - a[0], b[1] - a[1]));
    geo.translate(x, a[0] + (b[0] - a[0]) * t, -(a[1] + (b[1] - a[1]) * t));
    out.push(from(geo, k % 2 ? K.iron : K.gun));
  }
  return out;
}

// gir bergigi (diputar bersama roda)
export function sprocket(x, r, teeth) {
  const shape = new THREE.Shape();
  const n = teeth * 4;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, rr = i % 4 < 2 ? r + 0.006 : r - 0.006;
    shape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * rr, Math.sin(a) * rr);
  }
  if (Q) for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2, hole = new THREE.Path();
    hole.absarc(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62, r * 0.16, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.008, bevelEnabled: false, curveSegments: 3 });
  g.translate(0, 0, -0.004); g.rotateY(Math.PI / 2); g.translate(x, 0, 0);
  return from(g, K.alu);
}

// cakram rem berlubang (ikut roda)
export function disc(x, r) {
  const circle = (path, cx, cy, rad, n, ccw = 1) => {
    for (let i = 0; i <= n; i++) {
      const a = (ccw * i * Math.PI * 2) / n;
      path[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
    }
    return path;
  };
  const shape = circle(new THREE.Shape(), 0, 0, r, pick(14, 22, 32));
  shape.holes.push(circle(new THREE.Path(), 0, 0, r * 0.62, pick(10, 16, 24), -1));
  const holes = pick(0, 7, 12);
  for (let i = 0; i < holes; i++) {
    const a = (i / holes) * Math.PI * 2, d = r * (0.81 + 0.05 * (i % 2));
    shape.holes.push(circle(new THREE.Path(), Math.cos(a) * d, Math.sin(a) * d, r * 0.055, pick(4, 4, 6), -1));
  }
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.006, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -0.003); g.rotateY(Math.PI / 2); g.translate(x, 0, 0);
  const out = [from(g, K.alu)];
  const sx = Math.sign(x);
  for (let i = 0; i < pick(0, 6, 6); i++) { // lengan pemegang cakram
    const a = (i / 6) * Math.PI * 2;
    out.push(tube([[x - sx * 0.006, Math.sin(a) * 0.035, Math.cos(a) * 0.035], [x, Math.sin(a) * r * 0.66, Math.cos(a) * r * 0.66]], 0.009, K.iron, { n: 4 }));
  }
  return out;
}

// ---------------------------------------------------------------- roda (berpusat di 0, poros = sumbu x)
export function tyre(R, hw, th, knobby) {
  const rc = R - th;
  const N = knobby ? pick(12, 16, 20) : pick(12, 18, 22);
  const per = knobby ? pick(2, 3, 4) : pick(2, 2, 3);
  const half = knobby
    ? pick([0.55, 1.35, 2.2], [0.09, 0.45, 0.85, 1.2, 1.6, 2.4], [0.08, 0.22, 0.45, 0.65, 0.9, 1.15, 1.45, 2.0, 2.6])
    : pick([0.55, 1.35, 2.2], [0.3, 0.4, 0.8, 1.15, 1.6, 2.4], [0.14, 0.3, 0.39, 0.6, 0.85, 1.15, 1.5, 2.0, 2.6]);
  const phis = [...half.map((v) => -v).reverse(), 0, ...half, Math.PI];
  const nu = N * per;
  const frac = (v) => v - Math.floor(v);
  // ban tahu: apakah titik (keliling u dalam satuan blok, sudut penampang) ada di sela blok
  const low = (u, phi) => {
    const a = Math.abs(phi);
    return knobby && Q > 0 && a <= 1.2 && !(frac(u + (a > 0.5 ? 0.5 : 0)) < 0.55);
  };
  return grid(nu, phis.length, (i, j) => {
    const th0 = (i / nu) * Math.PI * 2, phi = phis[j];
    const sx = sgnPow(Math.sin(phi), 0.88), cy = sgnPow(Math.cos(phi), 0.88);
    const rho = rc + th * cy - (low(i / per, phi) ? 0.026 : 0);
    return [hw * sx, rho * Math.cos(th0), rho * Math.sin(th0)];
  }, K.tyre, {
    wu: true, wv: true,
    paint: (i, j) => {
      const phi = j === phis.length - 1 ? Math.PI * 1.01 : (phis[j] + phis[j + 1]) / 2, a = Math.abs(phi);
      if (low(i / per, phi)) return K.groove;
      if (!knobby && Q) {
        if (a > 0.3 && a < 0.4) return K.groove;
        if (a > 0.55 && a < 1.15 && i % per === 0) return K.groove;
      }
      return a > 1.2 && a < 1.65 ? K.wall : null;
    },
  });
}

// jari-jari pelek alloy: batang pipih dari sudut a0 (hub) ke a1 (pelek)
export function spoke(r0, a0, r1, a1, w0, w1, t, sk) {
  const n = pick(4, 8, 8), steps = pick(2, 4, 6);
  return grid(n, steps + 3, (i, j) => {
    const k = clamp((j - 1) / steps, 0, 1), cap = j === 0 || j === steps + 2 ? 0 : 1;
    const r = r0 + (r1 - r0) * k, a = a0 + (a1 - a0) * k, w = (w0 + (w1 - w0) * k) * cap;
    const g = Math.PI / 4 - (i / n) * Math.PI * 2;
    const tan = sgnPow(Math.sin(g), 0.6) * w, ax = sgnPow(Math.cos(g), 0.6) * t * cap;
    return [ax, r * Math.cos(a) - tan * Math.sin(a), r * Math.sin(a) + tan * Math.cos(a)];
  }, sk, { wu: true });
}

export function wheel(id, front) {
  const S = SPEC[id], R = BIKE_GEOM[id].r;
  const [hw, th] = front ? S.tyreF : S.tyreR;
  const Rr = R - 2 * th + 0.006, w = hw * 0.78;
  const spoked = id === 'bebek' || id === 'trail';
  const rimSk = id === 'bebek' ? K.chrome : id === 'trail' ? K.black : id === 'matik' ? K.gun : K.black;
  const lip = id === 'matik' ? K.chrome : id === 'sport' ? K.paint : id === 'trail' ? K.alu : K.chrome;
  const out = [tyre(R, hw, th, S.knobby)];
  // pelek: penampang tertutup diputar mengelilingi sumbu x
  const rimShape = Q === 0 ? [[Rr - 0.026, 0], [Rr + 0.012, -w], [Rr + 0.012, w], [Rr - 0.026, 0]] : [
    [Rr - 0.028, 0], [Rr - 0.022, w * 0.75], [Rr - 0.004, w], [Rr + 0.012, w * 1.04], [Rr + 0.012, w * 1.04],
    [Rr + 0.012, w * 0.82], [Rr - 0.006, w * 0.6], [Rr - 0.01, 0], [Rr - 0.006, -w * 0.6], [Rr + 0.012, -w * 0.82],
    [Rr + 0.012, -w * 1.04], [Rr + 0.012, -w * 1.04], [Rr - 0.004, -w], [Rr - 0.022, -w * 0.75], [Rr - 0.028, 0],
  ].reverse();
  out.push(lathe([0, 0, 0], [1, 0, 0], rimShape, rimSk, { n: pick(14, 22, 34), paint: (j) => (Q && (j === 2 || j === 4 || j === 9 || j === 11) ? lip : null) }));
  const drum = !front && (id === 'bebek' || id === 'matik');
  const hr = drum ? Math.min(0.085, Rr * 0.52) : id === 'sport' ? 0.05 : 0.038;
  const hx = drum ? 0.055 : 0.06;
  out.push(lathe([0, 0, 0], [1, 0, 0], [
    [0, -hx - 0.02], [0.02, -hx - 0.02], [0.02, -hx], [hr, -hx], [hr, -hx], [hr * 0.7, -hx + 0.018], [hr * 0.7, hx - 0.018],
    [hr, hx], [hr, hx], [0.02, hx], [0.02, hx + 0.02], [0, hx + 0.02],
  ], id === 'bebek' || id === 'trail' ? K.alu : K.gun));
  if (spoked) {
    const n = pick(10, 20, 28);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, side = i % 2 ? 1 : -1;
      const off = (i % 4 < 2 ? 1 : -1) * 0.95;
      const h = hr * 0.9;
      const p0 = [side * hx * 0.85, Math.cos(a + off) * h, -Math.sin(a + off) * h];
      const p1 = [side * 0.006, Math.cos(a) * (Rr - 0.02), -Math.sin(a) * (Rr - 0.02)];
      out.push(tube([p0, p1], 0.0042, K.chrome, { n: 3, caps: false }));
      if (Q === 2) out.push(tube([mix(p0, p1, 0.86), p1], 0.008, id === 'trail' ? K.gold : K.alu, { n: 5, caps: false }));
    }
  } else if (id === 'matik') {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      out.push(spoke(hr * 0.7, a, Rr - 0.018, a + 0.3, 0.02, 0.034, 0.017, K.gun));
      if (Q) out.push(spoke(hr * 0.9, a + 0.04, Rr - 0.014, a + 0.34, 0.005, 0.009, 0.0205, K.alu));
    }
  } else {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      for (const s of [-1, 1]) out.push(spoke(hr * 0.75, a + s * 0.09, Rr - 0.016, a + s * 0.23, 0.014, 0.01, 0.017, K.black));
    }
  }
  if (front) {
    const dr = Rr * (id === 'trail' ? 0.68 : 0.8);
    out.push(...disc(S.disc, dr));
    if (id === 'sport') out.push(...disc(-S.disc, dr));
  } else {
    if (id === 'sport' || id === 'trail') out.push(...disc(S.disc, Rr * 0.6));
    if (id !== 'matik') out.push(sprocket(-0.082 - (id === 'sport' ? 0.028 : 0), SPROCKET[id].rear, pick(10, 18, 26)));
  }
  if (Q === 2) out.push(tube([[0.008, Rr - 0.02, 0.03], [0.02, Rr - 0.055, 0.04]], 0.006, K.chrome, { n: 6 })); // pentil
  return out;
}
export const SPROCKET = { bebek: { front: [0.335, -0.10, 0.036], rear: 0.082 }, sport: { front: [0.40, -0.11, 0.042], rear: 0.105 }, trail: { front: [0.50, -0.12, 0.042], rear: 0.11 } };

// ---------------------------------------------------------------- garpu, setang, lampu
export function forks(id, { x, top, usd, rl, ru, upper, lower }) {
  const g = BIKE_GEOM[id], A = [x, g.r, g.front], T = [x, top[0], top[1]];
  const out = usd
    ? [tube([mix(A, T, 0.02), mix(A, T, 0.52)], rl, lower), tube([mix(A, T, 0.44), T], ru, upper)]
    : [tube([mix(A, T, -0.02), mix(A, T, 0.46)], rl, lower), tube([mix(A, T, 0.4), T], ru, upper)];
  const seal = mix(A, T, usd ? 0.44 : 0.46), d = T.map((v, i) => v - A[i]);
  if (Q) out.push(lathe(seal, d, [[0, -0.016], [Math.max(rl, ru) * 1.14, -0.012], [Math.max(rl, ru) * 1.14, 0.012], [0, 0.016]], K.rubber));
  out.push(blob([x, g.r, g.front], [rl * 1.25, rl * 1.7, rl * 1.5], usd ? K.gun : lower, { e: 2.6 }));
  out.push(cyl([x, g.r, g.front], [x + 0.028, g.r, g.front], 0.015, K.chrome));
  if (Q) out.push(cyl(T, mix(A, T, 1.035), ru * 0.8, K.gun), ...(Q === 2 ? [cyl(mix(A, T, 1.035), mix(A, T, 1.055), ru * 0.35, K.chrome)] : []));
  const res = both(...out);
  res.push(cyl([-x, g.r, g.front], [x, g.r, g.front], 0.012, K.chrome));
  for (const k of [0.78, 0.985]) res.push(blob(mix([0, g.r, g.front], [0, top[0], top[1]], k), [x + ru * 1.25, 0.022, ru * 1.7], K.iron, { e: 3.5 }));
  return res;
}

// kaliper + selang rem depan
export function brakes(id, x, color, hoseTop) {
  const S = SPEC[id], g = BIKE_GEOM[id];
  const r = (g.r - 2 * S.tyreF[1]) * (id === 'trail' ? 0.56 : 0.66);
  const c = [x, g.r + r * 0.55, g.front - r * 0.84];
  const out = [blob(c, [0.024, 0.052, 0.03], color, { e: 3.2, rx: -0.6 })];
  if (Q === 2) for (const k of [-1, 1]) out.push(cyl([x + 0.02 * Math.sign(x), c[1] + k * 0.022, c[2] - k * 0.015], [x + 0.031 * Math.sign(x), c[1] + k * 0.022, c[2] - k * 0.015], 0.008, K.chrome));
  if (Q) out.push(tube([[x, c[1] + 0.03, c[2] - 0.015], [x * 1.45, g.r + 0.25, g.front - 0.2], [x * 1.35, hoseTop[1] - 0.2, hoseTop[2] + 0.07], hoseTop], 0.0055, K.rubber, { n: 4 }));
  return out;
}

// pipa setang, gagang karet, saklar, tuas, spion. pts: titik sisi kanan dari tengah
export function handlebar(id, pts, { mirror, mirrorSk = K.black, barSk = K.iron, pods = true }) {
  const [hx, hy, hf] = SPEC[id].rider.hand;
  const inner = hx - 0.06, outer = hx + 0.072;
  const out = [tube(pts, 0.015, barSk)];
  out.push(tube([[inner, hy, hf], [outer, hy, hf]], 0.025, K.rubber, { n: pick(5, 9, 14) }));
  if (Q) {
    for (let i = 0; i < pick(0, 4, 7); i++) out.push(ring([inner + 0.012 + i * ((outer - inner - 0.02) / pick(1, 4, 7)), hy, hf], [1, 0, 0], 0.025, 0.0035, K.rubber));
    out.push(ring([inner - 0.002, hy, hf], [1, 0, 0], 0.026, 0.008, K.armor));
    out.push(blob([outer + 0.016, hy, hf], [0.017, 0.022, 0.022], K.chrome, { e: 2.6 }));
    if (pods) out.push(blob([inner - 0.032, hy, hf], [0.027, 0.033, 0.033], K.plastic, { e: 4 }),
      blob([inner - 0.035, hy + 0.035, hf - 0.004], [0.012, 0.006, 0.012], K.amber, { e: 3 }));
    out.push(blob([inner - 0.005, hy + 0.004, hf + 0.038], [0.028, 0.018, 0.022], K.iron, { e: 3.5 }));
    out.push(tube([[inner, hy + 0.002, hf + 0.045], [hx + 0.005, hy, hf + 0.072], [outer + 0.008, hy - 0.012, hf + 0.058]], [0.009, 0.0075, 0.008], K.alu, { caps: 'round' }));
  }
  const res = both(...out);
  if (mirror) res.push(...mirrors(mirror, mirrorSk));
  return res;
}
// spion: [akar, sikut, rumah]
export function mirrors([root, elbow, head], sk) {
  const out = [tube([root, elbow, head], 0.0075, K.iron),
    blob(head, [0.064, 0.04, 0.034], sk, { e: 2.8, rz: -0.12 }),
    blob([head[0], head[1], head[2] - 0.028], [0.054, 0.032, 0.01], K.mirror, { e: 3, rz: -0.12 })];
  return both(...out);
}

export function turnLamp(c, from_, dir) {
  const out = [blob(c, [0.042, 0.026, 0.035], K.amber, { e: 2.4 })];
  if (from_) out.push(tube([from_, [c[0], c[1], c[2] - dir * 0.015]], 0.011, K.rubber));
  return both(...out);
}

// spakbor mengikuti roda: sudut 0 = depan, 90 = atas
export function fender(cf, cy, rad, a0, a1, hw, sk, paint, drop = 0.03) {
  return panel((u, v) => {
    const s = u * 2 - 1, a = ((a0 + (a1 - a0) * v) * Math.PI) / 180;
    const taper = 1 - 0.28 * (v * 2 - 1) ** 4;
    const rr = rad - s * s * drop;
    return [s * hw * taper, cy + Math.sin(a) * rr, cf + Math.cos(a) * rr];
  }, pick(5, 7, 11), pick(6, 11, 18), 0.011, sk, paint);
}

// jok: badan kulit + jahitan
export function seat(sections, stitchFrom, stitchTo) {
  const out = [loft(sections, K.leather, { e: 2.7 })];
  if (Q) for (const t of [0.93, Math.PI - 0.93]) {
    if (Q === 1) {
      const pts = [];
      for (let i = 0; i <= 8; i++) pts.push(onLoft(sections, stitchFrom + ((stitchTo - stitchFrom) * i) / 8, t, 2.7, 0.001));
      out.push(tube(pts, 0.0028, K.stitch, { n: 3, steps: 14, caps: false }));
    } else {
      for (let f = stitchFrom; f > stitchTo; f -= 0.03) out.push(tube([onLoft(sections, f, t, 2.7), onLoft(sections, f - 0.015, t, 2.7)], 0.0026, K.stitch, { n: 3, caps: false }));
    }
  }
  if (Q === 2) for (const f of [mix([stitchFrom], [stitchTo], 0.62)[0]]) { // jahitan melintang
    const pts = [];
    for (let i = 0; i <= 8; i++) pts.push(onLoft(sections, f, 0.93 + ((Math.PI - 1.86) * i) / 8, 2.7));
    out.push(tube(pts, 0.0028, K.stitch, { n: 4 }));
  }
  return out;
}

export function numberPlate(f, y) {
  return [blob([0, y, f + 0.008], [0.112, 0.062, 0.008], K.black, { e: 6 }), decal([0, y, f - 0.002], [0.1, 0, 0], [0, 0.05, 0], K.plate)];
}

// lampu belakang (mesh terpisah supaya bisa menyala saat ngerem)
export const tailLens = (c, w, h) => [
  blob(c, [w, h, 0.022], K.rem, { e: 3.2 }),
  ...(Q === 2 ? [-0.45, 0, 0.45].map((k) => tube([[-w * 0.85, c[1] + h * k, c[2] - 0.022], [w * 0.85, c[1] + h * k, c[2] - 0.022]], 0.0035, K.rem, { n: 4 })) : []),
];

// roda sangat ringan untuk lalu lintas (dilihat dari jauh, tidak berputar): ban bulat + velg pejal
export function rodaRingan(id, front) {
  const R = BIKE_GEOM[id].r, [hw, th] = front ? SPEC[id].tyreF : SPEC[id].tyreR;
  const ban = new THREE.TorusGeometry(R - th, th, 5, 12).scale(1, 1, hw / th).rotateY(Math.PI / 2);
  const velg = new THREE.CylinderGeometry(R - 1.6 * th, R - 1.6 * th, hw * 0.9, 10).rotateZ(Math.PI / 2);
  return [from(ban, K.tyre), from(velg, id === 'matik' || id === 'sport' ? K.gun : K.iron)];
}
