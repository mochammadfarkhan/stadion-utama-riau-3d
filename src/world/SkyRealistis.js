/**
 * Langit mode realistis: satu kubah (satu draw call) berisi gradasi hamburan + halo matahari, cakram matahari, awan kumulus
 * bervolume (raymarch pendek di lempeng datar, self-shadow Beer–Lambert) dan mendung saat hujan. Densitas dari tekstur noise
 * tileable yang di-bake sekali di CPU. Material kedua (uEnv=1, uniform lain dibagi) dipakai untuk env map: setengah bawah
 * berwarna tanah, tanpa cakram matahari, diskalakan ke HDR.
 */
import * as THREE from 'three';
import { createRandom } from './siteutil/rng.js';
import { decodeFogFar } from '../engine/fogScatter.js';
import { REALISTIS } from '../config/realistis.js';

const SIZE = 512;

const smooth = (t) => t * t * (3 - 2 * t);

/** Value noise periodik (periode `freq` sel per ubin). */
function valueNoise(freq, seed) {
  const rnd = createRandom(seed);
  const g = Float32Array.from({ length: freq * freq }, () => rnd.next());
  return (u, v) => {
    const x = u * freq;
    const y = v * freq;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const tx = smooth(x - xi);
    const ty = smooth(y - yi);
    const x0 = xi % freq;
    const x1 = (xi + 1) % freq;
    const y0 = (yi % freq) * freq;
    const y1 = ((yi + 1) % freq) * freq;
    const a = g[y0 + x0] + (g[y0 + x1] - g[y0 + x0]) * tx;
    const b = g[y1 + x0] + (g[y1 + x1] - g[y1 + x0]) * tx;
    return a + (b - a) * ty;
  };
}

/** Worley periodik terbalik (1 = di titik sel): gumpalan seperti kubis pada kumulus. */
function worley(freq, seed) {
  const rnd = createRandom(seed);
  const pts = Float32Array.from({ length: freq * freq * 2 }, () => rnd.next());
  return (u, v) => {
    const x = u * freq;
    const y = v * freq;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    let best = 4;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const cx = xi + dx;
        const cy = yi + dy;
        const i = ((((cy % freq) + freq) % freq) * freq + (((cx % freq) + freq) % freq)) * 2;
        const ex = cx + pts[i] - x;
        const ey = cy + pts[i + 1] - y;
        best = Math.min(best, ex * ex + ey * ey);
      }
    }
    return 1 - Math.min(1, Math.sqrt(best));
  };
}

/** R = bentuk dasar (FBM), G = gumpalan sedang, B = detail tepi, A = variasi tutupan skala besar. Murni (dites). */
export function bakeCloudNoise(size = SIZE) {
  const data = new Uint8Array(size * size * 4);
  const fbm = [valueNoise(5, 11), valueNoise(10, 12), valueNoise(20, 13), valueNoise(40, 14), valueNoise(80, 15)];
  const wMid = [worley(9, 21), worley(19, 22)];
  const wHi = [worley(28, 31), worley(56, 32)];
  const low = [valueNoise(3, 41), valueNoise(6, 42)];
  const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      const base = fbm[0](u, v) * 0.5 + fbm[1](u, v) * 0.25 + fbm[2](u, v) * 0.13 + fbm[3](u, v) * 0.08 + fbm[4](u, v) * 0.04;
      const i = (y * size + x) * 4;
      data[i] = byte((base - 0.5) * 1.5 + 0.5);
      data[i + 1] = byte(wMid[0](u, v) * 0.7 + wMid[1](u, v) * 0.3);
      data[i + 2] = byte(wHi[0](u, v) * 0.65 + wHi[1](u, v) * 0.35);
      data[i + 3] = byte(low[0](u, v) * 0.7 + low[1](u, v) * 0.3);
    }
  }
  return data;
}

