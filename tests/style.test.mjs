// Run with `npm test`. Checks the whole map style, with buildings and every optional layer added, against the
// MapLibre style specification. No browser is involved, so this is where a wrong expression or property is caught.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { featureFilter, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';

// The app's modules import each other without a file extension (Vite resolves that); Node needs it spelled out.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.startsWith('.')) return nextResolve(`${specifier}.ts`, context);
      throw error;
    }
  },
});
// config.ts reads the page address to find the data folder.
globalThis.document = { baseURI: 'https://example.org/3D/' };

const { buildStyle, buildingLayers, buildingsSource, FIRST_LABEL_LAYER, LABEL_LAYERS } = await import('../src/style.ts');
const { OVERLAYS } = await import('../src/overlays.ts');
const { BASE_TILES } = await import('../src/config.ts');

/** The style as it stands once buildings are loaded and every overlay is switched on. */
function fullStyle(lang) {
  const style = buildStyle(lang);
  style.sources.buildings = buildingsSource();
  const at = style.layers.findIndex((layer) => layer.id === FIRST_LABEL_LAYER);
  style.layers.splice(at, 0, ...buildingLayers(true));
  for (const overlay of OVERLAYS) {
    style.sources[`overlay-${overlay.id}`] = { type: 'vector', tiles: [BASE_TILES], minzoom: overlay.minzoom, maxzoom: overlay.maxzoom };
    style.layers.push(...overlay.layers);
  }
  return style;
}

test('the full style is valid MapLibre style JSON', () => {
  for (const lang of ['en', 'he']) assert.deepEqual(validateStyleMin(fullStyle(lang)).map((e) => e.message), []);
});

test('every layer reads a source that exists, and base layers stop where their data stops', () => {
  const style = fullStyle();
  for (const layer of style.layers) {
    if (layer.type !== 'background') assert.ok(style.sources[layer.source], `${layer.id}: unknown source ${layer.source}`);
  }
  // Layer inside base.pmtiles -> deepest zoom the pipeline builds it to (pipeline/07_build_tiles.sh).
  const builtTo = { land_cover: 9, water: 12, places: 12, waterways: 12, forest_reserves: 12, sub_basins: 12, roads: 14, trails: 14 };
  for (const layer of style.layers) {
    const source = style.sources[layer.source];
    if (!source?.tiles?.includes(BASE_TILES)) continue;
    assert.equal(source.maxzoom, builtTo[layer['source-layer']], `${layer.id} reads ${layer['source-layer']} through a source with the wrong maxzoom`);
  }
});

test('layer ids are unique and every overlay draws below something that exists', () => {
  const style = fullStyle();
  const ids = style.layers.map((layer) => layer.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const overlay of OVERLAYS) assert.ok(overlay.below.some((id) => ids.includes(id)), `${overlay.id}: none of ${overlay.below} exists`);
});

/** Which of these layers draw a feature, by their filters. type: 1 point, 2 line, 3 polygon. */
const drawnBy = (layers, type, properties, zoom) =>
  layers.filter((l) => zoom >= (l.minzoom ?? 0) && featureFilter(l.filter, 'filter').filter({ zoom }, { type, properties, geometry: [] })).map((l) => l.id);

test('a river or canal centre-line is never filled as if it were a lake', () => {
  const water = buildStyle('en').layers.filter((l) => l['source-layer'] === 'water');
  const fills = water.filter((l) => l.type === 'fill');
  assert.ok(fills.length);
  for (const subtype of ['river', 'canal', 'stream']) {
    assert.deepEqual(drawnBy(fills, 2, { subtype }, 12), []);
    assert.deepEqual(drawnBy(fills, 3, { subtype }, 12), ['water'], 'its banks, a polygon, still are');
  }
  assert.deepEqual(drawnBy(water, 2, { subtype: 'river' }, 6), ['rivers']);
});

test('a place is named once, in the tier its population gives it', () => {
  const labels = buildStyle('en').layers.filter((l) => l['source-layer'] === 'places');
  const tier = (properties) => drawnBy(labels, 1, { subtype: 'locality', country: 'IL', ...properties }, 14);
  assert.deepEqual(tier({ class: 'city', population: 882652 }), ['label-city']);
  assert.deepEqual(tier({ class: 'town', population: 251837 }), ['label-city-mid'], 'Ashdod, a town in OpenStreetMap');
  assert.deepEqual(tier({ class: 'city', population: 66618 }), ['label-city-small']);
  assert.deepEqual(tier({ class: 'city' }), ['label-town'], 'a city of unknown size waits');
  assert.deepEqual(tier({ class: 'town', population: 30000 }), ['label-town']);
  assert.deepEqual(tier({ class: 'village' }), ['label-village']);
  assert.deepEqual(tier({ class: 'city', population: 900000, country: 'SY' }), ['label-city-mid'], 'one tier back');
});

test('Hebrew tiers: every place has one, and the ranks they are cut at still mean what they did', () => {
  const places = JSON.parse(readFileSync(new URL('../public/search-index.json', import.meta.url), 'utf8')).places;
  // style.ts cuts the tiers by position in this file. If a rebuilt index moves these, move the cuts.
  assert.deepEqual([0, 3, 4, 10, 14, 21, 4639].map((i) => places[i][1]), ['Amman', 'Tel-Aviv', 'Irbid', 'Eilat', 'Sakib', 'Tubas', 'Cairo']);
  const labels = buildStyle('he').layers.filter((l) => l.source === 'places-he');
  const wrong = places.filter(([, , , , kind], rank) => drawnBy(labels, 1, { kind, rank }, 14).length !== 1);
  assert.deepEqual(wrong, []);
});

test('road casings lie under every road, and the label switch covers every label', () => {
  const { layers } = buildStyle('en');
  const at = (id) => layers.findIndex((l) => l.id === id);
  assert.ok(Math.max(at('roads-minor-casing'), at('roads-major-casing')) < Math.min(at('roads-minor'), at('roads-major')));
  assert.deepEqual(layers.filter((l) => l.type === 'symbol').map((l) => l.id).sort(), [...LABEL_LAYERS].sort());
});
