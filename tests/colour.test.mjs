// What the map's colours must keep apart, by calculation (docs/scorecard.md, the sprint). No picture is drawn here.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resetPage } from './helpers/page.mjs';
import { apart, DEFICIENCY } from './helpers/colour.mjs';

resetPage();
const { buildingColor, buildingLayers, buildStyle, HEIGHT_RAMP } = await import('../src/style.ts');

const [, , , ...stops] = buildStyle('en').layers.find((l) => l.id === 'relief-color').paint['color-relief-color'];
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function tint(metres) {
  const i = Math.max(2, stops.findIndex((v, k) => k % 2 === 0 && v >= metres));
  const [low, from, high, to] = stops.slice(i - 2, i + 2);
  const u = Math.min(1, Math.max(0, (metres - low) / (high - low)));
  return rgb(from).map((v, k) => v + (rgb(to)[k] - v) * u);
}
const range = (from, to, step) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

test('the colour distance agrees with colorspacious 1.1.2', () => {
  const near = (value, wanted) => assert.ok(Math.abs(value - wanted) < 0.1, `${value}, not ${wanted}`);
  near(apart(rgb('#dcb29c'), rgb('#dcc4a9'), undefined), 6.14);
  near(apart(rgb('#dcb29c'), rgb('#dcc4a9'), DEFICIENCY.deuteranopia), 4.07);
  near(apart(rgb('#dcb29c'), rgb('#dcc4a9'), DEFICIENCY.protanopia), 5.23);
  near(apart(rgb('#d2aab6'), rgb('#b4d7f0'), undefined), 25.25);
  near(apart(rgb('#d2aab6'), rgb('#b4d7f0'), DEFICIENCY.deuteranopia), 16.49);
  near(apart(rgb('#d2aab6'), rgb('#b4d7f0'), DEFICIENCY.protanopia), 15.15);
  near(apart(rgb('#e8c9b6'), rgb('#262d33'), undefined), 67.20);
  near(apart(rgb('#e8c9b6'), rgb('#262d33'), DEFICIENCY.deuteranopia), 67.38);
  near(apart(rgb('#e8c9b6'), rgb('#262d33'), DEFICIENCY.protanopia), 64.40);
});

test('the rose below sea level is nowhere the ochre of a hill, also for a reader who does not tell red from green', () => {
  for (const [who, matrix] of [['normal', undefined], ...Object.entries(DEFICIENCY)]) {
    for (const low of range(-430, -250, 20)) {
      for (const high of range(100, 2800, 50)) {
        const d = apart(tint(low), tint(high), matrix);
        assert.ok(d >= 5, `${who}: ${low} m and ${high} m are ${d.toFixed(1)} apart`);
      }
    }
  }
});

test('below sea level the tint only darkens on the way down', () => {
  const light = range(-430, 20, 10).map((m) => { const [r, g, b] = tint(m); return 0.2126 * r + 0.7152 * g + 0.0722 * b; });
  for (let i = 1; i < light.length; i++) assert.ok(light[i] >= light[i - 1], `${-430 + i * 10} m`);
});

test('the plain blocks wear plaster, or the height colours of the legend when facades are switched off', () => {
  const used = (facades) => JSON.stringify(buildingColor(facades));
  for (const [, colour] of HEIGHT_RAMP) {
    assert.ok(used(false).includes(colour));
    assert.ok(!used(true).includes(colour), `${colour} would tell a height the legend does not explain`);
  }
  for (const facades of [true, false]) {
    for (const l of buildingLayers(facades).filter((l) => l.type === 'fill-extrusion')) assert.deepEqual(l.paint['fill-extrusion-color'], buildingColor(facades));
  }
});
