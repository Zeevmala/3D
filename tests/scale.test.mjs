// Run with `npm test` (Node 22.18+ strips the TypeScript types from src/scale.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { metresPerPixel, roundDistance, scaleBar } from '../src/scale.ts';

test('ground resolution matches the Web Mercator formula', () => {
  // Zoom 0, equator: one 512 px tile spans the equator (2 * pi * 6378137 m).
  assert.ok(Math.abs(metresPerPixel(0, 0) - 78271.517) < 0.01);
  // Each zoom level halves it; latitude scales it by cos(lat).
  assert.ok(Math.abs(metresPerPixel(1, 0) - 78271.517 / 2) < 0.01);
  assert.ok(Math.abs(metresPerPixel(0, 60) - 78271.517 / 2) < 0.01);
});

test('round distances are 1, 2, 3 or 5 times a power of ten', () => {
  assert.equal(roundDistance(1), 1);
  assert.equal(roundDistance(2.9), 2);
  assert.equal(roundDistance(4.99), 3);
  assert.equal(roundDistance(87), 50);
  assert.equal(roundDistance(1000), 1000);
  assert.equal(roundDistance(0.42), 0.3);
});

test('the bar fits its maximum width and switches to km', () => {
  // Tel Aviv at zoom 14: about 4.05 m per pixel, so 100 px is about 405 m and the bar shows 300 m.
  const tlv = scaleBar(metresPerPixel(14, 32.07), 100);
  assert.equal(tlv.label, '300 m');
  assert.equal(tlv.width, 74);
  // National view at zoom 7: about 520 m per pixel.
  const country = scaleBar(metresPerPixel(7, 31.4), 100);
  assert.match(country.label, / km$/);
  assert.ok(country.width <= 100);
});

test('the bar can be written in Hebrew units', () => {
  assert.match(scaleBar(metresPerPixel(7, 31.4), 100, ['מ׳', 'ק״מ']).label, /^\d+ ק״מ$/);
});
