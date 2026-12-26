// Which drawn facade a building gets, and how windows are laid out along its walls.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './helpers/page.mjs';

const { FACADE, FACADE_LAYERS, PLASTER, facadeOf } = await import('../src/closeup/facades.ts');
const { USE } = await import('../src/closeup/attributes.ts');
const { buildTile, facesOf } = await import('../src/closeup/mesh.ts');

const building = (over = {}) => ({ base: 0, top: 12, floors: 4, heightKnown: true, use: USE.home, yearBuilt: 0, ...over });

test('a building of unknown height gets the plain facade, whatever else is known', () => {
  for (const use of Object.values(USE)) assert.equal(facadeOf(building({ heightKnown: false, use, yearBuilt: 1935 }), 21).layer, FACADE.plain);
});

test('the year decides the style of housing once it is published', () => {
  const styleOf = (yearBuilt) => facadeOf(building({ yearBuilt }), 3).layer;
  assert.deepEqual([1935, 1965, 2005].map(styleOf), [FACADE.international, FACADE.slab, FACADE.cladding]);
});

test('use and floors decide the rest, and every answer is a layer and a colour that exist', () => {
  assert.equal(facadeOf(building({ use: USE.office, floors: 30 }), 0).layer, FACADE.curtain);
  assert.equal(facadeOf(building({ use: USE.industry }), 0).layer, FACADE.shed);
  assert.equal(new Set(Object.values(FACADE)).size, FACADE_LAYERS);
  for (const use of Object.values(USE)) for (const floors of [1, 9, 30]) for (let seed = 0; seed < 256; seed++) {
    const f = facadeOf(building({ use, floors }), seed);
    assert.ok(f.layer >= 0 && f.layer < FACADE.groundHome && f.plaster >= 0 && f.plaster < PLASTER.length);
    assert.deepEqual(facadeOf(building({ use, floors }), seed), f);
  }
});

test('walls that turn little are one face; corners start a new one', () => {
  const p = (x, y) => ({ x, y });
  // A box whose first side is broken in two by a point in its middle.
  assert.deepEqual(facesOf([p(0, 0), p(40, 0), p(100, 0), p(100, 50), p(0, 50)]), [[0, 100], [40, 100], [0, 50], [0, 100], [0, 50]]);
  // Starting in the middle of a side changes nothing but the order.
  assert.deepEqual(facesOf([p(40, 0), p(100, 0), p(100, 50), p(0, 50), p(0, 0)]), [[40, 100], [0, 50], [0, 100], [0, 50], [0, 100]]);
  // A round tower is a single face.
  const round = Array.from({ length: 24 }, (_, i) => p(Math.cos(i * Math.PI / 12) * 50, Math.sin(i * Math.PI / 12) * 50));
  const faces = facesOf(round);
  assert.equal(new Set(faces.map(([, length]) => length)).size, 1);
  assert.ok(Math.abs(faces[23][0] + faces[1][0] - faces[0][1]) < 1e-6);
});

test('along a face each wall starts where the one before it ended, for outlines and for yards', () => {
  const ring = (points) => [...points, points[0]].map(([x, y]) => ({ x, y }));
  const outline = ring([[100, 100], [140, 100], [200, 100], [200, 200], [100, 200]]);
  const yard = ring([[140, 140], [140, 160], [160, 160], [160, 140], [150, 140]]);
  const [m] = buildTile([{ properties: { height: 9 }, polygons: [[outline, yard]] }], { defaultHeight: 9, metresPerFloor: 3.2, unitMetres: 0.5, tile: { z: 14, x: 9774, y: 6649 }, cells: 4 });
  const walls = Array.from({ length: m.wallEnds.length / 4 }, (_, i) => ({ ends: [...m.wallEnds.slice(i * 4, i * 4 + 4)], face: [...m.wallFace.slice(i * 2, i * 2 + 2)] }));
  assert.equal(walls.length, 10);
  let joined = 0;
  for (const a of walls) {
    const length = Math.hypot(a.ends[2] - a.ends[0], a.ends[3] - a.ends[1]) * 0.5 * 10;
    if (a.face[0] + length >= a.face[1]) continue;
    const next = walls.find((b) => b.ends[0] === a.ends[2] && b.ends[1] === a.ends[3]);
    assert.equal(next.face[0], a.face[0] + length);
    joined++;
  }
  assert.equal(joined, 2);
});
