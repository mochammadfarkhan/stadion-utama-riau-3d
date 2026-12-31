/**
 * Rumput lebat Kampus UNRI (mode realistis): sumber geometri = grup distrik (terrain bersplat, jalan, trotoar,
 * paving, air) + grup region hero yang terpasang ('region:*') + jalan/gedung tile kota ('kota'); footprint gedung selalu tertutup.
 */
import { createGrassLebat } from '../../world/GrassLebat.js';
import { GRASS } from '../../config/constants.js';
import { pointInPolygon } from '../../geo/polygon.js';
import { UNRI_BOUNDARY } from './boundary.js';

/** Akar scene dari sebuah objek. */
const sceneOf = (o) => {
  let s = o;
  while (s.parent) s = s.parent;
  return s;
};

/**
 * @param {{parent: import('three').Group, skip?: import('three').Object3D[], buildings?: Array<{ring:Array<[number,number]>}>}} opts
 * @returns {{group, system, dispose(): void}}
 */
export function createRumputKampus({ parent, skip = [], buildings = [] }) {
  for (const o of skip) o.userData.skipGrass = true; // mahasiswa/satpam bergerak: bukan penutup rumput
  const rings = buildings.map((b) => b.ring);
  const lebat = createGrassLebat({
    name: 'rumputLebatKampus',
    roots: () => [parent, ...sceneOf(parent).children.filter((c) => c.name === 'kota' || c.name.startsWith('region:'))],
    domain: (x, z) => pointInPolygon(x, z, UNRI_BOUNDARY),
    rings: () => rings,
    ground: GRASS.lebat.groundKampus,
  });
  return {
    group: lebat.group,
    system: {
      id: 'unri.rumput',
      phase: 'world',
      update: (dt, frame) => lebat.update(dt, frame.focus ?? frame.bikePos),
      dispose() {},
    },
    dispose: lebat.dispose,
  };
}
