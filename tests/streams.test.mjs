// Run with `npm test`. The rain trace and the moving water's geometry (src/tools/streams-core.ts), on made-up streams.
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';
import { clipTo, decodeLookup, decodeNetwork, flowPoints, gunzip, trace, viaNames } from '../src/tools/streams-core.ts';
import { at, encodeLookup, encodeNetwork, FIT, LOOKUP, NETWORK } from './helpers/streams.mjs';

const { A, B, C, D, E, F, G, H, I } = at;
const network = decodeNetwork(encodeNetwork(NETWORK));
const lookup = decodeLookup(encodeLookup(LOOKUP));
/** The middle of a lookup cell. */
const centre = (row, col) => [35 + (col + 0.5) * 0.1, 32 - (row + 0.5) * 0.1];
const from = (row, col, look = lookup, net = network) => trace(look, net, FIT, ...centre(row, col));
const names = (way) => viaNames(way.via, 'en');

test('rain joins its stream where the lookup says and follows it to the sea', () => {
  const way = from(0, 0);
  assert.equal(way.dest, 2);
  assert.equal(way.distKm, 8.8);
  assert.deepEqual(way.overland, [centre(0, 0), B]);
  // The way is one unbroken line, cut only where it leaves the valley floor.
  assert.deepEqual(way.parts, [{ fits: true, line: [B, C] }, { fits: false, line: [C, E] }, { fits: true, line: [E, F, H, I] }]);
});

test('a stream is named when it is followed for 2 km, and pieces of one name count together', () => {
  assert.deepEqual(names(from(0, 0)), ['Nahal Gimel'], 'half of Alef is 1.5 km');
  assert.deepEqual(names(from(2, 0)), ['Nahal Alef', 'Nahal Gimel'], 'all of it is 3 km');
  assert.deepEqual(names(from(0, 2)), ['Nahal Gimel'], 'two segments, one name');
  assert.deepEqual(names(from(1, 1)), [], 'joined at its very end');
  assert.deepEqual(viaNames([{ he: 'נחל בית', en: null }, { he: null, en: 'Nahal Gimel' }, { he: null, en: null }], 'he'), ['נחל בית', 'Nahal Gimel']);
});

test('a name that interrupts another stream is a slip and is not listed', () => {
  // Alef, then Bet, then Alef again.
  const segments = NETWORK.segments.map((s, i) => (i === 4 ? { ...s, name: 0 } : { ...s, km: 3 }));
  assert.deepEqual(names(from(2, 0, lookup, decodeNetwork(encodeNetwork({ ...NETWORK, segments })))), ['Nahal Alef']);
});

test('rain that meets no stream has a sea and a distance, and no line', () => {
  assert.deepEqual(from(1, 2), { dest: 3, distKm: 0.7, overland: null, parts: [], via: [] });
});

test('there is nothing to follow in the sea, off the grid or from no place at all', () => {
  assert.equal(from(0, 3), null);
  for (const [lng, lat] of [[34.999, 31.9], [35.401, 31.9], [35.2, 32.001], [35.2, 31.699], [NaN, 31.9], [35.2, Infinity]]) assert.equal(trace(lookup, network, FIT, lng, lat), null, `${lng}, ${lat}`);
});

test('files that contradict each other are refused instead of followed', () => {
  const round = decodeNetwork(encodeNetwork(NETWORK));
  round.next[4] = 0;
  assert.throws(() => from(0, 0, lookup, round), /breaks/);
  assert.throws(() => from(0, 0, decodeLookup(encodeLookup({ ...LOOKUP, dest: LOOKUP.dest.map((d) => (d === 2 ? 1 : d)) }))), /breaks/);
  assert.throws(() => from(0, 0, decodeLookup(encodeLookup({ ...LOOKUP, join: LOOKUP.join.map(() => 9) }))), /not there/);
  assert.throws(() => decodeNetwork(encodeLookup(LOOKUP)), /HYN1/);
  assert.throws(() => decodeNetwork(encodeNetwork(NETWORK).slice(0, -8)), /bytes/);
  assert.throws(() => decodeLookup(encodeLookup(LOOKUP).slice(0, -8)), /bytes/);
});

test('a file is unpacked whether or not the server did it already', async () => {
  const plain = new Uint8Array(encodeLookup(LOOKUP));
  const packed = gzipSync(plain);
  for (const bytes of [plain, new Uint8Array(packed)]) assert.deepEqual(new Uint8Array(await gunzip(bytes.buffer)), plain);
});

test('water runs from the upstream end, and its distance goes on over a cut', () => {
  const line = [[35, 32], [35.01, 32], [35.0101, 32], [35.02, 32]];
  const points = flowPoints(line, 100, 5000);
  assert.equal(points[0].along, 5000);
  const length = 0.02 * 111320 * Math.cos((32 * Math.PI) / 180);
  assert.ok(Math.abs(points.at(-1).along - 5000 - length) < 3, `${points.at(-1).along - 5000} against ${length}`);
  assert.deepEqual([points.at(-1).lng, points.at(-1).lat], [35.02, 32], 'the end is never dropped');
  const steps = points.slice(1).map((p, i) => p.along - points[i].along);
  assert.ok(steps.every((s) => s > 0) && Math.max(...steps) < 320, 'close enough together to lie on the ground');
  assert.ok(steps.slice(0, -1).every((s) => s >= 100), 'and no closer than asked');
});

test('only what is near the view is kept, with a point to spare at each end', () => {
  const points = flowPoints([[35, 32], [35.1, 32]], 100);
  const [part, ...others] = clipTo(points, [35.04, 31, 35.06, 33]);
  assert.equal(others.length, 0);
  assert.ok(part[0].lng < 35.04 && part[1].lng >= 35.04);
  assert.ok(part.at(-1).lng > 35.06 && part.at(-2).lng <= 35.06);
  assert.deepEqual(clipTo(points, [36, 31, 37, 33]), []);
});
