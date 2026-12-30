// Run with `npm test`. Checks the whole map style, with buildings and every optional layer added, against the
// MapLibre style specification. No browser is involved, so this is where a wrong expression or property is caught.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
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
  style.layers.splice(at, 0, ...buildingLayers());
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
  const builtTo = { land_cover: 9, water: 12, places: 12, waterways: 12, forest_reserves: 12, sub_basins: 12, roads: 14, trails: 14, landmarks: 12, parks: 12, park_names: 12, road_refs: 12 };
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
  const tier = (properties) => drawnBy(labels, 1, { name: 'Name', subtype: 'locality', country: 'IL', ...properties }, 14);
  assert.deepEqual(tier({ class: 'city', population: 882652 }), ['label-city']);
  assert.deepEqual(tier({ class: 'town', population: 251837 }), ['label-city-mid'], 'Ashdod, a town in OpenStreetMap');
  assert.deepEqual(tier({ class: 'city', population: 66618 }), ['label-city-small']);
  assert.deepEqual(tier({ class: 'city' }), ['label-town'], 'a city of unknown size waits');
  assert.deepEqual(tier({ class: 'town', population: 30000 }), ['label-town']);
  assert.deepEqual(tier({ class: 'village' }), ['label-village']);
  assert.deepEqual(tier({ class: 'city', population: 900000, country: 'SY' }), ['label-city-mid'], 'one tier back');
});

test('a place has the same rank in both languages, and a Hebrew name is enough only in Hebrew', () => {
  const tiers = (lang) => buildStyle(lang).layers.filter((l) => l['source-layer'] === 'places');
  const places = [
    { class: 'city', population: 882652 }, { class: 'town', population: 251837 }, { class: 'city', population: 66618 }, { class: 'city' },
    { class: 'town' }, { class: 'village' }, { class: 'city', population: 900000, country: 'SY' },
  ].map((p) => ({ subtype: 'locality', country: 'IL', name: 'Name', name_he: 'שם', ...p }));
  for (const place of places) assert.deepEqual(drawnBy(tiers('he'), 1, place, 14), drawnBy(tiers('en'), 1, place, 14));
  const hebrewOnly = { subtype: 'locality', class: 'village', name_he: 'שם' };
  assert.deepEqual([drawnBy(tiers('en'), 1, hebrewOnly, 14), drawnBy(tiers('he'), 1, hebrewOnly, 14)], [[], ['label-village']]);
});

test('summits come in by rank, reserves are named and never filled', () => {
  const { layers } = buildStyle('en');
  const at = (sourceLayer, properties, zoom, type = 1) => drawnBy(layers.filter((l) => l['source-layer'] === sourceLayer), type, { name: 'Name', ...properties }, zoom);
  assert.deepEqual([at('landmarks', { rank: 0 }, 8.4), at('landmarks', { rank: 0 }, 8.5)], [[], ['label-landmark']]);
  assert.deepEqual([at('landmarks', { rank: 1 }, 10.9), at('landmarks', { rank: 1 }, 11)], [[], ['label-peak']]);
  assert.deepEqual([at('landmarks', { rank: 2 }, 12.9), at('landmarks', { rank: 2 }, 13)], [[], ['label-peak']]);
  assert.deepEqual([at('park_names', { kind: 'park' }, 12), at('park_names', { kind: 'reserve' }, 12)], [[], ['label-park']]);
  // The pipeline puts city parks alone into this layer (pipeline/10_names.py); nothing else may fill green ground.
  assert.deepEqual(layers.filter((l) => l.type === 'fill' && /park/.test(l['source-layer'])).map((l) => l['source-layer']), ['parks']);
});

test('road casings lie under every road, and the label switch covers every label', () => {
  const { layers } = buildStyle('en');
  const at = (id) => layers.findIndex((l) => l.id === id);
  assert.ok(Math.max(at('roads-minor-casing'), at('roads-major-casing')) < Math.min(at('roads-minor'), at('roads-major')));
  assert.deepEqual(layers.filter((l) => l.type === 'symbol').map((l) => l.id).sort(), [...LABEL_LAYERS].sort());
});
