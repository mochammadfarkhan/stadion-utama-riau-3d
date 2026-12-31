/**
 * Suara dunia luar ruang: suasana per kawasan (burung, angin, penonton, lalu lintas, sungai), suara sepeda (ban, rantai),
 * dan mesin motor/mobil/traktor.
 * Loop dibuat malas (setelah konteks audio ada) dan levelnya diperbarui berkala, bukan tiap frame.
 * Dijeda (level 0) di mode Kota (pratinjau punya suara sendiri) dan di dalam interior.
 */
import { ambienceMix, bikeSoundLevels } from '../sim/ambienceMix.js';
import { engineBuffer, engineKind, engineLevels } from '../sim/engineSound.js';

const MIX_EVERY_S = 0.25;
const BIKE_EVERY_S = 0.1;
const LAYERS = Object.freeze(['birds', 'wind', 'crowd', 'traffic', 'river']);

/** Loop mesin dengan nada yang bisa diubah (AudioBus.loop tidak punya playbackRate). Buffer dibuat sekali per jenis. */
function createEngine(audioBus) {
  const buffers = new Map();
  let now = null; // {kind, src, gain}
  const stop = () => {
    if (!now) return;
    now.src.stop();
    now.src.disconnect();
    now.gain.disconnect();
    now = null;
  };
  return {
    /** kind null = mesin mati. */
    set(kind, levels) {
      const ctx = audioBus.context;
      const out = kind && ctx?.createBufferSource ? audioBus.channel('ambience') : null;
      if (now && (!out || now.kind !== kind)) stop();
      if (!out) return;
      if (!now) {
        let buffer = buffers.get(kind);
        if (!buffer) {
          const data = engineBuffer(ctx.sampleRate, kind);
          buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
          buffer.getChannelData(0).set(data);
          buffers.set(kind, buffer);
        }
        const src = ctx.createBufferSource();
        const gain = ctx.createGain();
        src.buffer = buffer;
        src.loop = true;
        gain.gain.value = 0;
        src.connect(gain).connect(out);
        src.start();
        now = { kind, src, gain };
      }
      now.gain.gain.setTargetAtTime(levels.level, ctx.currentTime, 0.08);
      now.src.playbackRate.setTargetAtTime(levels.rate, ctx.currentTime, 0.1);
    },
    stop,
  };
}

/**
 * @param {{audioBus: object, getFocus: () => {x:number,z:number}, zoneAt: (x:number, z:number) => string, time: {hour:number},
 *   store: object, bike: object, getInput: () => object|null, isPaused: () => boolean}} deps
 */
export function createWorldSound({ audioBus, getFocus, zoneAt, time, store, bike, getInput, isPaused }) {
  let loops = null;
  let tMix = 0;
  let tBike = 0;
  const engine = createEngine(audioBus);
  const start = () => {
    if (loops || !audioBus?.context) return loops;
    loops = {
      birds: audioBus.startBirds?.(), wind: audioBus.startWind?.(), crowd: audioBus.startCrowdRoar?.(),
      traffic: audioBus.startTraffic?.(), river: audioBus.startRiver?.(),
      tyre: audioBus.startTyreRoll?.(), chain: audioBus.startChainTick?.(),
    };
    return loops;
  };
  const silence = () => { if (loops) for (const k of Object.keys(loops)) loops[k]?.setLevel(0, 0.5); };
  return {
    update(dt) {
      tMix += dt;
      tBike += dt;
      if (!start()) return;
      if (isPaused()) {
        engine.stop();
        if (tMix >= MIX_EVERY_S) { tMix = 0; silence(); }
        return;
      }
      if (tMix >= MIX_EVERY_S) {
        tMix = 0;
        const f = getFocus();
        const mix = ambienceMix({
          zone: zoneAt(f.x, f.z), hour: time.hour, raining: Boolean(store.get('weather.raining')),
          crowd: store.get('graphics.crowdDensity') ?? 0, nearRoad: 0, nearWater: 0, // [tahap 1] jalan & air belum dihitung dari data tile
        });
        for (const k of LAYERS) loops[k]?.setLevel(mix[k], 1.0);
      }
      if (tBike >= BIKE_EVERY_S) {
        tBike = 0;
        const input = getInput();
        const pedalling = Boolean(input?.isDown?.('KeyW') || input?.isDown?.('ArrowUp') || (input?.axis?.('moveY') ?? 0) > 0.05);
        const lv = bikeSoundLevels({ speed: bike.state.v, pedalling, mode: bike.mode });
        loops.tyre?.setLevel(lv.tyre, 0.15);
        loops.chain?.setLevel(lv.chain, 0.15);
        const kind = engineKind(bike.mode, bike.def?.jenis);
        engine.set(kind, kind ? engineLevels({ speed: bike.state.v, gas: pedalling }) : null);
      }
    },
    dispose() {
      engine.stop();
      if (loops) for (const k of Object.keys(loops)) loops[k]?.stop?.();
      loops = null;
    },
  };
}
