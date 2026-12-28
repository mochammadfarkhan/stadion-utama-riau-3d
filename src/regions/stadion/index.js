/**
 * Region handmade "stadion": kawasan Stadion Utama Riau yang sudah ada, dibungkus kontrak Region
 * (regions/Region.js). Model GLB Blender (layout.blenderModels) adalah konten region: dimuat ke
 * scope region dan dilepas bersama region.
 */
import { defineRegion, validateBuild } from '../Region.js';
import { withScope } from '../../engine/ResourceScope.js';
import { disposeTree } from '../../engine/disposeTree.js';
import { buildWorld } from '../../world/index.js';
import { createModelGroup, placeModels } from '../../world/assets/models.js';
import { stadionColliders } from './collider.js';
import { SITE } from './site.js';
import { LAYOUT } from './layout.js';
import { STADION_MASK, isVegetationSpot } from './mask.js';
import { stadionNightLights } from './lamps.js';
import { STADION_PLACEMENT } from './placement.js';
import { applyFarHidden, createFarGate, createFogGate } from './farDetail.js';
import { registerContactSource } from '../../engine/contactShadows.js';
import { toWorld } from '../../geo/regionTransform.js';

const CONTACT_LAMP_RANGE = 40; // m dari fokus (sama dengan tiang PJU distrik UNRI)

export const STADION_ID = 'stadion';
export { STADION_PLACEMENT };

/**
 * Muat model GLB ke grup `models` di scope region (loadModel memanggil scope.get secara sinkron).
 * `isCancelled` true setelah region dibongkar: muatan yang telat dibuang, bukan dipasang.
 */
function loadModels(scope, models, worldGroup, enabled, isCancelled) {
  if (!enabled) return Promise.resolve({ placed: 0, failed: [], replaced: [], cancelled: false });
  return withScope(scope, () => placeModels(models, LAYOUT.blenderModels, { world: worldGroup, isCancelled }));
}

/** ctx: scope (wajib), placement (default STADION_PLACEMENT), loadModels (default true). */
function buildStadion({ scope, placement = STADION_PLACEMENT, loadModels: withModels = true }) {
  if (!scope) throw new TypeError('Region stadion: ctx.scope (ResourceScope) wajib');
  const world = withScope(scope, () => buildWorld({ layout: LAYOUT, site: SITE, mask: STADION_MASK, vegetationKeep: isVegetationSpot }));
  const farGate = createFarGate(world.farDetail);
  const models = createModelGroup();
  world.group.add(models);
  // Di luar ujung kabut seluruh stadion (termasuk model GLB) tertutup warna kabut: tidak digambar sama sekali (dari kampus ±1 km: ±140 draw call).
  const farSet = new Set(world.farDetail);
  const sceneOf = (o) => { let r = o; while (r.parent) r = r.parent; return r; };
  const fogGate = createFogGate(world.group.children.filter((c) => !farSet.has(c)), {
    radius: Math.max(...STADION_MASK.map(([x, z]) => Math.hypot(x, z))),
    fogFar: () => Math.abs(sceneOf(world.group).fog?.far ?? Infinity),
  });
  let disposed = false;
  const ready = loadModels(scope, models, world.group, withModels, () => disposed);
  // Isi stadion yang tertutup fasad dari luar (app/stadiumInterior.js); tiap bagian juga tunduk pada gerbang jauhnya sendiri.
  const interior = [
    { roots: ['kursi', 'vipBox'], gate: farGate },
    { roots: ['pitch', 'track', 'serindit'], gate: fogGate },
  ].map((e) => ({ ...e, applied: false, gateWas: false }));
  let interiorHidden = false;
  const applyInterior = () => {
    for (const e of interior) {
      const want = interiorHidden || e.gate.hidden;
      if (want === e.applied && e.gate.hidden === e.gateWas) continue; // gerbang yang berubah menulis ulang layer anaknya
      e.applied = want;
      e.gateWas = e.gate.hidden;
      applyFarHidden(e.roots.map((n) => world.group.getObjectByName(n)).filter(Boolean), want);
    }
  };
  ready.then(() => { interior.forEach((e) => { e.applied = null; }); }, () => {}); // patung serindit baru ada setelah model dimuat
  // bayangan kontak di dasar tiang PJU plaza + ring road (dunia), seperti tiang distrik UNRI
  const poles = [...LAYOUT.plazaLamps, ...LAYOUT.ringRoadLamps].map((l) => toWorld(placement, l.x, l.z));
  const unregisterBlobs = registerContactSource((emit, focus) => {
    for (const l of poles) {
      const dx = l.x - focus.x;
      const dz = l.z - focus.z;
      if (dx * dx + dz * dz < CONTACT_LAMP_RANGE * CONTACT_LAMP_RANGE) emit(l.x, l.z, 0.5);
    }
  });
  return validateBuild({
    group: world.group,
    colliders: stadionColliders,
    minimapLayer: () => {}, // peta dasar region di-bake App.bakeMinimap dari layer minimap
    systems: [
      { id: 'stadion.world', phase: 'world', update: (dt, ctx) => world.update(dt, ctx.time, ctx.focus), dispose() {} },
      { id: 'stadion.farDetail', phase: 'world', update: (dt, ctx) => { farGate.update(ctx.focus); fogGate.update(ctx.focus); applyInterior(); }, dispose() {} },
    ],
    seatSamples: world.seatSamples,
    layout: LAYOUT,
    nightLights: stadionNightLights(LAYOUT, placement),
    lateRoot: models,
    setInteriorHidden(value) { interiorHidden = Boolean(value); applyInterior(); },
    ready,
    dispose() {
      if (disposed) return;
      disposed = true;
      unregisterBlobs();
      world.group.removeFromParent();
      disposeTree(world.group, { scope });
      scope.dispose();
    },
  }, STADION_ID);
}

export const stadionRegion = defineRegion({
  id: STADION_ID,
  placement: STADION_PLACEMENT,
  mask: STADION_MASK,
  activation: { persistent: true }, // selalu terpasang (spec UNRI §4.3); isi region tidak berubah di M0
  build: async (ctx) => buildStadion(ctx ?? {}),
});
