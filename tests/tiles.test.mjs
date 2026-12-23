// Run with `npm test` (Node 22.18+ strips the TypeScript types from src/tiles.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shareTiles } from '../src/tiles.ts';

/** A loader that counts calls and resolves when told to. */
function fakeLoader() {
  const calls = [];
  const load = (request, abort) =>
    new Promise((resolve, reject) => {
      calls.push({ url: request.url, abort, resolve, reject });
      abort.signal.addEventListener('abort', () => reject(abort.signal.reason));
    });
  return { calls, load };
}
const all = () => true;

test('three sources asking for one tile cause one download, and each gets its own bytes', async () => {
  const { calls, load } = fakeLoader();
  const shared = shareTiles(load, all);
  const asks = [1, 2, 3].map(() => shared({ url: 'pmtiles://a/7/76/52' }, new AbortController()));
  assert.equal(calls.length, 1);
  calls[0].resolve({ data: new Uint8Array([1, 2, 3]), cacheControl: 'max-age=600' });
  const answers = await Promise.all(asks);
  assert.deepEqual([...answers[0].data], [1, 2, 3]);
  assert.equal(answers[0].cacheControl, 'max-age=600');
  // MapLibre transfers the buffer to its worker, so no two callers may share one.
  assert.notEqual(answers[0].data.buffer, answers[1].data.buffer);
  assert.notEqual(answers[1].data.buffer, answers[2].data.buffer);
});

test('an answered tile is reused, and the least recently used one is forgotten first', async () => {
  const { calls, load } = fakeLoader();
  const shared = shareTiles(load, all, 2);
  for (const url of ['a', 'b']) {
    const ask = shared({ url }, new AbortController());
    calls.at(-1).resolve({ data: new Uint8Array([1]) });
    await ask;
  }
  await shared({ url: 'a' }, new AbortController());   // reused, and now the most recent
  assert.equal(calls.length, 2);
  const third = shared({ url: 'c' }, new AbortController());
  calls.at(-1).resolve({ data: new Uint8Array([1]) });
  await third;                                         // capacity 2: 'b' is dropped
  await shared({ url: 'a' }, new AbortController());
  assert.equal(calls.length, 3);
  const again = shared({ url: 'b' }, new AbortController());
  assert.equal(calls.length, 4);
  calls.at(-1).resolve({ data: new Uint8Array([1]) });
  await again;
});

test('one caller leaving does not cancel the download for the others; all leaving does', async () => {
  const { calls, load } = fakeLoader();
  const shared = shareTiles(load, all);
  const first = new AbortController();
  const second = new AbortController();
  const a = shared({ url: 'x' }, first);
  const b = shared({ url: 'x' }, second);
  first.abort();
  await assert.rejects(a);
  assert.equal(calls[0].abort.signal.aborted, false);
  calls[0].resolve({ data: new Uint8Array([9]) });
  assert.deepEqual([...(await b).data], [9]);

  const only = new AbortController();
  const c = shared({ url: 'y' }, only);
  only.abort();
  await assert.rejects(c);
  assert.equal(calls[1].abort.signal.aborted, true);
  // A cancelled download is not remembered: the next ask starts a new one.
  const d = shared({ url: 'y' }, new AbortController());
  assert.equal(calls.length, 3);
  calls[2].resolve({ data: null });
  assert.equal((await d).data, null);
});

test('a failed download is not remembered', async () => {
  const { calls, load } = fakeLoader();
  const shared = shareTiles(load, all);
  const a = shared({ url: 'z' }, new AbortController());
  calls[0].reject(new Error('Bad response code: 503'));
  await assert.rejects(a, /503/);
  const b = shared({ url: 'z' }, new AbortController());
  assert.equal(calls.length, 2);
  calls[1].resolve({ data: new Uint8Array() });
  await b;
});

test('TileJSON requests and other archives pass straight through', async () => {
  const { calls, load } = fakeLoader();
  const shared = shareTiles(load, (url) => url.includes('base.pmtiles'));
  shared({ url: 'pmtiles://buildings.pmtiles/14/1/1' }, new AbortController());
  shared({ url: 'pmtiles://buildings.pmtiles/14/1/1' }, new AbortController());
  shared({ url: 'pmtiles://base.pmtiles', type: 'json' }, new AbortController());
  shared({ url: 'pmtiles://base.pmtiles', type: 'json' }, new AbortController());
  assert.equal(calls.length, 4);
});
