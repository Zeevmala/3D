// Run with `npm test`. The side panel: docked right in both languages, collapsible as a whole and section by section.
// A stand-in page checks the wiring and what is remembered; the files themselves are read for what only a browser
// would otherwise show (which side, what folds). It cannot check what is drawn: bench/layout-check.mjs does, in CI.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FakeElement, resetPage } from './helpers/page.mjs';

resetPage();
const { hidePanelOnPhone, initPanel, viewPadding } = await import('../src/panel.ts');
const { anchorBesidePanel } = await import('../src/tools/info.ts');
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const html = read('../index.html');
const css = read('../src/style.css');

/** A page with the panel's button and three sections, a window width, and what the browser has kept. */
function page({ width = 1280, panel = 'open', kept = null } = {}) {
  const doc = resetPage();
  globalThis.innerWidth = width;
  const store = new Map(kept === null ? [] : [['israel-3d-panel', kept]]);
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  doc.documentElement.dataset.panel = panel;
  const toggle = Object.assign(new FakeElement('button'), { id: 'panel-toggle' });
  const sections = ['p', 'd', 't'].map((letter) => {
    const s = new FakeElement('details');
    s.dataset.sec = letter;
    s.open = letter !== 'd';
    return s;
  });
  doc.body.append(toggle, ...sections);
  return { doc, toggle, sections, kept: () => store.get('israel-3d-panel') };
}

test('markup: every part of the panel folds, under a heading a keyboard and a screen reader can reach', () => {
  const panel = html.slice(html.indexOf('<aside id="panel">'), html.indexOf('</aside>'));
  assert.ok(!panel.includes('<section'), 'no section is left that cannot fold');
  const folds = [...panel.matchAll(/<details([^>]*)>\s*<summary><h2 data-i18n="(\w+)"><\/h2><\/summary>/g)];
  assert.deepEqual(folds.map((m) => m[2]), ['flyTo', 'display', 'layers', 'tools', 'legendTitle']);
  // Each has its own letter, which is what is remembered.
  const letters = folds.map((m) => /data-sec="(\w)"/.exec(m[1])?.[1]);
  assert.equal(new Set(letters).size, 5, letters.join());
  assert.equal(panel.match(/<details/g).length, 5, 'and none without a heading');
  // The button that folds the whole panel names what it controls and comes before it in reading order.
  const button = /<button id="panel-toggle"[^>]*>/.exec(html);
  assert.ok(button && /aria-controls="panel"/.test(button[0]) && /aria-expanded=/.test(button[0]) && /data-i18n-label=/.test(button[0]));
  assert.ok(button.index < html.indexOf('<aside id="panel">'));
});

