// Run with `npm test`. The share link's query string: what it writes, what it accepts, what it leaves alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { embedSnippet, hasViewState, parseViewState, writeViewState } from '../src/tools/viewstate.ts';

const empty = { layers: null, sun: null, year: null, embed: false, bare: false, explore: false };

test('a plain address carries no view state', () => {
  assert.deepEqual(parseViewState(''), empty);
  assert.deepEqual(parseViewState('?lang=he'), empty);
  assert.equal(hasViewState('?lang=he'), false);
  assert.equal(hasViewState(''), false);
  assert.equal(writeViewState('', empty), '');
});

test('a view survives the round trip', () => {
  const state = { layers: ['buildings', 'bike', 'trails'], sun: '2026-06-21T14:30', year: 2024, embed: true, bare: true, explore: true };
  const query = writeViewState('?lang=he', state);
  assert.equal(query, '?lang=he&layers=buildings,trails,bike&sun=2026-06-21T14:30&year=2024&embed=1&mode=explore&ui=0');
  assert.equal(hasViewState(query), true);
  assert.deepEqual(parseViewState(query), { ...state, layers: ['buildings', 'trails', 'bike'] });
});

test('default layers are left out, and no layers at all is written as an empty list', () => {
  assert.equal(writeViewState('', { ...empty, layers: ['labels', 'buildings'] }), '');
  assert.equal(writeViewState('', { ...empty, layers: [] }), '?layers=');
  assert.deepEqual(parseViewState('?layers=').layers, []);
});

test('writing replaces its own parameters and keeps the others', () => {
  const query = writeViewState('?layers=bike&sun=2020-01-01T00:00&lang=he&utm=x', { ...empty, layers: ['labels'] });
  assert.equal(query, '?lang=he&utm=x&layers=labels');
});

test('anything it did not write itself is dropped', () => {
  const state = parseViewState('?layers=bike,<script>,nope,bike&sun=javascript:alert(1)&year=99999&embed=yes');
  assert.deepEqual(state, { layers: ['bike'], sun: null, year: null, embed: false, bare: false, explore: false });
  assert.equal(parseViewState('?year=2024.5').year, null);
  assert.equal(parseViewState('?year=').year, null);
  assert.equal(writeViewState('', { ...empty, sun: '"><img>' }), '');
});

test('the embed snippet cannot be broken out of', () => {
  const html = embedSnippet('https://example.org/3D/?embed=1&layers=bike#12/32/34.8/0/60', 'Israel "in" 3D');
  assert.ok(html.startsWith('<iframe src="https://example.org/3D/?embed=1&#38;layers=bike#12/32/34.8/0/60"'));
  assert.ok(html.includes('title="Israel &#34;in&#34; 3D"'));
});
