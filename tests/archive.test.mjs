// The archive reader against servers that disagree about the ETag of one file, as GitHub Pages' do.
import assert from 'node:assert/strict';
import test from 'node:test';
import { EtagMismatch } from 'pmtiles';
import { ArchiveSource } from '../src/archive.ts';

function serve(t, etags) {
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (_url, options) => {
    asked.push(options.cache);
    return new Response(new Uint8Array(4), { status: 206, headers: { etag: etags[Math.min(asked.length, etags.length) - 1] } });
  };
  t.after(() => { globalThis.fetch = real; });
  return asked;
}

test('one file under two time stamps is one file', async (t) => {
  serve(t, ['"6b318042-558092f"', '"6b318043-558092f"']);
  const source = new ArchiveSource('https://example.test/a.pmtiles');
  const header = await source.getBytes(0, 4);
  const tile = await source.getBytes(4, 4, undefined, header.etag);
  assert.equal(tile.data.byteLength, 4);
  assert.equal(tile.etag, header.etag);
});

test('a file of another size is refused, and is then read past the browser cache', async (t) => {
  const asked = serve(t, ['"6b318042-558092f"', '"6b400000-5580930"']);
  const source = new ArchiveSource('https://example.test/a.pmtiles');
  const header = await source.getBytes(0, 4);
  await assert.rejects(source.getBytes(4, 4, undefined, header.etag), EtagMismatch);
  await source.getBytes(0, 4);
  assert.equal(asked.at(-1), 'reload');
});

test('an ETag of another form is compared whole', async (t) => {
  serve(t, ['"abc"', '"abd"']);
  const source = new ArchiveSource('https://example.test/a.pmtiles');
  const header = await source.getBytes(0, 4);
  assert.equal(header.etag, '"abc"');
  await assert.rejects(source.getBytes(4, 4, undefined, header.etag), EtagMismatch);
});

test('a server without ETags still answers', async (t) => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(new Uint8Array(4), { status: 206 });
  t.after(() => { globalThis.fetch = real; });
  const source = new ArchiveSource('https://example.test/a.pmtiles');
  assert.equal((await source.getBytes(0, 4)).etag, undefined);
  assert.equal((await source.getBytes(4, 4, undefined, '"1"')).data.byteLength, 4);
});
