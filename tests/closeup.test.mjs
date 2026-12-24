// The close-up tier's arithmetic: footprints to wall and roof records, and which tiles a camera wants.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './helpers/page.mjs'; // lets the modules import each other without a file extension

const { buildTile, clipRing } = await import('../src/closeup/mesh.ts');
const { readBuilding, USE } = await import('../src/closeup/attributes.ts');
const { coverTiles, tileArea, tileKey } = await import('../src/closeup/cover.ts');

const RULES = { defaultHeight: 9, metresPerFloor: 3.2 };
const OPTIONS = { ...RULES, tile: { z: 14, x: 9774, y: 6649 }, cells: 4, unitMetres: 0.5 };
const ring = (...points) => [...points, points[0]].map(([x, y]) => ({ x, y }));
// Tile y runs down, so this order is clockwise on a north-up map: a vector tile's outer ring.
const box = (x0, y0, x1, y1) => ring([x0, y0], [x1, y0], [x1, y1], [x0, y1]);
const hole = (x0, y0, x1, y1) => ring([x0, y0], [x0, y1], [x1, y1], [x1, y0]);
const build = (polygons, properties = {}, options = OPTIONS) => buildTile([{ properties, polygons }], options);

const roofArea = (m) => {
  let area = 0;
  for (let i = 0; i < m.roofIndex.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [m.roofPos[m.roofIndex[i + k] * 2], m.roofPos[m.roofIndex[i + k] * 2 + 1]]);
    area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
  }
  return area;
};
/** Outward normal as the wall shader computes it: left of the direction of travel on a north-up map. */
const outward = (m, i) => {
  const [x0, y0, x1, y1] = m.wallEnds.slice(i * 4, i * 4 + 4);
  const [dx, dy] = [x1 - x0, -(y1 - y0)];
  return { x: -dy, y: dx, midX: (x0 + x1) / 2, midY: -(y0 + y1) / 2 };
};

test('height rules match the plain layer, and an unknown height is marked', () => {
  assert.deepEqual([readBuilding({ height: 30 }, RULES).top, readBuilding({ num_floors: 5 }, RULES).top, readBuilding({}, RULES).top], [30, 16, 9]);
  assert.equal(readBuilding({ height: 30, num_floors: 5 }, RULES).top, 30);
  assert.equal(readBuilding({}, RULES).heightKnown, false);
  assert.equal(readBuilding({ height: 'x' }, RULES).heightKnown, false);
  assert.equal(readBuilding({ height: 12, min_height: 40 }, RULES).base, 12);
  assert.equal(readBuilding({ class: 'apartments' }, RULES).use, USE.home);
  // Not published yet: read when it is.
  assert.equal(readBuilding({ year_built: 1935 }, RULES).yearBuilt, 1935);
});

test('a courtyard building: walls face out, the yard is open', () => {
  const [m] = build([[box(100, 100, 200, 200), hole(140, 140, 160, 160)]], { height: 12.3, min_height: 2 });
  assert.equal(m.wallEnds.length / 4, 8);
  assert.equal(roofArea(m), 100 * 100 - 20 * 20);
  assert.deepEqual([...m.wallSpan.slice(0, 2)], [20, 123]);
  for (let i = 0; i < 8; i++) {
    const w = outward(m, i);
    const fromCentre = w.x * (w.midX - 150) + w.y * (w.midY + 150);
    // Outer walls face away from the middle, the yard's walls face into it.
    assert.ok(i < 4 ? fromCentre > 0 : fromCentre < 0, `wall ${i}`);
  }
});

test('a building across a tile edge is drawn once: each tile draws its half, with no wall at the cut', () => {
  const left = build([[box(4056, 100, 4136, 200)]], { height: 10 });
  const right = build([[box(-40, 100, 40, 200)]], { height: 10 }, { ...OPTIONS, tile: { ...OPTIONS.tile, x: OPTIONS.tile.x + 1 } });
  assert.equal(roofArea(left[0]) + roofArea(right[0]), 80 * 100);
  assert.equal(left[0].wallEnds.length / 4, 3);
  assert.equal(right[0].wallEnds.length / 4, 3);
  // Same centre on the ground and same per-building number, so the halves stand level and look alike.
  assert.equal(left[0].wallCentre[0], right[0].wallCentre[0] + 4096);
  assert.deepEqual([...left[0].wallStyle.slice(0, 4)], [...right[0].wallStyle.slice(0, 4)]);
  assert.deepEqual(build([[box(4100, 100, 4160, 200)]]), [], 'wholly in the next tile');
});

test('clipping leaves a ring inside the square alone', () => {
  const r = [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 5 }];
  assert.deepEqual(clipRing(r).map((p) => `${p.x},${p.y}`).sort(), r.map((p) => `${p.x},${p.y}`).sort());
  assert.deepEqual(clipRing([{ x: -9, y: -9 }, { x: -1, y: -9 }, { x: -1, y: -1 }]), []);
});

const camera = (up, sees = () => true) => ({ origin: { x: 0.59659, y: 0.40586 }, metres: 40075016 * 0.847, eye: [0, 0, up], sees });

test('every square of ground is wanted once, detailed near the camera and coarse further out', () => {
  const tiles = coverTiles(camera(300), { detail: 3000, backdrop: 11000 });
  const near = tiles.filter((t) => t.z === 14);
  assert.ok(near.length >= 4 && tiles.some((t) => t.z === 13));
  assert.equal(new Set(tiles.map(tileKey)).size, tiles.length);
  const parents = new Set(near.map((t) => `13/${t.x >> 1}/${t.y >> 1}`));
  for (const t of tiles) if (t.z === 13) assert.ok(!parents.has(tileKey(t)), `${tileKey(t)} is covered twice`);
  // Nearest first, so what is close loads first; and at least the scene's whole extent is in detail.
  assert.equal(tiles[0].z, 14);
  assert.ok(near.reduce((s, t) => s + tileArea(t), 0) > 3.1e6);
});

test('a high camera wants no detail, and what is out of view is not wanted', () => {
  assert.ok(coverTiles(camera(5000), { detail: 3000, backdrop: 11000 }).every((t) => t.z === 13));
  assert.deepEqual(coverTiles(camera(300, () => false), { detail: 3000, backdrop: 11000 }), []);
});