test('docked right whatever the language: physical sides in the stylesheet, one side in the code', () => {
  const rule = (selector) => new RegExp(`(?:^|\\n)${selector} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
  for (const selector of ['#panel', '#panel-toggle']) {
    assert.match(rule(selector), /\bright: 12px/, selector);
    assert.doesNotMatch(rule(selector), /inset-inline|\bleft:/, `${selector} must not follow the text direction`);
  }
  // Room is kept under the panel for the credits in the corner below it.
  assert.match(rule('#panel'), /max-height: calc\(100dvh - 24px - var\(--below\)\)/);
  assert.match(css, /\[data-panel='closed'\] #panel \{ display: none; \}/);
  // The zoom buttons go to the other side in both languages, and the opening picture pads the same side as the map.
  const main = read('../src/main.ts');
  assert.match(main, /NavigationControl\([^)]*\), 'top-left'\)/);
  assert.doesNotMatch(main + read('../src/ui.ts'), /getLang\(\) === 'he' \? (30|'top-left')/);
  assert.match(html, /const beside = !shut && q\.get\('embed'\) !== '1' \? -145 : 0;/);
});

test('first paint: the panel starts folded, and open only for a visitor who left it open on a wide window', () => {
  // The few lines of index.html that decide it, run as they stand.
  const lines = /const bare = [\s\S]*?dataset\.panel = [^\n]*/.exec(html)[0];
  const starts = ({ width = 1280, search = '', kept = null, blocked = false } = {}) => {
    const documentElement = { dataset: {}, classList: { toggle() {} } };
    const localStorage = { getItem() { if (blocked) throw new Error('blocked'); return kept; } };
    new Function('document', 'location', 'innerWidth', 'localStorage', lines)({ documentElement }, { search }, width, localStorage);
    return documentElement.dataset.panel;
  };
  assert.equal(starts(), 'closed', 'a first visit');
  assert.equal(starts({ blocked: true }), 'closed', 'storage is blocked');
  assert.equal(starts({ kept: '1pt' }), 'open', 'left open');
  assert.equal(starts({ kept: '0pt' }), 'closed', 'left folded');
  assert.equal(starts({ kept: '1pt', width: 390 }), 'closed', 'a phone');
  assert.equal(starts({ kept: '1pt', search: '?ui=0' }), 'closed', 'a link to the map alone');
  assert.match(html, /id="panel-toggle"[^>]*aria-expanded="false"/, 'and the button says so before the code arrives');
});

test('fitted views keep clear of the open panel on a wide window, and only then', () => {
  page({ width: 1280, panel: 'open' });
  assert.deepEqual(viewPadding(), { top: 30, bottom: 110, left: 30, right: 320 });
  // The picture shown first assumes the same: 145 px to the left is half of what the panel adds on the right.
  assert.equal((viewPadding().right - viewPadding().left) / 2, 145);
  assert.equal(viewPadding(true).right, 30, 'an embed has no panel');
  page({ width: 1280, panel: 'closed' });
  assert.equal(viewPadding().right, 30);
  page({ width: 390, panel: 'open' });
  assert.equal(viewPadding().right, 30, 'on a phone the panel lies over the map');
});

test('the button folds the whole panel and brings it back, and the choice is kept', () => {
  const { doc, toggle, kept } = page();
  initPanel();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  toggle.click();
  assert.equal(doc.documentElement.dataset.panel, 'closed');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(kept(), '0pt');
  toggle.click();
  assert.equal(doc.documentElement.dataset.panel, 'open');
  assert.equal(kept(), '1pt');
});

test('sections: what was open comes back, a change is kept, and text that is not ours does no harm', () => {
  const first = page({ kept: '1d' });
  initPanel();
  assert.deepEqual(first.sections.map((s) => s.open), [false, true, false]);
  first.sections[2].open = true;
  first.sections[2].dispatchEvent({ type: 'toggle' });
  assert.equal(first.kept(), '1dt');

  // Nothing kept: the page's own defaults stand, and nothing is written until the visitor changes something.
  const fresh = page();
  initPanel();
  assert.deepEqual(fresh.sections.map((s) => s.open), [true, false, true]);
  assert.equal(fresh.kept(), undefined);

  // The first character is the panel's state, never a section's letter.
  const odd = page({ kept: 'p<b>{"x":1}' });
  initPanel();
  assert.deepEqual(odd.sections.map((s) => s.open), [false, false, false]);
});

test('on a phone the panel makes way for the map; on a wide window it stays', () => {
  const phone = page({ width: 390 });
  initPanel();
  hidePanelOnPhone();
  assert.equal(phone.doc.documentElement.dataset.panel, 'closed');
  assert.equal(phone.toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(phone.kept(), undefined, 'making way for a tool is not the visitor collapsing the panel');

  const wide = page({ width: 1280 });
  initPanel();
  hidePanelOnPhone();
  assert.equal(wide.doc.documentElement.dataset.panel, 'open');
});

test('an info popup next to the open panel opens to the left of the click, and nowhere else is forced', () => {
  const { doc } = page();
  // No panel on screen (collapsed, or an embed): MapLibre chooses the side.
  assert.equal(anchorBesidePanel({ x: 1200, y: 400 }), undefined);
  const panel = Object.assign(new FakeElement('aside'), { id: 'panel' });
  panel.getBoundingClientRect = () => ({ left: 978, top: 12, right: 1268, bottom: 650, width: 290, height: 638 });
  doc.body.append(panel);
  // 280 px wide and centred on the click, it clears the panel while the click is at least 140 px to its left.
  assert.equal(anchorBesidePanel({ x: 838, y: 400 }), undefined);
  assert.equal(anchorBesidePanel({ x: 839, y: 400 }), 'bottom-right');
  assert.equal(anchorBesidePanel({ x: 948, y: 120 }), 'top-right', 'near the top of the window the card hangs below the click');
  panel.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
  assert.equal(anchorBesidePanel({ x: 948, y: 400 }), undefined, 'a collapsed panel has no box');
});

test('storage that is blocked leaves a panel that still works', () => {
  const { doc, toggle } = page();
  globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  initPanel();
  toggle.click();
  assert.equal(doc.documentElement.dataset.panel, 'closed');
});
