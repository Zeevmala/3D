// Run with `npm test`. Terrain tile addressing, decoding and sampling, and the elevation profile built on them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DemSampler, pickZoom, pixelSizeMetres, sampleTile, terrariumMetres, tileAt } from '../src/tools/dem.ts';
import { profileShape, profileStats } from '../src/tools/profile.ts';

/** A tile whose every pixel encodes fn(column, row) metres. */
function makeTile(size, fn) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const value = fn(x, y) + 32768;
      const i = (y * size + x) * 4;
      data[i] = Math.floor(value / 256);
      data[i + 1] = Math.floor(value) % 256;
      data[i + 2] = Math.round((value - Math.floor(value)) * 256);
      data[i + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}

test('Terrarium bytes decode to metres, below sea level too', () => {
  assert.equal(terrariumMetres(128, 0, 0), 0);
  assert.equal(terrariumMetres(131, 232, 0), 1000);
  // The Dead Sea shore: -430 m is 32338 = 126 * 256 + 82.
  assert.equal(terrariumMetres(126, 82, 0), -430);
  assert.equal(terrariumMetres(128, 0, 128), 0.5);
});

test('a point lands in the tile and pixel that standard XYZ addressing gives', () => {
  // Zoom 0: one tile; longitude 0, latitude 0 is its centre.
  assert.deepEqual(tileAt(0, 0, 0), { x: 0, y: 0, u: 0.5, v: 0.5 });
  // Tel Aviv at zoom 12 is tile 2443/1662 (from the asinh form of the slippy-map formula, computed separately in Python).
  const t = tileAt(34.7818, 32.0853, 12);
  assert.equal(t.x, 2443);
  assert.equal(t.y, 1662);
  assert.ok(t.u > 0 && t.u < 1 && t.v > 0 && t.v < 1);
  // The north-west corner of a tile is its origin.
  const corner = tileAt(-180, 85.0511287798066, 3);
  assert.deepEqual([corner.x, corner.y], [0, 0]);
  assert.ok(corner.u < 1e-9 && corner.v < 1e-9);
  // Out-of-range latitudes clamp instead of producing NaN.
  assert.equal(tileAt(0, 90, 2).y, 0);
  assert.equal(tileAt(0, -90, 2).y, 3);
});

test('pixel size shrinks with zoom and with latitude', () => {
  // 512 px tiles: zoom 12 at 32 degrees north is about 16 m.
  assert.ok(Math.abs(pixelSizeMetres(32, 12, 512) - 16.2) < 0.1);
  assert.ok(Math.abs(pixelSizeMetres(0, 0, 512) - 78271.517) < 0.01);
});

test('sampling interpolates between pixel centres and holds at the edges', () => {
  const ramp = makeTile(4, (x) => x * 100);
  // Pixel centres sit at (i + 0.5) / 4.
  assert.equal(sampleTile(ramp, 0.125, 0.5), 0);
  assert.equal(sampleTile(ramp, 0.375, 0.5), 100);
  assert.equal(sampleTile(ramp, 0.25, 0.5), 50);
  assert.equal(sampleTile(ramp, 0, 0), 0);
  assert.equal(sampleTile(ramp, 1, 1), 300);
  const both = makeTile(4, (x, y) => x * 10 + y * 1000);
  assert.equal(sampleTile(both, 0.5, 0.5), 15 + 1500);
});

test('the sampler fetches each tile once and falls back to the parent zoom where a tile is missing', async () => {
  const asked = [];
  const sampler = new DemSampler(async (z, x, y) => {
    asked.push(`${z}/${x}/${y}`);
    // Zoom 12 does not exist here; zoom 11 is a flat 250 m.
    return z === 12 ? null : makeTile(4, () => 250);
  }, 5);
  const points = [[34.78, 32.08], [34.7801, 32.0801], [34.7802, 32.0802]];
  assert.deepEqual(await sampler.elevations(points, 12), [250, 250, 250]);
  assert.deepEqual(asked.sort(), ['11/1221/831', '12/2443/1662']);
  // Nothing at any zoom: unknown, not zero.
  const empty = new DemSampler(async () => null, 10);
  assert.equal(await empty.elevation(34.78, 32.08, 12), null);
});

test('a failed download is retried next time, and the cache stays bounded', async () => {
  let calls = 0;
  const flaky = new DemSampler(async () => {
    if (calls++ === 0) throw new Error('offline');
    return makeTile(2, () => 7);
  }, 12);
  await assert.rejects(flaky.elevation(34.78, 32.08, 12));
  assert.equal(await flaky.elevation(34.78, 32.08, 12), 7);

  let loads = 0;
  const small = new DemSampler(async () => { loads++; return makeTile(2, () => 1); }, 12, 2);
  for (const lng of [34.0, 34.2, 34.4, 34.0]) await small.elevation(lng, 32, 12);
  // Three different tiles, capacity two: the first was dropped and is loaded again.
  assert.equal(loads, 4);
});

test('a long line reads coarser tiles', () => {
  const short = [[34.78, 32.08], [34.79, 32.09]];
  assert.equal(pickZoom(short, 5, 12, 16), 12);
  // Eilat to Metula in 200 steps: far too many zoom 12 tiles.
  const long = Array.from({ length: 200 }, (_, i) => [34.95 + (i / 199) * 0.6, 29.55 + (i / 199) * 3.7]);
  const z = pickZoom(long, 5, 12, 16);
  assert.ok(z < 12 && z >= 5);
  const tiles = new Set(long.map(([lng, lat]) => { const t = tileAt(lng, lat, z); return `${t.x}/${t.y}`; }));
  assert.ok(tiles.size <= 16);
});

test('climb and descent ignore the wiggle of 1 m rounding', () => {
  assert.equal(profileStats([null, null]), null);
  const flatWithNoise = [100, 101, 100, 101, 100, 102, 100];
  assert.deepEqual(profileStats(flatWithNoise), { min: 100, max: 102, climb: 0, descent: 0 });
  // Up 200 m in steps, down 50 m, with a gap of unknown values.
  const hill = [0, 50, 100, null, 150, 200, 175, 150];
  assert.deepEqual(profileStats(hill), { min: 0, max: 200, climb: 200, descent: 50 });
});

test('the profile drawing spans its box and breaks where heights are unknown', () => {
  const along = [0, 100, 200, 300, 400];
  const shape = profileShape(along, [0, 50, null, 100, 50], 400, 100);
  assert.equal(shape.line, 'M0 100L100 50M300 0L400 50');
  assert.ok(shape.area.endsWith('Z'));
  assert.deepEqual(shape.position(1), { x: 100, y: 50 });
  assert.equal(shape.position(2), null);
  assert.equal(shape.indexAt(290), 3);
  assert.equal(shape.indexAt(-50), 0);
  assert.equal(shape.indexAt(9999), 4);
  // A dead-flat line is drawn along the bottom, not blown up to fill the box.
  assert.equal(profileShape([0, 100], [5, 5], 100, 50).line, 'M0 50L100 50');
});
