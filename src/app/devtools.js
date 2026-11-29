/**
 * Alat debug mode dev: teleport, statistik renderer, store settings, region manager, pembongkaran aplikasi.
 */
import { createCollider } from '../core/Collider.js';

/**
 * Placement uji dari query string `?placement=x,z,yaw` (meter, meter, radian); null bila tidak ada
 * atau tidak valid. Hanya dipakai mode dev (uji placement non-identitas ujung-ke-ujung).
 */
export function parsePlacementParam(search) {
  const raw = new URLSearchParams(search ?? '').get('placement');
  if (!raw) return null;
  const parts = raw.split(',').map(Number);
  if (parts.length !== 3 || !parts.every(Number.isFinite)) return null;
  const [x, z, yaw] = parts;
  return { x, z, yaw };
}

/** Bendera dev dari query string (`?nama`, `?nama=1`); false bila tidak ada atau bernilai "0"/"false". */
export function parseFlagParam(search, name) {
  const params = new URLSearchParams(search ?? '');
  if (!params.has(name)) return false;
  const v = params.get(name);
  return v !== '0' && v !== 'false';
}

export function exposeDevTools({
  app, ents, rig, time, weather, store, audioBus, story, colliders, city = null, remountRegion = null, fastTravel = null,
  regions = null, scheduler = null, terrain = null, district = null, portal = null, regionIdAt = () => null, teardown,
  hud = null, input = null, session = null,
}) {
  window.__sim = {
    app, ents, rig, time, weather, store, audioBus, story, city, remountRegion, fastTravel, regions, scheduler, terrain, district, portal, colliders, regionIdAt, hud, input, session,
    teleport(x, z, yaw = 0) {
      ents.bike.state = { ...ents.bike.state, x, z, yaw, v: 0 };
      ents.bike.setCollider(createCollider({ x, z }, colliders.isWalkable, colliders.penetration));
    },
    stats: () => ({ ...app.renderer.info.render, fps: document.getElementById('hud-fps').textContent }),
    /** Bongkar seluruh aplikasi (uji siklus hidup); muat ulang halaman untuk memulai lagi. */
    teardown,
  };
}
