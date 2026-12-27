// The layout check CI runs: does the side panel, open or collapsed, cover anything the map shows around it?
//
//   npm run layout-check     needs a build and the map data, like the render check
//
// The built map is opened in a real browser, in English and in Hebrew, at a laptop's, a tablet's and a phone's
// width. At each width the boxes of the panel and of everything that stands around the map are measured: the zoom
// buttons, the scale bar, the credits (opened, at their largest), the coordinate readout, the street sign, a tool's
// card and a click-for-info popup. Two that must not touch and do are a failure, and so is a panel that is not on
// the right. It measures boxes; whether the result is pleasant to look at still needs a person.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './browser.mjs';
import { VIEWS } from './path.mjs';
import { paths, requireBuild, startServer } from './server.mjs';

const SIZES = [{ name: 'laptop', width: 1280, height: 720 }, { name: 'tablet', width: 768, height: 1024 }, { name: 'phone', width: 390, height: 844 }];
/** The stylesheet's own line between a panel beside the view and a panel over the map. */
const PHONE_PX = 640;
const shots = join(import.meta.dirname, 'results', 'layout-check');
mkdirSync(shots, { recursive: true });
requireBuild();
const browser = await launch({ software: true });
const server = await startServer(paths);
const home = `http://127.0.0.1:${server.port}/`;

/** Two boxes share at least a pixel. A missing box (an element that is not on screen) touches nothing. */
const touching = (a, b) => !!a && !!b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

/** Boxes of everything that stands around the map, in CSS pixels; null for what is not on screen. */
const measure = (page) => page.evaluate(() => {
  const box = (selector) => {
    const el = document.querySelector(selector);
    if (!el || getComputedStyle(el).visibility === 'hidden') return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) } : null;
  };
  return {
    window: { l: 0, t: 0, r: innerWidth, b: innerHeight },
    panel: box('#panel'), button: box('#panel-toggle'),
    zoom: box('.maplibregl-ctrl-top-left .maplibregl-ctrl, .maplibregl-ctrl-top-right .maplibregl-ctrl'),
    scale: box('.maplibregl-ctrl-scale'), credits: box('.maplibregl-ctrl-attrib'),
    search: box('#search-input'), readout: box('#readout'), sign: box('#street-sign'), card: box('#tool-card'), popup: box('.maplibregl-popup'),
    title: box('#panel h1'), subtitle: box('#panel .subtitle'),
  };
});

const settle = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 150))));
const panelIs = (page) => page.evaluate(() => document.documentElement.dataset.panel);
const setPanel = async (page, open) => {
  if (((await panelIs(page)) === 'open') !== open) await page.click('#panel-toggle');
  await settle(page);
};

