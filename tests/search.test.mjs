// Run with `npm test`. Place search: name folding in Hebrew and English, ranking, and the shipped index file.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { KIND_ZOOM, normalize, prepareIndex, searchPlaces } from '../src/tools/search-core.ts';

const SAMPLE = {
  version: 1,
  attribution: 'test',
  places: [
    ['ירושלים', 'Jerusalem', 35.2137, 31.7683, 0],
    ['תל אביב-יפו', 'Tel Aviv-Yafo', 34.7818, 32.0853, 0],
    ['באר שבע', "Be'er Sheva", 34.7913, 31.2518, 0],
    ['תל מונד', 'Tel Mond', 34.9183, 32.2553, 1],
    ['קריית שמונה', 'Kiryat Shmona', 35.5697, 33.2075, 1],
    ['', 'Aqaba', 35.0063, 29.5321, 0],
    ['מצפה רמון', '', 34.8014, 30.6095, 2],
    ['נווה צדק', 'Neve Tzedek', 34.7655, 32.0615, 4],
  ],
};
const index = prepareIndex(SAMPLE);
const names = (query, limit) => searchPlaces(index, query, limit).map((hit) => hit.place[1] || hit.place[0]);

test('names fold the way people type them', () => {
  assert.equal(normalize("Be'er  Sheva"), 'beer sheva');
  assert.equal(normalize('Tel Aviv-Yafo'), 'tel aviv yafo');
  assert.equal(normalize('תל־אביב'), 'תל אביב');           // maqaf
  assert.equal(normalize('יְרוּשָׁלַיִם'), 'ירושלים');        // vowel points
  assert.equal(normalize('ת״א'), 'תא');                    // gershayim
  assert.equal(normalize('Ẕefat'), 'zefat');
  assert.equal(normalize('  '), '');
});

test('Hebrew and English both find the place', () => {
  assert.deepEqual(names('ירושלים'), ['Jerusalem']);
  assert.deepEqual(names('jerus'), ['Jerusalem']);
  assert.deepEqual(names('BEER SHEVA'), ["Be'er Sheva"]);
  assert.deepEqual(names('באר'), ["Be'er Sheva"]);
  assert.deepEqual(names('מצפה'), ['מצפה רמון']);
  assert.equal(searchPlaces(index, 'ירושלים')[0].hebrew, true);
  assert.equal(searchPlaces(index, 'jeru')[0].hebrew, false);
});

test('a better kind of match comes first, then the more prominent place', () => {
  // Both start with "tel": index order (prominence) decides.
  assert.deepEqual(names('tel'), ['Tel Aviv-Yafo', 'Tel Mond']);
  // "yafo" starts a later word of one name only.
  assert.deepEqual(names('yafo'), ['Tel Aviv-Yafo']);
  // A whole-name match beats a prefix match of a more prominent place.
  const withExact = prepareIndex({ ...SAMPLE, places: [...SAMPLE.places, ['תל', 'Tel', 35, 32, 3]] });
  assert.equal(searchPlaces(withExact, 'tel')[0].place[1], 'Tel');
  // Inside-a-word matches need three letters.
  assert.deepEqual(names('ru'), []);
  assert.deepEqual(names('rus'), ['Jerusalem']);
  assert.deepEqual(names(''), []);
  assert.equal(names('e', 2).length, 0);
  assert.equal(names('t', 1).length, 1);
});

test('a malformed index entry is dropped, and a file without a list is an error', () => {
  const messy = prepareIndex({ places: [['a', 'A', 35, 32, 0], ['b', 'B', 'x', 32, 0], ['c', 'C', 35, 32, 9], null, ['d', 5, 35, 32, 0], ['e', 'E', 500, 32, 0]] });
  assert.equal(messy.places.length, 1);
  assert.throws(() => prepareIndex({}));
  assert.throws(() => prepareIndex(null));
});

// The index the site ships. Built by pipeline/08_search_index.py and committed, so it deploys with the code that reads it.
const INDEX_FILE = 'public/search-index.json';
test('the shipped index is well-formed, covers the country in both languages, and stays small', { skip: !existsSync(INDEX_FILE) }, () => {
  const file = JSON.parse(readFileSync(INDEX_FILE, 'utf8'));
  assert.equal(file.version, 1);
  assert.ok(file.attribution.length > 0);
  const shipped = prepareIndex(file);
  assert.equal(shipped.places.length, file.places.length, 'every entry is well-formed');
  assert.ok(shipped.places.length > 1000);
  // Inside the map's widest bounds (pipeline WIDE_BBOX).
  for (const [, , lng, lat, kind] of shipped.places) {
    assert.ok(lng >= 29.5 && lng <= 40.6 && lat >= 26.8 && lat <= 35.8);
    assert.ok(kind < KIND_ZOOM.length);
  }
  const first = (query) => searchPlaces(shipped, query)[0]?.place;
  for (const [query, lng, lat] of [['ירושלים', 35.21, 31.77], ['Jerusalem', 35.21, 31.77], ['תל אביב', 34.78, 32.08], ['Tel Aviv', 34.78, 32.08], ['חיפה', 34.99, 32.8], ['Eilat', 34.95, 29.56], ['באר שבע', 34.79, 31.25]]) {
    const place = first(query);
    assert.ok(place, `${query}: no result`);
    assert.ok(Math.abs(place[2] - lng) < 0.1 && Math.abs(place[3] - lat) < 0.1, `${query}: first result is ${place[0]} / ${place[1]} at ${place[2]}, ${place[3]}`);
  }
  // Loaded on first use, but still a download on a phone.
  assert.ok(statSync(INDEX_FILE).size < 600_000);
});