function createNoiseTexture() {
  const tex = new THREE.DataTexture(bakeCloudNoise(), SIZE, SIZE, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const VERTEX = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = vec4(p.xy, p.w * 0.999999, p.w); // selalu di belakang semua geometri
  }
`;

const FRAGMENT = /* glsl */`
  uniform sampler2D tNoise;
  uniform vec3 uSunDir, uHorizon, uZenith, uGlow, uCloudLit, uCloudAmb, uSunHue, uStormCol, uGround;
  uniform float uTime, uCover, uStorm, uHaze, uEnv, uEnvGain, uDay, uNight;
  varying vec3 vDir;

  const int STEPS = 12;
  const float BOTTOM = 1.0;
  const float THICK = 0.14; // tipis: lempeng tebal menyeret noise 2D searah pandang (pita)

  // kerapatan 0..1 pada titik lempeng; hf = tinggi relatif (dasar rata, puncak membulat)
  float density(vec2 uv, float hf, float thr, float lod, float detail) {
    vec4 n = textureLod(tNoise, uv, lod);
    float base = n.r * 0.68 + n.g * 0.32 + (n.a - 0.5) * 0.38;
    float d = base - thr - hf * hf * 0.24;
    if (d < -0.02) return 0.0;
    if (detail > 0.0) {
      // geseran menurut tinggi harus kecil: geseran besar menjadi garis seret searah geseran
      vec2 shear = hf * vec2(0.012, 0.008);
      vec4 m = textureLod(tNoise, uv * 4.3 + shear, lod);
      float f = textureLod(tNoise, uv * 2.1 - shear, lod).g;
      d -= (1.0 - m.b * 0.5 - f * 0.5) * 0.3 * (0.6 + hf) - 0.035; // kikisan bergumpal di tepi
    }
    return clamp(d * 30.0, 0.0, 1.0) * smoothstep(0.0, 0.12, hf);
  }

  vec3 skyGradient(vec3 dir, float mu) {
    float h = max(dir.y, 0.0);
    vec3 col = mix(uZenith, uHorizon, exp(-h * 7.5));
    float sunH = 1.0 - smoothstep(0.05, 0.5, uSunDir.y); // matahari rendah: warna melebar di dekat horizon
    vec2 a = normalize(dir.xz + 1e-5);
    vec2 s = normalize(uSunDir.xz + 1e-5);
    float az = max(dot(a, s), 0.0);
    col = mix(col, uGlow, clamp((0.04 + 0.96 * pow(az, 3.0)) * exp(-h * 9.0) * sunH, 0.0, 1.0));
    col += uGlow * (pow(mu, 10.0) * 0.16 + pow(mu, 96.0) * 0.5) * uDay;
    return col;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float mu = max(dot(dir, uSunDir), 0.0);
    float h = max(dir.y, 0.0);
    vec3 col = skyGradient(dir, mu);
    float disc = smoothstep(0.99992, 0.999965, mu) * step(0.0, dir.y) * (1.0 - uEnv);

    if (dir.y > -0.005 && uStorm < 0.999) {
      col += uSunHue * disc * 24.0 * uDay;
      float thr = mix(0.75, 0.22, uCover);
      vec2 drift = uTime * vec2(1.0, 0.35) * ${REALISTIS.cloudDrift.toFixed(5)};
      float inv = 1.0 / (h + 0.5); // penyebut besar: awan tidak tertarik jadi pita di dekat horizon
      float t0 = BOTTOM * inv;
      float dt = THICK * inv / float(STEPS);
      float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float lod = clamp(log2(t0 * ${(REALISTIS.cloudScale * SIZE).toFixed(1)} * 0.0022), 0.0, 6.0);
      vec2 sunStep = uSunDir.xz * ${REALISTIS.cloudScale.toFixed(3)} * 0.16;
      float hfStep = max(uSunDir.y, 0.12) * 0.35;
      float silver = pow(mu, 8.0);
      vec3 acc = vec3(0.0);
      float tr = 1.0;
      for (int i = 0; i < STEPS; i++) {
        float hf = (float(i) + jit) / float(STEPS);
        float t = t0 + dt * (float(i) + jit);
        vec2 uv = dir.xz * t * ${REALISTIS.cloudScale.toFixed(3)} + drift;
        float d = density(uv, hf, thr, lod, 1.0);
        if (d <= 0.001) continue;
        float od = density(uv + sunStep * 0.6, hf + hfStep * 0.6, thr, lod, 1.0)
                 + density(uv + sunStep * 1.7, hf + hfStep * 1.7, thr, lod + 1.0, 0.0)
                 + density(uv + sunStep * 3.4, hf + hfStep * 3.4, thr, lod + 2.0, 0.0);
        float light = exp(-od * 1.15);
        float powder = 1.0 - 0.45 * exp(-d * 3.0) * (1.0 - silver);
        vec3 c = uCloudAmb * (0.6 + 0.55 * hf) + uCloudLit * light * powder * (0.62 + 0.1 * hf)
               + uCloudLit * silver * (1.0 - d) * light * 1.2;
        float a = 1.0 - exp(-d * 0.8);
        acc += c * a * tr;
        tr *= 1.0 - a;
        if (tr < 0.03) break;
      }
      float alpha = 1.0 - tr;
      if (alpha > 0.001) {
        // menipis ke horizon lewat kabut: awan jauh mengambil warna langit
        float near = smoothstep(0.0, 0.17, h);
        vec3 cloudCol = mix(col, acc / alpha, 0.35 + 0.65 * near);
        col = mix(col, cloudCol, alpha * smoothstep(0.0, 0.045, dir.y));
      }
    }

    if (uStorm > 0.001) {
      vec2 p = dir.xz / (h + 0.16);
      float a = textureLod(tNoise, p * 0.09 + uTime * vec2(0.0034, 0.0012), 1.0).r;
      float b = textureLod(tNoise, p * 0.23 + uTime * vec2(0.0061, 0.002), 1.0).g;
      vec3 over = uStormCol * (0.52 + 0.75 * a + 0.22 * b);
      over = mix(uHorizon, over, smoothstep(0.0, 0.2, h));
      col = mix(col, over, uStorm);
    }

    // horizon = warna kabut (termasuk condong ke matahari, sama dengan fogScatter)
    float fogSun = pow(mu, 4.0) * uHaze;
    float lum = max(uHorizon.r, max(uHorizon.g, uHorizon.b));
    vec3 fogCol = mix(uHorizon, uSunHue * (lum * 1.18 + 0.04), clamp(fogSun * 0.85, 0.0, 1.0));
    col = mix(fogCol, col, smoothstep(-0.005, 0.07, dir.y));

    if (uEnv > 0.5) {
      col = mix(col, uGround * (0.25 + lum), smoothstep(0.0, 0.12, -dir.y));
      col = min(col, vec3(3.0)) * uEnvGain;
    } else {
      col += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.00583715, 0.06711056)))) - 0.5) / 255.0 * col; // tanpa banding
    }
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const _c = new THREE.Color();

