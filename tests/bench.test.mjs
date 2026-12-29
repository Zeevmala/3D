// The benchmark's own arithmetic, and that its server counts and refuses what it should.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { KEYFRAMES, PATH_SECONDS, poseAt } from '../bench/path.mjs';
import { startServer } from '../bench/server.mjs';
import { breaches, buildingTone, changedShare, deltaE, frameStats, labOf, latinWords, pictureDifference, pictureProblems, pictureStats } from '../bench/stats.mjs';

test('the camera path passes through its keyframes, stops at both ends, and turns the short way', () => {
  for (const k of KEYFRAMES) {
    const p = poseAt(k.t);
    for (const name of ['lng', 'lat', 'zoom', 'pitch']) assert.ok(Math.abs(p[name] - k[name]) < 1e-9, `${name} at ${k.t} s`);
    assert.ok(Math.abs((((p.bearing - k.bearing) % 360) + 360) % 360) < 1e-9);
  }
  assert.deepEqual(poseAt(-5), poseAt(0));
  assert.deepEqual(poseAt(PATH_SECONDS + 5), poseAt(PATH_SECONDS));
  for (let t = 0; t < PATH_SECONDS; t += 0.05) assert.ok(Math.abs(poseAt(t + 0.05).bearing - poseAt(t).bearing) < 4, `spins at ${t} s`);
});

test('a stall counts against the frame rate and shows in the long-frame share', () => {
  const steady = frameStats(Array(60).fill(1000 / 60));
  assert.equal(steady.fps, 60);
  assert.equal(steady.longFrameShare, 0);
  const stalled = frameStats([...Array(60).fill(1000 / 60), 1000]);
  assert.equal(stalled.fps, 30.5);
  assert.equal(stalled.longFrameShare, 0.5);
  assert.equal(stalled.medianMs, 16.7);
  assert.equal(stalled.worstMs, 1000);
  assert.equal(frameStats([]), null);
});

test('a one-colour picture is told from a drawn one', () => {
  const blank = new Uint8Array(4000).fill(255);
  assert.deepEqual(pictureStats(blank), { opaqueShare: 1, colours: 1, dominantShare: 1 });
  const drawn = Uint8Array.from({ length: 4000 }, (_, i) => (i % 4 === 3 ? 255 : (Math.floor(i / 4) * 37) % 256));
  assert.ok(pictureStats(drawn).colours > 10);
  assert.equal(changedShare(blank, blank), 0);
  assert.ok(changedShare(blank, drawn) > 0.8);
});

test('two pictures differ when a tint moves by more than rounding, however quiet it is', () => {
  const picture = (...greys) => Uint8Array.from(greys.flatMap((g) => [g, g, g, 255]));
  assert.deepEqual(pictureDifference(picture(200, 90), picture(200, 90)), { movedShare: 0, worst: 0 });
  assert.deepEqual(pictureDifference(picture(200, 90), picture(201, 87)), { movedShare: 0, worst: 3 });
  assert.deepEqual(pictureDifference(picture(200, 90), picture(200, 84)), { movedShare: 0.5, worst: 6 });
  assert.deepEqual(pictureDifference(picture(200, 90), picture(200)), { movedShare: 1, worst: 255 }, 'another size');
});

test('a view may change only when this change says so, and must then change', () => {
  const moved = { country: 0, telaviv: 0.3, masada: 0.0001 };
  assert.deepEqual(pictureProblems(moved, { telaviv: 'lighter shadows' }, {}), []);
  assert.match(pictureProblems(moved, {}, {})[0], /^telaviv .*30/);
  // A reason that was already there when the branch left belongs to an older change.
  assert.match(pictureProblems(moved, { telaviv: 'lighter shadows' }, { telaviv: 'lighter shadows' })[0], /^telaviv/);
  assert.match(pictureProblems(moved, { telaviv: 'x', masada: 'clearer cliffs' }, {})[0], /^masada .*not/);
  assert.match(pictureProblems(moved, { telaviv: 'x', haifa: 'y' }, {})[0], /^haifa/);
  assert.match(pictureProblems({ country: null }, {}, {})[0], /^country/);
});

