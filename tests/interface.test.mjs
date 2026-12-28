// Run with `npm test`. Hiding the interface, its keys, and stopping a flight.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FakeElement } from './helpers/page.mjs';

const classes = new Set();
const page = Object.assign(new FakeElement('document'), {
  createElement: (tag) => new FakeElement(tag),
  body: new FakeElement('body'),
  documentElement: { classList: { contains: (c) => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } },
  activeElement: null,
  baseURI: 'https://example.org/3D/',
  getElementById: (id) => page.body.querySelector(`#${id}`),
});
page.querySelector = () => page.group;
page.group = new FakeElement('div');
globalThis.document = page;
globalThis.location = { search: '', hash: '' };
const { startInterface } = await import('../src/interface.ts');

const map = { moving: false, stops: 0, getContainer: () => ({ dataset: {} }), getPitch: () => 0, on() {}, isMoving() { return this.moving; }, stop() { this.stops++; this.moving = false; } };
let changes = 0;
startInterface({ map, viewChanged: () => { changes++; } });
const key = (props) => page.dispatchEvent({ type: 'keydown', target: page.body, preventDefault() {}, ...props });

test('H hides and brings back the interface, on a Hebrew keyboard too, and the address is told', () => {
  key({ key: 'h', code: 'KeyH' });
  assert.ok(classes.has('bare'));
  key({ key: 'י', code: 'KeyH' });
  assert.ok(!classes.has('bare'));
  assert.equal(changes, 2);
  key({ key: 'h', code: 'KeyH', repeat: true });
  key({ key: 'h', code: 'KeyH', ctrlKey: true });
  const field = Object.assign(new FakeElement('input'), { type: 'search' });
  key({ key: 'h', code: 'KeyH', target: field });
  assert.ok(!classes.has('bare'), 'not while held down, not with Ctrl, not while typing a place name');
});

test('the button hides it, and the handle brings it back', () => {
  page.group.querySelector('.hide-button').click();
  assert.ok(classes.has('bare'));
  page.body.querySelector('#show-interface').click();
  assert.ok(!classes.has('bare'));
});

test('Esc stops a flight, from inside the search box as well, and leaves a still map alone', () => {
  key({ key: 'Escape' });
  assert.equal(map.stops, 0);
  let prevented = 0;
  const preventDefault = () => { prevented++; };
  key({ key: 'Escape', preventDefault });
  assert.equal(prevented, 0, 'an Esc that stops nothing is left to the open card');
  map.moving = true;
  key({ key: 'Escape', preventDefault, target: Object.assign(new FakeElement('input'), { type: 'search' }) });
  assert.equal(map.stops, 1);
  assert.equal(prevented, 1, 'one that stops the camera is used up');
});

test('hidden or not, the credits stay, and a right drag turns one way', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const rule = /\.bare :is\(([^)]*)\)/.exec(css)[1];
  assert.ok(rule.includes('#panel') && rule.includes('#search') && !/bottom-right|attrib/.test(rule));
  assert.match(readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8'), /aroundCenter: false/);
});
