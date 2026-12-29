// Run with `npm test`. The pictures the labels stand on are made of numbers; what they look like is seen in a browser.
import { resetPage } from './helpers/page.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

resetPage();
const { leader, plate, provideIcons } = await import('../src/icons.ts');
const alpha = ({ data, width }, x, y) => data[(y * width + x) * 4 + 3];

test('a plate is solid in the middle and round at the corners, a leader is a thin line', () => {
  const p = plate();
  assert.equal(p.data.length, p.width * p.height * 4);
  assert.equal(alpha(p, p.width / 2, p.height / 2), 255);
  assert.equal(alpha(p, 0, 0), 0);
  const l = leader();
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((x) => alpha(l, x, 5) > 0), [false, true, true, true, true, false]);
});

test('a picture is added when the style asks, once, and an unknown name is left alone', () => {
  const added = new Map();
  let ask;
  provideIcons({ setMissingStyleImageResolver: (f) => { ask = f; }, hasImage: (id) => added.has(id), addImage: (id, ...rest) => added.set(id, rest) });
  for (const id of ['leader', 'plate', 'plate', 'other']) ask(id);
  assert.deepEqual([...added.keys()], ['leader', 'plate']);
});