test('the brightness of the buildings counts only the pixels they cover', () => {
  const picture = (...greys) => Uint8Array.from(greys.flatMap((g) => [g, g, g, 255]));
  const ground = picture(200, 200, 200, 200, 200);
  assert.deepEqual(buildingTone(picture(200, 20, 120, 150, 30), ground), { buildingLight: 120, nearBlackShare: 0.5 });
  assert.deepEqual(buildingTone(ground, ground), {});
});

test('a broken limit is reported, and so is a number that is missing', () => {
  const limits = { requests: { max: 10 }, colours: { min: 5 }, mb: { max: 1 } };
  assert.deepEqual(breaches({ requests: 10, colours: 5, mb: 1 }, limits), []);
  assert.equal(breaches({ requests: 11, colours: 4 }, limits).length, 3);
});

test('the server counts sent bytes, answers ranges, and stays inside its folders', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-'));
  for (const d of ['dist', 'data']) mkdirSync(join(root, d));
  writeFileSync(join(root, 'dist', 'index.html'), '<html><head></head></html>');
  writeFileSync(join(root, 'data', 'x.pmtiles'), Buffer.alloc(1000, 7));
  writeFileSync(join(root, 'secret.txt'), 'no');
  const s = await startServer({ dist: join(root, 'dist'), data: join(root, 'data') });
  const at = `http://127.0.0.1:${s.port}`;
  try {
    const part = await fetch(`${at}/data/x.pmtiles`, { headers: { range: 'bytes=10-19' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), 'bytes 10-19/1000');
    assert.equal((await part.arrayBuffer()).byteLength, 10);
    assert.deepEqual(s.log.map((r) => r.bytes), [10]);
    assert.doesNotMatch(await (await fetch(`${at}/`)).text(), /__bench/);
    assert.match(await (await fetch(`${at}/?bench=x&meter=1`)).text(), /gl-meter\.js.*client\.mjs/);
    for (const path of ['/..%2fsecret.txt', '/data/..%2f..%2fsecret.txt', '/data/%2e%2e/secret.txt']) assert.equal((await fetch(at + path)).status, 404, path);
  } finally {
    s.close();
  }
});

test('colour difference: none to itself, 100 from black to white', () => {
  assert.ok(Math.abs(deltaE(labOf(0, 0, 0), labOf(255, 255, 255)) - 100) < 0.1);
  assert.equal(deltaE(labOf(10, 200, 30), labOf(10, 200, 30)), 0);
  const [l, a, b] = labOf(255, 0, 0);
  assert.ok(Math.abs(l - 53.2) < 0.2 && Math.abs(a - 80.1) < 0.2 && Math.abs(b - 67.2) < 0.2);
});

test('Latin words in a Hebrew text are found; formats, sources and addresses are not words', () => {
  assert.deepEqual(latinWords('גובה 12 m · living street'), ['m', 'living', 'street']);
  assert.deepEqual(latinWords('קואורדינטות (WGS84) קובץ GPX או GeoJSON https://example.org/3D/?lang=he'), []);
});

test('the server can disagree with itself about an archive, as GitHub Pages does', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-'));
  writeFileSync(join(root, 'x.pmtiles'), Buffer.alloc(100, 7));
  const s = await startServer({ dist: root, data: root, etag: (n) => `"${n}"` });
  try {
    const tags = [];
    for (let i = 0; i < 2; i++) tags.push((await fetch(`http://127.0.0.1:${s.port}/data/x.pmtiles`, { headers: { range: 'bytes=0-9' } })).headers.get('etag'));
    assert.deepEqual(tags, ['"0"', '"1"']);
  } finally {
    s.close();
  }
});
