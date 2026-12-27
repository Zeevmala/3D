// Quality switch, street sign and Hebrew labels: the rules, and the shipped files they read.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import './helpers/page.mjs';
import { PATH_SECONDS, poseAt } from '../bench/path.mjs';

// Modules that read the page's address or storage as they load.
globalThis.location = { search: '' };
globalThis.document ??= { baseURI: 'https://example.org/3D/' };
globalThis.document.baseURI ??= 'https://example.org/3D/';

const { drawingFor, QUALITIES, smoothEdges, STEPS } = await import('../src/quality.ts');
const { readSettings } = await import('../src/settings.ts');
const { Governor } = await import('../src/closeup/governor.ts');
const { Streets } = await import('../src/streets.ts');
const { LABEL_LAYERS, buildStyle } = await import('../src/style.ts');
const { STREET_BOUNDS } = await import('../src/config.ts');
const { placesToGeoJson } = await import('../src/places-he.ts');
const { prepareIndex } = await import('../src/tools/search-core.ts');
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('quality: the panel offers every choice, high draws every pixel with smooth edges, low less', () => {
  const html = read('../index.html');
  for (const q of QUALITIES) assert.ok(html.includes(`<option value="${q}"`), q);
  assert.equal(drawingFor('high').ratio, Infinity);
  assert.ok(smoothEdges('high', 3) && smoothEdges('auto', 1) && !smoothEdges('auto', 3) && !smoothEdges('low', 1));
  assert.ok(drawingFor('low').shadows < drawingFor('high').shadows && drawingFor('low').ratio <= 1);
  // Each step down asks for no more than the one before, and auto stops at the last.
  for (let i = 1; i < STEPS.length; i++) for (const k of ['ratio', 'shadows', 'detail', 'backdrop']) assert.ok(STEPS[i][k] <= STEPS[i - 1][k]);
  assert.equal(drawingFor('auto', 99), STEPS.at(-1));
});

test('settings: the address wins, and stored text that is not ours is ignored', () => {
  assert.deepEqual(readSettings(null, ''), { quality: 'auto', facades: true });
  assert.deepEqual(readSettings('{"quality":"low","facades":false}', ''), { quality: 'low', facades: false });
  assert.equal(readSettings('{"quality":"low"}', '?quality=high').quality, 'high');
  for (const bad of ['{', '5', 'null', '{"quality":"best"}']) assert.equal(readSettings(bad, '?quality=<b>').quality, 'auto');
});

test('auto steps down for steady slowness, not for one stall', () => {
  const run = (list) => { const g = new Governor(); return list.map((ms) => g.frame(ms)).includes(true); };
  assert.equal(run(Array(40).fill(16)), false);
  assert.equal(run([...Array(20).fill(16), 2500, ...Array(60).fill(16)]), false);
  assert.equal(run(Array(40).fill(50)), true);
  assert.equal(run(Array(8).fill(500)), true, 'a very slow device need not wait for 40 frames');
});

const file = JSON.parse(read('../public/streets-tlv.json'));
const streets = new Streets(file);

test('street sign: the benchmark path passes named streets, each in Hebrew and English', () => {
  const stops = Array.from({ length: PATH_SECONDS + 1 }, (_, t) => poseAt(t)).map(({ lng, lat }) => streets.nearest(lng, lat));
  const named = stops.filter(Boolean);
  // 18 of 21: for three seconds the view is over the Azrieli block, more than 100 m from any named street.
  assert.ok(named.length >= 18, `${named.length} of ${stops.length} stops`);
  for (const s of named) assert.ok(s.hebrew && s.english, JSON.stringify(s));
});

test('street sign: known places, the edge of the data, and calm at a junction', () => {
  assert.deepEqual(streets.nearest(34.77405, 32.0802), { hebrew: 'דיזנגוף', english: 'Dizengoff' });
  assert.equal(streets.nearest(34.74, 32.1), null, 'at sea');
  assert.deepEqual(file.bounds, STREET_BOUNDS);
  assert.ok(file.streets.length > 2500 && /OpenStreetMap/.test(file.attribution));
  // Two crossing streets: the sign keeps the first until the second is clearly nearer.
  const cross = new Streets({ bounds: [34, 32, 35, 33], scale: 100000, streets: [['א', 'A', [0, 100, 200, 0]], ['ב', 'B', [100, 0, 0, 200]]] });
  const at = (x, y, current) => cross.nearest(34 + x / 100000, 32 + y / 100000, 60, current);
  const a = at(90, 100);
  assert.equal(a.english, 'A');
  assert.equal(at(99, 102, a), a);
  assert.equal(at(100, 120, a).english, 'B');
});

test('Hebrew interface: every place label reads the Hebrew name, English stays as it was', () => {
  const labels = (lang) => buildStyle(lang).layers.filter((l) => l.type === 'symbol' && l.id !== 'label-water');
  assert.deepEqual(labels('he').map((l) => l.id).sort(), LABEL_LAYERS.filter((id) => id !== 'label-water').sort());
  for (const l of labels('he')) assert.deepEqual([l.layout['text-field'], l.source], [['get', 'name_he'], 'places-he']);
  for (const l of labels('en')) assert.deepEqual([l.layout['text-field'], l.source], [['get', 'name'], 'base12']);
  const { features } = placesToGeoJson(prepareIndex(JSON.parse(read('../public/search-index.json'))).places);
  assert.ok(features.every((f) => f.properties.name_he));
  assert.ok(features.filter((f) => /[א-ת]/.test(f.properties.name_he)).length > features.length / 2);
  console.log(`# Hebrew names: ${features.filter((f) => /[א-ת]/.test(f.properties.name_he)).length} of ${features.length} places`);
});
