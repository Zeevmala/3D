// Cascaded shadow maps without a graphics card: where the pictures from the sun lie, and that they keep still.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import './helpers/page.mjs';

const { castsInto, depthRange, fitCascades, splitDepths } = await import('../src/closeup/cascades.ts');
const { localTimeToDate, readLighting, sunLighting, sunPosition, sunSky } = await import('../src/tools/sun.ts');

const OPTIONS = { count: 3, size: 2048, far: 3500, low: -40, high: 160 };
/** A camera at `eye` looking at the ground point `at` (east, north, up in metres). */
function view(eye, at, anchor = [0, 0]) {
  const camera = new PerspectiveCamera(37, 16 / 9, 1, 20000);
  camera.up.set(0, 0, 1);
  camera.position.set(...eye);
  camera.lookAt(new Vector3(...at));
  camera.updateMatrixWorld();
  return { eye, projection: camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse), anchor };
}
const sun = new Vector3(0.6, -0.5, 0.62).normalize();
const to = (matrix, p) => new Vector3(...p).applyMatrix4(matrix);

test('a roof corner and the tip of its shadow fall on the same texel, and the corner is nearer to the sun', () => {
  const [{ matrix }] = fitCascades(view([0, -200, 150], [0, 0, 0]), sun, OPTIONS);
  const corner = [10, 20, 30];
  const tip = [10 - (sun.x / sun.z) * 30, 20 - (sun.y / sun.z) * 30, 0];
  const [a, b] = [to(matrix, corner), to(matrix, tip)];
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-9);
  assert.ok(a.z < b.z);
});

test('the pictures cover what the camera sees of the ground, the first one sharpest', () => {
  const v = view([0, -900, 700], [0, 0, 0]);
  const cascades = fitCascades(v, sun, OPTIONS);
  assert.ok(cascades[0].texel < cascades[1].texel && cascades[1].texel < cascades[2].texel);
  const inverse = v.projection.clone().invert();
  for (const [x, y] of [[0, 0], [-0.95, -0.95], [0.95, 0.5], [0, 0.6]]) {
    const ray = new Vector3(x, y, 0.5).applyMatrix4(inverse).sub(new Vector3(...v.eye));
    const ground = new Vector3(...v.eye).addScaledVector(ray, -v.eye[2] / ray.z);
    if (ground.distanceTo(new Vector3(...v.eye)) > OPTIONS.far) continue;
    assert.ok(cascades.some(({ matrix }) => { const p = to(matrix, ground.toArray()); return Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) <= 1; }), `${x},${y}`);
  }
});

test('beside a street-level camera a texel is under half a metre', () => {
  assert.ok(fitCascades(view([0, -120, 60], [0, 0, 0]), sun, OPTIONS)[0].texel < 0.5);
});

test('a moving camera shifts the pictures by whole texels, also when the origin moves with it', () => {
  const still = [123.4, 56.7, 0];
  const place = (anchor) => {
    // The same camera and ground point, told around an origin that has moved by `anchor`.
    const shift = (p) => [p[0] - anchor[0], p[1] - anchor[1], p[2]];
    const moved = [3.1 * anchor[0], 2.3 * anchor[1], 0]; // and the camera has travelled
    const eye = [moved[0], -200 + moved[1], 150];
    const [c] = fitCascades(view(shift(eye), shift([moved[0], moved[1], 0]), anchor), sun, OPTIONS);
    const p = to(c.matrix, shift(still));
    return { u: (p.x * OPTIONS.size) / 2, v: (p.y * OPTIONS.size) / 2, texel: c.texel };
  };
  const a = place([0, 0]);
  const b = place([1.37, 2.91]);
  assert.ok(Math.abs(a.texel - b.texel) < 1e-9);
  for (const k of ['u', 'v']) assert.ok(Math.abs(a[k] - b[k] - Math.round(a[k] - b[k])) < 1e-4, k);
});

test('slices grow with distance and the high camera skips the air under it', () => {
  const splits = splitDepths(10, 1000, 3);
  assert.ok(splits[1] - splits[0] < splits[2] - splits[1] && splits[2] - splits[1] < splits[3] - splits[2]);
  assert.ok(Math.abs(splits[0] - 10) < 1e-9 && Math.abs(splits[3] - 1000) < 1e-9);
  assert.ok(depthRange(view([0, -10, 1200], [0, 0, 0]), OPTIONS)[0] > 900);
  assert.deepEqual(depthRange(view([0, -300, 50], [0, 0, 40]), OPTIONS), [1, 3500]);
});

test('a tower behind the camera casts into the picture, one down-sun does not', () => {
  const { matrix } = fitCascades(view([0, -200, 150], [0, 0, 0]), sun, OPTIONS)[1]; // the slice that holds 0, 0
  const box = (x, y) => [[x - 10, y - 10, 0], [x + 10, y + 10, 100]];
  assert.ok(castsInto(matrix, ...box(0, 0)));
  // 100 m tall and 120 m towards the sun: its top stands in the line from the sun to the ground in view.
  assert.ok(castsInto(matrix, ...box(120 * sun.x, 120 * sun.y)), 'towards the sun');
  assert.equal(castsInto(matrix, ...box(-9000 * sun.x, -9000 * sun.y)), false);
  assert.equal(castsInto(new Matrix4().makeScale(0.01, 0.01, 0.01), [500, 500, 0], [600, 600, 10]), false);
});

test('the sun can be read back from the light it was written to', () => {
  const position = sunPosition(localTimeToDate('2026-06-21T17:00'), 34.77, 32.08);
  const light = sunLighting(position);
  const back = readLighting(light.lightPosition, light.lightIntensity);
  assert.ok(Math.abs(back.azimuth - position.azimuth) < 0.06 && Math.abs(back.altitude - position.altitude) < 0.06);
  assert.equal(back.daylight, 1);
  const night = sunLighting({ azimuth: 300, altitude: -20 });
  assert.equal(readLighting(night.lightPosition, night.lightIntensity).daylight, 0);
});

test('the sky is the map\'s own by day and dark at night, with valid colours all the way', () => {
  assert.deepEqual(sunSky({ azimuth: 180, altitude: 60 }), { sky: '#8fc2ee', horizon: '#f1ede4', fog: '#efeae0' });
  assert.equal(sunSky({ azimuth: 0, altitude: -40 }).sky, '#0b1022');
  for (let altitude = -30; altitude <= 90; altitude += 0.7) for (const c of Object.values(sunSky({ azimuth: 0, altitude }))) assert.match(c, /^#[0-9a-f]{6}$/);
});
