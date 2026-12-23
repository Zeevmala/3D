// Run with `npm test`. The measure tool's lengths and areas, checked against values that do not come from this code.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cumulativeLengths, distance, formatArea, formatDistance, lineLength, ringArea, sampleLine } from '../src/tools/geodesy.ts';

const dms = (d, m, s) => Math.sign(d) * (Math.abs(d) + m / 60 + s / 3600);

test('geodesic distance matches published values', () => {
  // One degree of longitude on the equator is a * pi / 180.
  assert.ok(Math.abs(distance([0, 0], [1, 0]) - 111319.4908) < 1e-3);
  // Meridian arc from the equator to 1 degree north on WGS84.
  assert.ok(Math.abs(distance([0, 0], [0, 1]) - 110574.3886) < 1e-3);
  // Flinders Peak to Buninyong, the worked example of Geoscience Australia's GDA technical manual (GRS80,
  // which differs from WGS84 by a tenth of a millimetre over this line): 54,972.271 m.
  const flinders = [dms(144, 25, 29.5244), dms(-37, 57, 3.7203)];
  const buninyong = [dms(143, 55, 35.3839), dms(-37, 39, 10.1561)];
  assert.ok(Math.abs(distance(flinders, buninyong) - 54972.271) < 2e-3);
  assert.equal(distance([34.78, 32.08], [34.78, 32.08]), 0);
  // Symmetric.
  assert.ok(Math.abs(distance(flinders, buninyong) - distance(buninyong, flinders)) < 1e-6);
});

test('a line is the sum of its segments', () => {
  const line = [[34.7, 32.0], [34.8, 32.0], [34.8, 32.1]];
  const cumulative = cumulativeLengths(line);
  assert.equal(cumulative.length, 3);
  assert.equal(cumulative[0], 0);
  assert.ok(Math.abs(cumulative[2] - lineLength(line)) < 1e-9);
  assert.ok(Math.abs(lineLength(line) - (distance(line[0], line[1]) + distance(line[1], line[2]))) < 1e-9);
});

test('ring area is exact on the whole and right on the small', () => {
  // An octant of the globe is one eighth of the ellipsoid's surface (510,065,621.7 km2).
  const octant = ringArea([[0, 0], [90, 0], [0, 90]]);
  assert.ok(Math.abs(octant / 1e6 - 510065621.7 / 8) / (510065621.7 / 8) < 1e-7);
  // A 0.01 degree cell near Tel Aviv against the product of its sides from the ellipsoid's radii of curvature.
  const lat = 32.08, d = 0.01, rad = Math.PI / 180;
  const a = 6378137, e2 = 0.00669437999014;
  const w = Math.sqrt(1 - e2 * Math.sin(lat * rad) ** 2);
  const expected = ((a * (1 - e2)) / w ** 3) * d * rad * (a / w) * Math.cos(lat * rad) * d * rad;
  const cell = [[34.78, lat - d / 2], [34.78 + d, lat - d / 2], [34.78 + d, lat + d / 2], [34.78, lat + d / 2]];
  assert.ok(Math.abs(ringArea(cell) - expected) / expected < 1e-5);
  // Winding and an explicit closing vertex change nothing.
  assert.ok(Math.abs(ringArea([...cell].reverse()) - ringArea(cell)) < 1e-6);
  assert.ok(Math.abs(ringArea([...cell, cell[0]]) - ringArea(cell)) < 1e-6);
  assert.equal(ringArea([[0, 0], [1, 1]]), 0);
});

test('sampling walks the line at even steps and keeps both ends', () => {
  const line = [[34.7, 32.0], [34.8, 32.0], [34.8, 32.1]];
  const samples = sampleLine(line, 11);
  assert.equal(samples.length, 11);
  assert.deepEqual(samples[0].point, line[0]);
  assert.deepEqual(samples[10].point, line[2]);
  const total = lineLength(line);
  samples.forEach((s, i) => assert.ok(Math.abs(s.along - (total * i) / 10) < 1e-6));
  // Every sample lies on one of the two segments.
  for (const s of samples) assert.ok(Math.abs(s.point[1] - 32.0) < 1e-12 || Math.abs(s.point[0] - 34.8) < 1e-12);
  // A repeated vertex (zero-length segment) does not break it.
  assert.equal(sampleLine([[34.7, 32], [34.7, 32], [34.8, 32]], 3).length, 3);
});

test('distances and areas are written in the units a planner reads', () => {
  assert.equal(formatDistance(842.4), '842 m');
  assert.equal(formatDistance(1234), '1.23 km');
  assert.equal(formatDistance(12440), '12.4 km');
  assert.equal(formatDistance(128300), '128 km');
  assert.equal(formatArea(950), '950 m²');
  assert.equal(formatArea(25000), '25.0 dunam');
  assert.equal(formatArea(2500000), '2,500 dunam (2.50 km²)');
});
