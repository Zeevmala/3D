// Run with `npm test`. What click-for-info says about a feature. The inputs are tile attributes: other people's data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './helpers/page.mjs';

const { buildingFacts, describeFeature, describeFeatures, INFO_LAYERS } = await import('../src/tools/info-core.ts');

test('each kind of feature gets its line', () => {
  assert.deepEqual(describeFeature('roads-major', { kind: 'road', class: 'motorway' }), { label: 'road', value: 'motorway' });
  assert.deepEqual(describeFeature('roads-minor', { class: 'living_street' }), { label: 'road', value: 'living street' });
  assert.deepEqual(describeFeature('waterways', { subtype: 'stream', intermittent: true }), { label: 'waterway', value: 'stream', note: 'seasonal' });
  assert.deepEqual(describeFeature('waterways', { subtype: 'river' }), { label: 'waterway', value: 'river' });
  assert.deepEqual(describeFeature('trails', { name: 'Israel National Trail', colour: 'orange', offset: 0 }), { label: 'trail', value: 'Israel National Trail, orange' });
  assert.deepEqual(describeFeature('forest-reserves', { name: 'יער בן שמן', number: 12 }), { label: 'forestReserve', value: 'יער בן שמן, 12' });
  assert.deepEqual(describeFeature('sub-basins-area', { stream: 'נחל שורק', basin: 'שורק' }), { label: 'subBasin', value: 'נחל שורק, שורק' });
  assert.deepEqual(describeFeature('label-city', { name: 'Haifa' }), { label: 'place', value: 'Haifa' });
  assert.deepEqual(describeFeature('bike-tracks', {}), { label: 'bikeTrack', value: '' });
  assert.equal(describeFeature('label-town', {}), null);
  for (const id of ['label-city-mid', 'label-city-small', 'label-village']) assert.deepEqual(describeFeature(id, { name: 'Ashdod' }), { label: 'place', value: 'Ashdod' });
  assert.deepEqual(describeFeature('rivers', { subtype: 'river' }), { label: 'waterway', value: 'river' });
  assert.equal(describeFeature('land-cover', {}), null);
  assert.equal(describeFeature('hillshade', {}), null);
  // Every layer the tool queries is one it can describe.
  for (const id of INFO_LAYERS) assert.notEqual(describeFeature(id, { name: 'x', subtype: 'x', class: 'x' }), null, id);
});

test('values that are not text or numbers are ignored, not printed', () => {
  assert.deepEqual(describeFeature('roads-major', { class: { toString: () => '<img>' } }), { label: 'road', value: '' });
  assert.deepEqual(describeFeature('trails', { name: ['a'], colour: null }), { label: 'trail', value: '' });
});

test('a stack of features gives each distinct line once, up to the limit', () => {
  const features = [
    { layerId: 'roads-major', properties: { class: 'primary' } },
    { layerId: 'roads-major', properties: { class: 'primary' } },   // the same road, cut by a tile edge
    { layerId: 'land-cover', properties: { subtype: 'forest' } },
    { layerId: 'unknown-layer', properties: {} },
    { layerId: 'water', properties: { subtype: 'lake' } },
  ];
  assert.deepEqual(describeFeatures(features).map((l) => `${l.label}:${l.value}`), ['road:primary', 'landCover:forest', 'water:lake']);
  assert.equal(describeFeatures(features, 2).length, 2);
});

test('the building card reports the fused height and where it came from', () => {
  assert.deepEqual(buildingFacts({ name: 'Azrieli Sarona', height: 238.5, num_floors: 61, height_source: 'osm', height_error: 23.9 }, 3.2, 9), {
    name: 'Azrieli Sarona', heightMetres: 238.5, floors: 61, source: 'sourceOsm', errorMetres: 23.9,
  });
  assert.equal(buildingFacts({ height: 31, height_source: 'tlv-513-2019', height_error: 1 }, 3.2, 9).source, 'sourceTlv');
  // Data built before the fusion step: a floor count only.
  const floorsOnly = buildingFacts({ num_floors: 4 }, 3.2, 9);
  assert.equal(floorsOnly.heightMetres, 12.8);
  assert.equal(floorsOnly.source, 'sourceFloors');
  // Nothing known: the default height, said to be a default, with no error figure.
  assert.deepEqual(buildingFacts({ height_error: 3 }, 3.2, 9), { name: '', heightMetres: 9, floors: null, source: 'sourceDefault', errorMetres: null });
  // Tile attributes arrive as strings as often as numbers.
  assert.equal(buildingFacts({ height: '17.5' }, 3.2, 9).heightMetres, 17.5);
  assert.equal(buildingFacts({ height: 'tall' }, 3.2, 9).source, 'sourceDefault');
});

test('in Hebrew the data\'s own terms are translated, and one without a translation is left out', () => {
  // Every class the tiles hold today (public/data, 28 December 2026).
  const classes = {
    'roads-minor': ['class', 'motorway trunk primary secondary tertiary residential living_street unclassified service pedestrian'],
    water: ['subtype', 'ocean lake pond reservoir river stream canal spring human_made'],
    'land-cover': ['subtype', 'barren urban crop forest grass shrub wetland mangrove'],
  };
  for (const [layer, [property, words]] of Object.entries(classes)) {
    for (const word of words.split(' ')) assert.match(describeFeature(layer, { [property]: word }, 'he').value, /^[\u05d0-\u05ea ]+$/, `${layer} ${word}`);
  }
  assert.equal(describeFeature('roads-minor', { class: 'bridleway' }, 'he').value, '');
  assert.deepEqual(describeFeatures([{ layerId: 'water', properties: { subtype: 'lake' } }], 6, 'he'), [{ label: 'water', value: 'אגם' }]);
});

test('a trail mark is named by its colour, not by the colour\'s code', () => {
  assert.equal(describeFeature('trails', { name: 'שביל ישראל', colour: '#f08a00' }).value, 'שביל ישראל, orange');
  assert.equal(describeFeature('trails', { colour: '#cc0000' }, 'he').value, 'אדום');
});