async function check(lang) {
  const problems = [];
  const gaps = {};
  const page = await browser.newPage({ viewport: SIZES[0] });
  page.on('pageerror', (e) => problems.push(`${lang}: script error: ${e.message}`));
  // Central Tel Aviv close up: the one view that has the street sign as well as everything else.
  await page.goto(`${home}?bench=check&lang=${lang}${VIEWS.telaviv.hash}`);
  await page.waitForFunction(() => window.__bench, null, { timeout: 30000 });
  if ((await page.evaluate(() => window.__bench.live(120000))) === null) return { problems: [`${lang}: the view never finished loading`], gaps };
  // The sign and its street names are fetched once the camera is close (ui.ts).
  await page.waitForSelector('#street-sign', { state: 'attached', timeout: 20000 });
  const [zoom, lat, lng, bearing, pitch] = VIEWS.telaviv.hash.slice(1).split('/').map(Number);

  for (const size of SIZES) {
    const at = `${lang} ${size.name} ${size.width}`;
    const wide = size.width > PHONE_PX;
    const apart = (boxes, a, b) => { if (touching(boxes[a], boxes[b])) problems.push(`${at}: ${a} and ${b} overlap (${JSON.stringify(boxes[a])} and ${JSON.stringify(boxes[b])})`); };
    await page.setViewportSize(size);
    // Back over the same street each time: bringing a popup out from under the panel moves the map.
    await page.evaluate((camera) => { window.map.jumpTo(camera); }, { center: [lng, lat], zoom, bearing, pitch });
    await setPanel(page, true);
    // The worst case: every section unfolded, the credits opened, the pointer over the map so the readout shows.
    await page.evaluate(() => {
      for (const s of document.querySelectorAll('#panel details')) s.open = true;
      const credits = document.querySelector('.maplibregl-ctrl-attrib');
      if (credits && !credits.classList.contains('maplibregl-compact-show')) credits.querySelector('.maplibregl-ctrl-attrib-button')?.click();
    });
    await page.mouse.move(Math.round(size.width * 0.25), Math.round(size.height * 0.5));
    await settle(page);

    const open = await measure(page);
    await page.screenshot({ path: join(shots, `${lang}-${size.name}-open.png`) });
    if (!open.panel) problems.push(`${at}: the panel did not open`);
    else {
      if (open.window.r - open.panel.r !== 12) problems.push(`${at}: the panel is not docked 12 px from the right edge (${JSON.stringify(open.panel)})`);
      if (open.panel.l < 0 || open.panel.b > open.window.b) problems.push(`${at}: the panel runs off the window (${JSON.stringify(open.panel)})`);
      if (open.credits) gaps[`${at} panel to credits`] = open.credits.t - open.panel.b;
      // The title and the line under it each keep to one line beside the language button and the panel's own button.
      for (const line of ['title', 'subtitle']) if (!open[line] || open[line].b - open[line].t > 26) problems.push(`${at}: the panel's ${line} wraps (${JSON.stringify(open[line])})`);
    }
    for (const other of ['zoom', 'scale', 'credits', 'readout', 'sign', 'search']) apart(open, 'panel', other);
    for (const other of ['zoom', 'button']) apart(open, 'search', other);
    // On a phone the open panel covers the search box, which is put away meanwhile.
    if (!!open.search !== wide) problems.push(`${at}: the search box is ${wide ? 'missing' : 'still there'} with the panel open`);
    apart(open, 'button', 'zoom');
    for (const needed of ['button', 'zoom', 'scale', 'credits', 'sign']) if (!open[needed]) problems.push(`${at}: ${needed} is not on screen`);

    // A tool's card. On a phone the panel folds to make way for it; beside a wide window's panel the two share the screen.
    // The card folds the credits back to their button (tools/card.ts), so they are measured as it leaves them.
    await page.evaluate(() => document.querySelector('[data-tool="sun"]').click());
    await page.waitForSelector('#tool-card', { timeout: 20000 });
    await settle(page);
    const tool = await measure(page);
    await page.screenshot({ path: join(shots, `${lang}-${size.name}-card.png`) });
    if (wide) apart(tool, 'panel', 'card');
    else if ((await panelIs(page)) !== 'closed') problems.push(`${at}: the panel stayed open over the tool's card`);
    for (const other of ['sign', 'zoom', 'scale', 'credits']) apart(tool, 'card', other);
    apart(tool, 'card', 'search');
    for (const other of ['zoom', 'button', 'panel']) apart(tool, 'sign', other);
    if (tool.card && (tool.card.l < 0 || tool.card.r > tool.window.r)) problems.push(`${at}: the tool's card runs off the window (${JSON.stringify(tool.card)})`);
    await page.keyboard.press('Escape');

    // A click on the map just left of the open panel: the popup must open clear of it.
    if (wide && open.panel) {
      await setPanel(page, true);
      await page.mouse.click(open.panel.l - 30, Math.round((open.panel.t + open.panel.b) / 2));
      await page.waitForSelector('.maplibregl-popup', { timeout: 20000 });
      await settle(page);
      const info = await measure(page);
      await page.screenshot({ path: join(shots, `${lang}-${size.name}-popup.png`) });
      apart(info, 'panel', 'popup');
      if (info.popup && info.panel) gaps[`${at} popup to panel`] = info.panel.l - info.popup.r;
      await page.evaluate(() => document.querySelector('.maplibregl-popup-close-button')?.click());
    }

    // Collapsed: the button is all that is left, and it is in nothing's way.
    await setPanel(page, false);
    const folded = await measure(page);
    await page.screenshot({ path: join(shots, `${lang}-${size.name}-collapsed.png`) });
    if (folded.panel) problems.push(`${at}: the collapsed panel is still on screen`);
    if (folded.button && folded.window.r - folded.button.r !== 12) problems.push(`${at}: the panel's button is not at the right edge (${JSON.stringify(folded.button)})`);
    for (const other of ['zoom', 'scale', 'credits', 'sign', 'search']) apart(folded, 'button', other);
    if (!folded.search || folded.search.r - folded.search.l < 200) problems.push(`${at}: no room for the search box (${JSON.stringify(folded.search)})`);
    apart(folded, 'search', 'zoom');
  }
  await page.close();

  // A phone's first paint: the panel starts collapsed, and its button works before the map has loaded.
  const phone = await browser.newPage({ viewport: SIZES[2] });
  await phone.goto(`${home}?lang=${lang}`, { waitUntil: 'domcontentloaded' });
  if ((await panelIs(phone)) !== 'closed') problems.push(`${lang} phone: the panel starts open over the opening picture`);
  await phone.click('#panel-toggle');
  if ((await panelIs(phone)) !== 'open') problems.push(`${lang} phone: the panel's button does nothing while the map loads`);
  await phone.close();
  return { problems, gaps };
}

const results = await Promise.all(['en', 'he'].map(check));
await browser.close();
server.close();
const problems = results.flatMap((r) => r.problems);
const gaps = Object.assign({}, ...results.map((r) => r.gaps));
console.log(`Gaps in CSS pixels: ${JSON.stringify(gaps, null, 1)}`);
// GitHub shows these beside the check; elsewhere they are plain lines.
console.log(`::notice title=Layout check::${problems.length} problems. Gaps in px: ${JSON.stringify(gaps)}`);
for (const p of problems) console.log(`::error title=Layout check::${p}`);
if (problems.length) process.exit(1);
console.log('Layout check: nothing around the map is covered, with the panel open or collapsed, in either language.');
