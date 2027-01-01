import { describe, expect, it } from 'vitest';
import { pointInPolygon } from '../../src/geo/polygon.js';
import { createStreetIndex, crossings, halteSlots, streetSteps, STREET } from '../../src/city/streetGeom.js';
import { frontEdges } from '../../src/city/streetFacades.js';

const rect = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const SHOP = rect(-60, 12, -30, 24); // menghadap jalan utama (z = 0, lebar 14)
const FAR = rect(-60, 60, -30, 72);
const tile = {
  key: '0_0',
  center: { x: 0, z: 0 },
  water: [],
  buildings: [{ height: 8, ring: SHOP }, { height: 8, ring: FAR }],
  roads: [
    { cls: 'primary', width: 14, name: 'A', pts: [[-250, 0], [0, 0], [250, 0]] },
    { cls: 'residential', width: 6, name: null, pts: [[0, -120], [0, 0], [0, 120]] },
  ],
};
const run = (opts) => {
  const it = streetSteps(tile, opts);
  for (;;) {
    const { done, value } = it.next();
    if (done) return value;
  }
};
const vertices = (part) => Array.from({ length: part.position.length / 3 }, (_, i) => [part.position[i * 3], part.position[i * 3 + 1], part.position[i * 3 + 2]]);

describe('rincian jalan', () => {
  it('trotoar tidak menembus gedung maupun badan jalan lain', () => {
    const paving = vertices(run().datar).filter(([, y]) => Math.abs(y - STREET.y) < 1e-4);
    expect(paving.length).toBeGreaterThan(100);
    expect(paving.some(([x, , z]) => pointInPolygon(x, z, SHOP))).toBe(false);
    // tengah persimpangan bebas trotoar (ujung pita boleh menyentuh tepi jalan lain)
    expect(paving.some(([x, , z]) => Math.abs(x) < 2.5 && Math.abs(z) < 6.5)).toBe(false);
  });

  it('zebra cross di sekitar persimpangan dan halte bebas halangan', () => {
    const index = createStreetIndex(tile);
    const zebra = crossings(tile, index);
    expect(zebra.length).toBe(2);
    for (const c of zebra) expect(Math.abs(c.x)).toBeCloseTo(3 + 2.4, 5);
    for (const h of halteSlots(tile, index)) expect(index.blocked(h.x, h.z)).toBe(false);
  });

  it('hanya sisi gedung yang menghadap jalan diberi kanopi', () => {
    const edges = frontEdges(tile, createStreetIndex(tile));
    expect(edges.length).toBe(1);
    expect(edges[0].oz).toBeCloseTo(-1, 5); // sisi utara gedung toko menghadap jalan
    expect(run().stats.fasad).toBeGreaterThan(2);
  });

  it('deterministik, indeks segitiga sah, dan kawasan `reserved` kosong', () => {
    const a = run();
    const b = run();
    expect(a.tegak.position).toEqual(b.tegak.position);
    expect(Math.max(...a.datar.index)).toBe(a.datar.position.length / 3 - 1);
    const none = run({ reserved: () => true });
    expect(none.stats.halte + none.stats.perabot + none.stats.fasad).toBe(0);
    expect(vertices(none.datar).filter(([, y]) => y < 0.15 && y > 0.06 && y < 0.1).length).toBe(0);
  });
});