function createUniforms() {
  const color = () => ({ value: new THREE.Color() });
  return {
    tNoise: { value: createNoiseTexture() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uHorizon: color(), uZenith: color(), uGlow: color(), uCloudLit: color(), uCloudAmb: color(),
    uSunHue: color(), uStormCol: color(), uGround: { value: new THREE.Color(REALISTIS.envGround) },
    uTime: { value: 0 }, uCover: { value: 0.35 }, uStorm: { value: 0 }, uHaze: { value: 0 },
    uEnv: { value: 0 }, uEnvGain: { value: REALISTIS.envGain }, uDay: { value: 1 }, uNight: { value: 0 },
  };
}

function createMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.BackSide, depthWrite: false, fog: false,
  });
}

/**
 * @returns {{mesh: THREE.Mesh, envMesh: THREE.Mesh, apply(s:{look?:object, fog:THREE.Fog, sun:THREE.DirectionalLight,
 *   sunDir:THREE.Vector3, cover:number, rain:number, time:number}):void, dispose():void}}
 */
export function createSkyRealistis() {
  const uniforms = createUniforms();
  const material = createMaterial(uniforms);
  const envMaterial = createMaterial({ ...uniforms, uEnv: { value: 1 } });
  const geometry = new THREE.SphereGeometry(1, 32, 16);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'langitRealistis';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1000; // sesudah semua benda pejal: hanya piksel langit yang dihitung
  const envMesh = new THREE.Mesh(geometry, envMaterial);
  envMesh.frustumCulled = false;

  const apply = ({ look, fog, sun, sunDir, cover, rain, time }) => {
    if (!look || !fog) return;
    const u = uniforms;
    u.uSunDir.value.copy(sunDir).normalize();
    u.uHorizon.value.copy(fog.color);
    u.uZenith.value.setHex(look.zenith);
    u.uGlow.value.setHex(look.sunGlow);
    u.uCloudLit.value.setHex(look.cloudLit).multiplyScalar(look.cloudGain);
    u.uCloudAmb.value.setHex(look.cloudAmb);
    const c = sun.color;
    u.uSunHue.value.copy(c).multiplyScalar(1 / Math.max(c.r, c.g, c.b, 0.001));
    u.uHaze.value = decodeFogFar(fog.far).scatter ? decodeFogFar(fog.far).haze : 0;
    u.uCover.value = THREE.MathUtils.clamp(cover, 0, 1);
    u.uStorm.value = THREE.MathUtils.smoothstep(rain, REALISTIS.stormFrom, REALISTIS.stormFull);
    u.uDay.value = THREE.MathUtils.smoothstep(u.uSunDir.value.y, -0.06, 0.08);
    // mendung: abu-abu sedikit lebih gelap dari kabut hujan, terang mengikuti jam
    _c.copy(fog.color);
    u.uStormCol.value.setRGB(0.86, 0.9, 0.98).multiplyScalar(0.2126 * _c.r + 0.7152 * _c.g + 0.0722 * _c.b);
    u.uTime.value = time;
  };

  return {
    mesh,
    envMesh,
    apply,
    dispose() {
      geometry.dispose();
      material.dispose();
      envMaterial.dispose();
      uniforms.tNoise.value.dispose();
    },
  };
}
