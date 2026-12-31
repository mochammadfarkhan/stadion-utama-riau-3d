// Ukuran & pose 4 motor (dari bikes.js GasPol Bareng). Titik ditulis [x, y, f]: maju = -Z di berkas geometri.
// r = jari-jari roda, front/rear = posisi poros (f), eye = tinggi mata pengendara (m).
export const BIKE_GEOM = {
  bebek: { r: 0.30, front: 0.68, rear: -0.62, eye: 1.55, exhaust: [0.19, 0.37, 0.92] },
  matik: { r: 0.25, front: 0.66, rear: -0.58, eye: 1.58, exhaust: [0.23, 0.38, 0.90] },
  sport: { r: 0.33, front: 0.70, rear: -0.64, eye: 1.36, exhaust: [0.22, 0.72, 1.00] },
  trail: { r: 0.39, front: 0.74, rear: -0.66, eye: 1.78, exhaust: [0.22, 0.99, 1.04] },
};

// ban [setengah lebar, setengah tinggi], sumbu setang, dan pose pengendara per motor
export const SPEC = {
  bebek: {
    tyreF: [0.047, 0.048], tyreR: [0.056, 0.053], steer: [0, 1.03, 0.42], disc: 0.062,
    rider: { hip: [0, 0.93, -0.28], sho: [0, 1.385, -0.085], head: [0, 1.635, -0.015], hand: [0.305, 1.09, 0.385], knee: [0.17, 0.86, 0.10], foot: [0.17, 0.40, 0.18] },
    helmet: [0, 1.04, -0.42],
  },
  matik: {
    tyreF: [0.066, 0.054], tyreR: [0.083, 0.061], steer: [0, 1.04, 0.43], disc: 0.07,
    rider: { hip: [0, 0.97, -0.36], sho: [0, 1.445, -0.215], head: [0, 1.695, -0.14], hand: [0.315, 1.115, 0.345], knee: [0.18, 0.93, 0.08], foot: [0.16, 0.36, 0.24] },
    helmet: [0, 1.07, -0.46],
  },
  sport: {
    tyreF: [0.064, 0.058], tyreR: [0.098, 0.069], steer: [0, 0.98, 0.45], disc: 0.07,
    rider: { hip: [0, 0.95, -0.37], sho: [0, 1.22, 0.06], head: [0, 1.38, 0.24], hand: [0.30, 1.012, 0.405], knee: [0.235, 0.80, 0.04], foot: [0.215, 0.44, -0.28] },
    helmet: [0, 1.02, -0.31],
  },
  trail: {
    tyreF: [0.05, 0.062], tyreR: [0.07, 0.072], steer: [0, 1.24, 0.43], disc: 0.058, knobby: true,
    rider: { hip: [0, 1.18, -0.22], sho: [0, 1.665, -0.065], head: [0, 1.915, 0.005], hand: [0.375, 1.31, 0.34], knee: [0.21, 1.02, 0.17], foot: [0.20, 0.53, -0.02] },
    helmet: [0, 1.26, -0.34],
  },
};
