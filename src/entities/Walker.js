/**
 * Pemain berjalan kaki di interior: karakter Mixamo (src/entities/Mixamo.js, klip idle/walk/run) bila asetnya
 * termuat; selain itu Humanoid (pakaian sama dengan pengendara sepeda; topi & sepatu dilepas di dalam ruangan —
 * alas kaki ditinggal di rak depan sekre) dipanggang menjadi SkinnedMesh. Digerakkan sim/walkPhysics. Arah hadap =
 * yaw kamera interior (intent.yaw). Animasi: diam / jalan / lari menurut laju; fase langkah mengikuti jarak tempuh.
 */
import { createHumanoid, animateIdle, animateWalk, animateRun } from './Humanoid.js';
import { bakeSkinnedHumanoid } from './Humanoid.skinned.js';
import { MIXAMO_SPEED, getMixamoFactory } from './Mixamo.js';
import { createWalkState, stepWalk, walkSpeedOf } from '../sim/walkPhysics.js';

export const PLAYER_OUTFIT = Object.freeze({
  skin: 0xc68642, shirt: 0x1abc9c, pants: 0x2b2b44, hair: 'buzz', hairColor: 0x1a1210, hat: null, height: 1.7, shoes: 0xc68642,
});
/** Karakter Mixamo untuk pemain (id berkas; bila tak ada → pria pertama). */
export const PLAYER_MIXAMO = 'james';
const IDLE_BELOW = 0.15; // m/s
const RUN_ABOVE = 2.0;   // m/s

export class Walker {
  /**
   * @param {{spawn:{x:number,z:number,yaw:number}, collider:{isWalkable(x:number,z:number):boolean}, outfit?:object,
   *   mixamo?:ReturnType<typeof getMixamoFactory>}} opts
   */
  constructor({ spawn, collider, outfit = PLAYER_OUTFIT, mixamo = getMixamoFactory() }) {
    this.collider = collider;
    this.state = createWalkState(spawn);
    const id = mixamo && (mixamo.has(PLAYER_MIXAMO) ? PLAYER_MIXAMO : (mixamo.ids('p')[0] ?? mixamo.ids()[0]));
    this.actor = id ? mixamo.create(id) : null;
    if (this.actor) {
      this.group = this.actor.group;
    } else {
      this.humanoid = createHumanoid(outfit);
      this.skin = bakeSkinnedHumanoid(this.humanoid);
      this.group = this.humanoid.group;
    }
    this.group.name = 'pemain-jalan';
    this._phase = 0;
    this.#place();
  }

  get speed() { return walkSpeedOf(this.state); }

  /** @param {number} dt @param {{forward:number, strafe:number, run:boolean, yaw:number}} intent */
  update(dt, intent) {
    this.state = stepWalk(this.state, intent, dt, this.collider);
    const v = this.speed;
    const step = Number.isFinite(dt) ? dt : 0;
    if (this.actor) {
      // Fase = detik klip; klip "In Place" berlaku pada laju nominalnya, jadi fase maju sebanding v ÷ laju nominal.
      const role = v < IDLE_BELOW ? 'idle' : v < RUN_ABOVE ? 'walk' : 'run';
      this._phase += step * (role === 'idle' ? 1 : v / MIXAMO_SPEED[role]);
      this.actor.play(role, this._phase, step);
    } else {
      this._phase += step * Math.max(0.6, v / 1.35);
      if (v < IDLE_BELOW) animateIdle(this.humanoid, this._phase);
      else if (v < RUN_ABOVE) animateWalk(this.humanoid, this._phase);
      else animateRun(this.humanoid, this._phase, v);
      this.skin.sync();
    }
    this.#place();
  }

  #place() {
    this.group.position.set(this.state.x, 0, this.state.z);
    this.group.rotation.y = this.state.yaw;
  }

  /** Disembunyikan di orang pertama (kamera tidak di dalam kepala). */
  setVisible(visible) { this.group.visible = Boolean(visible); }

  dispose() {
    if (this.actor) this.actor.dispose();
    else this.skin.dispose();
    this.group.removeFromParent();
  }
}
