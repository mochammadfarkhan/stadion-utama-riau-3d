import { describe, it, expect } from 'vitest';
import { LIGHT_REALISTIS } from '../src/config/realistis.js';
import { lightByHour } from '../src/engine/lightByHour.js';

describe('tabel atmosfer realistis', () => {
  it('jam berurutan dan setiap nilai (termasuk warna langit) terdefinisi di sepanjang hari', () => {
    LIGHT_REALISTIS.slice(1).forEach((row, i) => expect(row.hour).toBeGreaterThan(LIGHT_REALISTIS[i].hour));
    for (let h = 0; h < 24; h += 0.5) {
      const L = lightByHour(h, LIGHT_REALISTIS);
      for (const k of Object.keys(LIGHT_REALISTIS[0]).filter((n) => n !== 'hour')) expect(Number.isFinite(L[k]), `${k}@${h}`).toBe(true);
    }
  });

  it('tabel kartun tidak memperoleh kunci realistis', () => {
    expect(lightByHour(12)).not.toHaveProperty('zenith');
    expect(lightByHour(12)).not.toHaveProperty('envMul');
  });
});
