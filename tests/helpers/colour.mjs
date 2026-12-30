// How far apart two colours look: CAM02-UCS (Luo, Cui and Li 2006), where about 1 is the smallest step an eye sees between
// two patches side by side. For a screen under average light (sRGB, D65, a 64 lux room), as colorspacious computes it.
const LINEAR_TO_XYZ = [[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]];
const CAT02 = [[0.7328, 0.4296, -0.1624], [-0.7036, 1.6975, 0.0061], [0.003, 0.0136, 0.9834]];
const CAT02_INVERSE = [[1.096124, -0.278869, 0.182745], [0.454369, 0.473533, 0.072098], [-0.009628, -0.005698, 1.015326]];
const HPE = [[0.38971, 0.68898, -0.07868], [-0.22981, 1.1834, 0.04641], [0, 0, 1]];
// Machado, Oliveira and Fernandes 2009, full severity: what a reader without the green or the red cones sees.
export const DEFICIENCY = {
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
};
const times = (m, v) => m.map((row) => row.reduce((s, k, i) => s + k * v[i], 0));
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

const LA = 64 / Math.PI / 5, C = 0.69, NC = 1;
const K = 1 / (5 * LA + 1);
const FL = 0.2 * K ** 4 * (5 * LA) + 0.1 * (1 - K ** 4) ** 2 * Math.cbrt(5 * LA);
const N = 0.2, NBB = 0.725 * N ** -0.2, Z = 1.48 + Math.sqrt(N);
const WHITE = [95.047, 100, 108.883];
const WHITE_CONES = times(CAT02, WHITE);
const D = 1 - (1 / 3.6) * Math.exp((-LA - 42) / 92);
const cones = (xyz) => times(HPE, times(CAT02_INVERSE, times(CAT02, xyz).map((v, i) => v * ((D * WHITE[1]) / WHITE_CONES[i] + 1 - D)))).map((v) => {
  const p = ((FL * Math.abs(v)) / 100) ** 0.42;
  return (Math.sign(v) * 400 * p) / (p + 27.13) + 0.1;
});
const achromatic = ([r, g, b]) => (2 * r + g + b / 20 - 0.305) * NBB;
const WHITE_A = achromatic(cones(WHITE));

/** `[r, g, b]`, 0 to 255, to CAM02-UCS J', a', b'; `matrix` is one of DEFICIENCY. */
export function appearance(rgb, matrix) {
  let light = rgb.map((v) => toLinear(v / 255));
  if (matrix) light = times(matrix, light).map((v) => Math.min(1, Math.max(0, v)));
  const [r, g, b] = cones(times(LINEAR_TO_XYZ, light).map((v) => v * 100));
  const a1 = r - (12 * g) / 11 + b / 11, b1 = (r + g - 2 * b) / 9;
  const h = Math.atan2(b1, a1);
  const J = 100 * (achromatic([r, g, b]) / WHITE_A) ** (C * Z);
  const t = ((50000 / 13) * NC * NBB * 0.25 * (Math.cos(h + 2) + 3.8) * Math.hypot(a1, b1)) / (r + g + 1.05 * b);
  const M = t ** 0.9 * Math.sqrt(J / 100) * (1.64 - 0.29 ** N) ** 0.73 * FL ** 0.25;
  const m = Math.log(1 + 0.0228 * M) / 0.0228;
  return [(1.7 * J) / (1 + 0.007 * J), m * Math.cos(h), m * Math.sin(h)];
}
export const apart = (p, q, matrix) => { const [a, b] = [appearance(p, matrix), appearance(q, matrix)]; return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); };
