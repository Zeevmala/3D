// Run with `npm test`. Sun positions are checked against the astral library (Python), which was run once to make this table.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './helpers/page.mjs';
import { dateToLocalTime, dimRelief, localTimeToDate, readLighting, sunLighting, sunPosition } from '../src/tools/sun.ts';

globalThis.document ??= {};
globalThis.document.baseURI ??= 'https://example.org/3D/';
const { DEFAULT_LIGHT } = await import('../src/style.ts');

// instant (UTC), longitude, latitude, azimuth, altitude without refraction
const REFERENCE = [
  ['2026-06-21T09:40:00Z', 34.7818, 32.0853, 175.924, 81.333],   // Tel Aviv, close to solar noon on the June solstice
  ['2026-06-21T03:00:00Z', 34.7818, 32.0853, 64.654, 3.874],     // just after sunrise
  ['2026-06-21T16:30:00Z', 34.7818, 32.0853, 295.937, 2.987],    // just before sunset
  ['2026-12-21T09:38:00Z', 34.7818, 32.0853, 179.749, 34.477],   // solar noon on the December solstice
  ['2026-12-21T05:30:00Z', 35.2137, 31.7683, 125.027, 9.181],    // Jerusalem, winter morning
  ['2026-03-20T12:00:00Z', 34.95, 29.56, 232.83, 46.75],         // Eilat, equinox afternoon
  ['2026-09-23T14:00:00Z', 35.77, 33.33, 257.096, 18.37],        // Hermon, equinox late afternoon
  ['2026-12-21T20:00:00Z', 34.7818, 32.0853, 285.34, -66.501],   // night
];

test('sun position agrees with an independent implementation to 0.05 degrees', () => {
  for (const [iso, lng, lat, azimuth, altitude] of REFERENCE) {
    const sun = sunPosition(new Date(iso), lng, lat);
    assert.ok(Math.abs(sun.azimuth - azimuth) < 0.05, `${iso} azimuth ${sun.azimuth} vs ${azimuth}`);
    assert.ok(Math.abs(sun.altitude - altitude) < 0.05, `${iso} altitude ${sun.altitude} vs ${altitude}`);
  }
});

test('noon altitude at the solstice is 90 - latitude + obliquity', () => {
  const sun = sunPosition(new Date('2026-06-21T09:40:00Z'), 34.7818, 32.0853);
  assert.ok(Math.abs(sun.altitude - (90 - 32.0853 + 23.44)) < 0.1);
});

test('Israel wall time converts both ways, in winter and in summer time', () => {
  // Winter: UTC+2. Summer time: UTC+3.
  assert.equal(localTimeToDate('2026-12-21T12:00').toISOString(), '2026-12-21T10:00:00.000Z');
  assert.equal(localTimeToDate('2026-06-21T12:40').toISOString(), '2026-06-21T09:40:00.000Z');
  assert.equal(dateToLocalTime(new Date('2026-06-21T09:40:00Z')), '2026-06-21T12:40');
  assert.equal(dateToLocalTime(new Date('2026-12-21T22:30:00Z')), '2026-12-22T00:30');
  for (const text of ['2026-01-01T00:00', '2026-07-15T23:50', '2026-10-25T03:10']) {
    assert.equal(dateToLocalTime(localTimeToDate(text)), text);
  }
});

test('text that is not a time is refused', () => {
  for (const bad of ['', 'now', '2026-06-21', '2026-13-01T10:00', '2026-06-21T24:00', '2026-06-21T10:60', '2026-06-21T10:00:00', '<script>']) {
    assert.equal(localTimeToDate(bad), null, bad);
  }
});

test('lighting follows the sun by day and only dims at night', () => {
  const noon = sunLighting({ azimuth: 175.924, altitude: 81.333 });
  assert.deepEqual(noon.lightPosition, [1.5, 175.9, 8.7]);
  assert.equal(noon.lightIntensity, 0.5);
  const night = sunLighting({ azimuth: 285.34, altitude: -66.5 });
  assert.ok(night.lightIntensity < noon.lightIntensity);
  assert.equal(noon.reliefStrength, 1);
  assert.ok(night.reliefStrength < noon.reliefStrength);
  // The light never comes from below the ground.
  assert.ok(night.lightPosition[2] <= 90 && night.lightPosition[2] >= 0);
});

test('dimming the relief scales a plain strength, and every value of a zoom ramp but none of its zooms', () => {
  assert.equal(dimRelief(0.5, 0.5), 0.25);
  assert.deepEqual(dimRelief(['interpolate', ['linear'], ['zoom'], 5, 0.5, 14, 0.25], 0.5), ['interpolate', ['linear'], ['zoom'], 5, 0.25, 14, 0.125]);
});

test('with no sun time set, every building is lit by one real afternoon sun, whichever tier draws it', () => {
  const { azimuth, altitude } = readLighting(DEFAULT_LIGHT.position, DEFAULT_LIGHT.intensity);
  for (const [name, lng, lat] of [['Tel Aviv', 34.79, 32.07], ['Hermon', 35.77, 33.33], ['Eilat', 34.94, 29.55]]) {
    const sun = sunPosition(new Date('2026-09-22T12:30:00Z'), lng, lat);
    assert.ok(Math.abs(sun.azimuth - azimuth) < 2.5 && Math.abs(sun.altitude - altitude) < 2.5, name);
  }
});
