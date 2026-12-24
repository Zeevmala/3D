// Run with `npm test`. Checks the whole map style, with buildings and every optional layer added, against the
// MapLibre style specification. No browser is involved, so this is where a wrong expression or property is caught.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';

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

const { buildStyle, buildingLayers, buildingsSource, FIRST_LABEL_LAYER } = await import('../src/style.ts');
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
