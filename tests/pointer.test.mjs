// Run with `npm test`. The map's pointer, the flat / tilted button, and the texts around the map in Hebrew.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FakeElement } from './helpers/page.mjs';

globalThis.location = { search: '?lang=he', hash: '' };
globalThis.document = { createElement: (tag) => new FakeElement(tag), querySelector: () => null };
const { viewButton, watchHold } = await import('../src/pointer.ts');
const { mapLocale } = await import('../src/i18n.ts');
const css = readFileSync(new URL('../src/pointer.css', import.meta.url), 'utf8');

function fakeMap(pitch = 0) {
  const listeners = {};
  const box = { dataset: {} };
  return {
    box, eased: [], pitch,
    getContainer: () => box,
    getPitch() { return this.pitch; },
    easeTo(to) { this.eased.push(to); this.pitch = to.pitch; this.fire('pitchend'); },
    on(type, fn) { (listeners[type] ??= []).push(fn); },
    fire(type, e = {}) { for (const fn of listeners[type] ?? []) fn(e); },
  };
}

test('the closed hand shows while a hand holds the map, and not on a flight', () => {
  const map = fakeMap();
  watchHold(map);
  for (const [start, end] of [['dragstart', 'dragend'], ['rotatestart', 'rotateend'], ['pitchstart', 'pitchend']]) {
    map.fire(start, { originalEvent: {} });
    assert.ok('held' in map.box.dataset, start);
    map.fire(end);
    assert.ok(!('held' in map.box.dataset), end);
  }
  map.fire('rotatestart');
  assert.ok(!('held' in map.box.dataset));
  assert.ok(css.indexOf('[data-held]') > css.lastIndexOf('data-pointer'), 'the hand is written last, so it wins over a building under it');
});

test('the view button names the view a press gives, and follows a tilt made by hand', () => {
  const map = fakeMap(35);
  const button = viewButton(map);
  assert.equal(button.textContent, '2D');
  button.dispatchEvent({ type: 'click' });
  assert.equal(map.eased[0].pitch, 0);
  assert.equal(button.textContent, '3D');
  map.pitch = 50;
  map.fire('pitchend');
  assert.equal(button.textContent, '2D');
  button.dispatchEvent({ type: 'click' });
  assert.equal(map.pitch, 0);
});

test('Hebrew interface: the zoom, compass and credits buttons have Hebrew names', () => {
  const words = Object.values(mapLocale());
  assert.ok(words.length >= 6 && words.every((w) => /[א-ת]/.test(w)));
});
