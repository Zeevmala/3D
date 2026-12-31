// Run with `npm test`. Checks the whole map style, with buildings and every optional layer added, against the
// MapLibre style specification. No browser is involved, so this is where a wrong expression or property is caught.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createExpression, featureFilter, latest, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';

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
// i18n.ts reads the language from it.
globalThis.location = { search: '' };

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
    style.sources[`overlay-${overlay.id}`] = { type: 'vector', tiles: [overlay.tiles ?? BASE_TILES], minzoom: overlay.minzoom, maxzoom: overlay.maxzoom };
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

test('an overlay reads base.pmtiles or an archive of its own, and says which', () => {
  for (const overlay of OVERLAYS) assert.equal(!!overlay.tiles, !overlay.sourceLayer, overlay.id);
  const streams = OVERLAYS.find((o) => o.id === 'streams');
  assert.match(streams.tiles, /^pmtiles:\/\/.*\/data\/streams\/streams\.pmtiles/);
  // Layers and first zooms as pipeline/09_streams.py writes them.
  assert.deepEqual([...new Set(streams.layers.map((l) => l['source-layer']).filter(Boolean))].sort(), ['names', 'osm', 'rivers', 'streams']);
  assert.match(streams.attribution, /produced using Copernicus WorldDEM-30 ©/);
});

/** What a layer's line width or opacity comes to for a feature at a zoom. */
const paintAt = (layer, name, zoom, properties) => {
  const made = createExpression(layer.paint[name], latest.paint_line[name]);
  assert.equal(made.result, 'success', `${layer.id} ${name}`);
  return made.value.evaluate({ zoom }, { type: 2, properties });
};

test('streams are drawn in tiers: a larger one is never thinner, and a tier comes in from nothing', () => {
  const layer = OVERLAYS.find((o) => o.id === 'streams').layers.find((l) => l.id === 'streams');
  for (let zoom = 5; zoom <= 18; zoom++) {
    const widths = [1, 2, 3, 4, 5].map((order) => paintAt(layer, 'line-width', zoom, { order }));
    assert.deepEqual(widths, [...widths].sort((a, b) => a - b), `zoom ${zoom}`);
  }
  // The first zoom of each order's tiles (ORDER_MINZOOM in the pipeline), and one step on.
  for (const [order, first] of [[1, 11], [2, 10], [3, 8], [4, 6]]) {
    assert.ok(paintAt(layer, 'line-opacity', first, { order }) === 0, `order ${order} pops up at ${first}`);
    assert.ok(paintAt(layer, 'line-opacity', first + 1, { order }) > 0.7, `order ${order} at ${first + 1}`);
  }
});

test('trails and rail follow the same rule, and rail is as it was in the fixed views', () => {
  const trails = OVERLAYS.find((o) => o.id === 'trails').layers.filter((l) => l.type === 'line');
  assert.ok(trails.length);
  for (const layer of trails) for (const zoom of [8, 12, 14, 17]) assert.ok(paintAt(layer, 'line-width', zoom, { major: true }) > paintAt(layer, 'line-width', zoom, {}), `${layer.id} at ${zoom}`);
  const rail = buildStyle('en').layers.find((l) => l.id === 'rail');
  const width = (zoom, kind) => paintAt(rail, 'line-width', zoom, { class: kind });
  assert.ok(width(17, 'standard_gauge') > width(17, 'light_rail'));
  assert.equal(width(15.8, 'standard_gauge'), width(15.8, 'light_rail'));
});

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
