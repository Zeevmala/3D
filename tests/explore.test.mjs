// Run with `npm test`. Explore mode's camera: speeds, limits, the ring and the ground under it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resetPage } from './helpers/page.mjs';
import { GLIDE_PX, NOTHING_HELD, Rig, TILT_MAX, toLngLat, toMercator } from '../src/tools/explore-core.ts';

const start = { ...toMercator(35.0, 32.7), zoom: 14, bearing: 0, pitch: 60, ground: 0 };
const limits = { minZoom: 5, maxZoom: 18.5 };
const flat = () => 0;
const held = (props) => ({ ...NOTHING_HELD, ...props });
const pixels = (a, b, zoom = 14) => Math.hypot(a.x - b.x, a.y - b.y) * 512 * 2 ** zoom;
/** Step at a frame rate; returns how long it moved. */
function run(rig, keys, seconds, fps = 60, ground = flat, each = () => {}) {
  for (let i = 1; i <= Math.round(seconds * fps); i++) {
    const moving = rig.step(1 / fps, keys, ground);
    each(rig.pose);
    if (!moving) return i / fps;
  }
  return seconds;
}

test('positions survive the way to Mercator and back', () => {
  const { x, y } = toMercator(34.7741, 32.0779);
  const [lng, lat] = toLngLat(x, y);
  assert.ok(Math.abs(lng - 34.7741) < 1e-9 && Math.abs(lat - 32.0779) < 1e-9);
});

test('the ring takes 0.7 s to full speed and 1 s to stop, at 20 frames a second as at 120', () => {
  for (const fps of [20, 60, 120]) {
    const rig = new Rig(start, limits);
    const speeds = [];
    let last = { ...rig.pose };
    run(rig, held({ ahead: 1 }), 1, fps, flat, (p) => { speeds.push(pixels(p, last) * fps); last = { ...p }; });
    assert.ok(speeds[Math.round(0.5 * fps) - 1] < GLIDE_PX * 0.8, `${fps}: still gaining at 0.5 s`);
    assert.ok(Math.abs(speeds[Math.round(0.8 * fps) - 1] - GLIDE_PX) < 1, `${fps}: full at 0.8 s`);
    const from = { ...rig.pose };
    const stopped = run(rig, NOTHING_HELD, 3, fps);
    assert.ok(Math.abs(stopped - 1) <= 1.5 / fps, `${fps}: stopped after ${stopped}`);
    assert.ok(Math.abs(pixels(rig.pose, from) - GLIDE_PX / 2) < 3, `${fps}: the same way to stop`);
  }
});

test('W goes where the view looks, D to its right, and a diagonal is no faster', () => {
  const rig = new Rig({ ...start, bearing: 90 }, limits);
  run(rig, held({ ahead: 1 }), 1);
  assert.ok(rig.pose.x > start.x && Math.abs(rig.pose.y - start.y) < 1e-12, 'east');
  const south = new Rig({ ...start, bearing: 90 }, limits);
  run(south, held({ right: 1 }), 1);
  assert.ok(south.pose.y > start.y && Math.abs(south.pose.x - start.x) < 1e-12);
  const both = new Rig(start, limits);
  run(both, held({ right: 1, ahead: 1 }), 1);
  assert.ok(Math.abs(pixels(both.pose, start) - pixels(rig.pose, start)) < 1);
});

test('turning, tilting and zooming leave the ring where it is, within the limits', () => {
  const rig = new Rig(start, limits);
  rig.turnBy(200, 90);
  rig.zoomBy(20);
  run(rig, held({ turn: 1, tilt: 1, zoom: 1 }), 2);
  assert.deepEqual([rig.pose.x, rig.pose.y], [start.x, start.y]);
  assert.equal(Math.round(rig.pose.pitch), TILT_MAX);
  assert.ok(rig.pose.zoom <= 18.5 && rig.pose.zoom > 18.4);
  run(rig, NOTHING_HELD, 2);
  rig.turnBy(0, 40);
  rig.turnBy(0, -10);
  run(rig, NOTHING_HELD, 2);
  assert.ok(Math.abs(rig.pose.pitch - TILT_MAX + 10) < 0.1, 'pushing past the limit leaves nothing to undo');
});

test('a slide keeps the ground under the pointer at the ring', () => {
  const rig = new Rig({ ...start, pitch: 0 }, limits);
  rig.slideBy(100, 0);
  run(rig, NOTHING_HELD, 2);
  assert.ok(rig.pose.x < start.x && Math.abs(pixels(rig.pose, start) - 100) < 1);
  const tilted = new Rig(start, limits);
  tilted.slideBy(0, 100);
  run(tilted, NOTHING_HELD, 2);
  assert.ok(tilted.pose.y < start.y && Math.abs(pixels(tilted.pose, start) - 200) < 1, 'at 60 degrees a pixel is two of ground');
});

test('the ground is followed without a jump, even over a cliff, and is met at rest', () => {
  const metres = 40075016 * Math.cos(32.7 * Math.PI / 180);
  // A slope of 25%, then a cliff of 300 m: terrain data arriving, or Masada.
  const ground = (x) => Math.max(0, x - start.x) * metres * 0.25 + (x - start.x > 0.00002 ? 300 : 0);
  const rig = new Rig({ ...start, bearing: 90 }, limits);
  const heights = [];
  run(rig, held({ ahead: 1 }), 4, 60, ground, (p) => heights.push(p.ground));
  assert.ok(ground(rig.pose.x) > 500, 'it went over the cliff');
  const steps = heights.slice(1).map((h, i) => h - heights[i]);
  const jolts = steps.slice(1).map((s, i) => Math.abs(s - steps[i]));
  // The slope alone is 5.7 m a frame at full speed; the spring takes 300 m at up to 300 / (e * 0.35 s) = 5.3 m a frame.
  assert.ok(Math.max(...steps) < 5.7 + 5.3 + 0.3, `largest step ${Math.max(...steps)}`);
  assert.ok(Math.max(...jolts) < 0.8, `largest change of step ${Math.max(...jolts)}`);
  run(rig, NOTHING_HELD, 5, 60, ground);
  assert.ok(Math.abs(rig.pose.ground - ground(rig.pose.x)) < 0.25);
});

test('a stall is one short step, and unknown ground holds the height', () => {
  const rig = new Rig({ ...start, ground: 50 }, limits);
  run(rig, held({ ahead: 1 }), 1, 60, () => null);
  const from = { ...rig.pose };
  rig.step(5, held({ ahead: 1 }), () => null);
  assert.ok(pixels(rig.pose, from) <= GLIDE_PX * 0.1 + 0.01);
  assert.equal(rig.pose.ground, 50);
});

test('a held key keeps it going, even in a frame that no time has passed for', () => {
  const rig = new Rig(start, limits);
  assert.equal(rig.step(0, held({ ahead: 1 }), flat), true);
  assert.equal(rig.step(0, held({ tilt: 0.1 }), flat), true);
  assert.equal(new Rig(start, limits).step(0, NOTHING_HELD, flat), false);
});

test('the ring lands in the middle of a building, whatever its outline is made of', async () => {
  resetPage();
  const { middleOf } = await import('../src/tools/explore.ts');
  const square = [[[1, 1], [3, 1], [3, 5], [1, 1]]];
  assert.deepEqual(middleOf({ geometry: { type: 'Polygon', coordinates: square } }), [2, 3]);
  assert.deepEqual(middleOf({ geometry: { type: 'MultiPolygon', coordinates: [square, [[[7, 1], [7, 2], [6, 1], [7, 1]]]] } }), [4, 3]);
});
