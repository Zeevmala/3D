// The layout check CI runs: does the side panel, open or collapsed, cover anything the map shows around it?
//
//   npm run layout-check     needs a build and the map data, like the render check
//   npm run layout-check -- --only explore     one half: panel or explore
//
// The built map is opened in a real browser, in English and in Hebrew, at a laptop's, a tablet's and a phone's
// width. At each width the boxes of the panel and of everything that stands around the map are measured: the zoom
// buttons, the scale bar, the credits (opened, at their largest), the coordinate readout, the street sign, a tool's
// card and a click-for-info popup. Two that must not touch and do are a failure, and so is a panel that is not on
// the right. Then Explore mode is driven by hand and by key (see explore()
// below). It measures; whether the result is pleasant to look at still needs a person.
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
    scale: box('.maplibregl-ctrl-scale'), credits: box('.maplibregl-ctrl-attrib'), osm: box('#osm-credit'), open: !!document.querySelector('.maplibregl-compact-show'),
    search: box('#search-input'), readout: box('#readout'), sign: box('#street-sign'), card: box('#tool-card'), chip: box('#sun-chip'), popup: box('.maplibregl-popup'),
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
  // The source details open on their icon and not before; the short credit is there until they do.
  const first = await measure(page);
  if (first.open) problems.push(`${lang}: the source details are open before anyone asked for them`);
  if (!first.osm) problems.push(`${lang}: no OpenStreetMap credit on screen with the source details closed`);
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
    if (open.osm) problems.push(`${at}: the short credit stays beside the open source details`);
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
    for (const other of ['sign', 'zoom', 'scale', 'credits', 'osm']) apart(tool, 'card', other);
    apart(tool, 'card', 'search');
    for (const other of ['zoom', 'button', 'panel', 'search']) apart(tool, 'sign', other);
    if (tool.card && (tool.card.l < 0 || tool.card.r > tool.window.r)) problems.push(`${at}: the tool's card runs off the window (${JSON.stringify(tool.card)})`);
    await page.keyboard.press('Escape');
    // The sun time stays on: it shows on the map, in nothing's way, also with another tool's card open.
    await page.evaluate(() => document.querySelector('[data-tool="measure"]').click());
    await page.waitForSelector('#sun-chip', { timeout: 20000 });
    await settle(page);
    const chip = await measure(page);
    await page.screenshot({ path: join(shots, `${lang}-${size.name}-chip.png`) });
    for (const other of ['search', 'zoom', 'button', 'panel', 'sign', 'card', 'scale']) apart(chip, 'chip', other);
    for (const other of ['search', 'zoom', 'button', 'panel', 'card']) apart(chip, 'sign', other);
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
    for (const other of ['credits', 'scale', 'readout', 'sign']) apart(folded, 'osm', other);
    if (!folded.search || folded.search.r - folded.search.l < 200) problems.push(`${at}: no room for the search box (${JSON.stringify(folded.search)})`);
    apart(folded, 'search', 'zoom');
    for (const other of ['search', 'zoom', 'button', 'sign', 'readout']) apart(folded, 'chip', other);
  }
  await page.close();

  // A first visit on a wide window: the panel is folded, and search, the zoom buttons and the panel's button are there.
  const wide = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await wide.goto(`${home}?lang=${lang}`, { waitUntil: 'domcontentloaded' });
  await wide.waitForSelector('.maplibregl-ctrl-top-left button', { timeout: 30000 });
  const visit = await measure(wide);
  if (visit.panel) problems.push(`${lang} first visit: the panel starts open`);
  for (const part of ['button', 'search', 'zoom']) if (!visit[part]) problems.push(`${lang} first visit: ${part} is not on screen`);
  await wide.close();

  // A phone's first paint: the panel starts collapsed, and its button works before the map has loaded.
  const phone = await browser.newPage({ viewport: SIZES[2] });
  await phone.goto(`${home}?lang=${lang}`, { waitUntil: 'domcontentloaded' });
  if ((await panelIs(phone)) !== 'closed') problems.push(`${lang} phone: the panel starts open over the opening picture`);
  await phone.click('#panel-toggle');
  if ((await panelIs(phone)) !== 'open') problems.push(`${lang} phone: the panel's button does nothing while the map loads`);
  await phone.close();
  return { problems, gaps };
}

/**
 * Explore mode, by hand and by key: the ring's ground stays on its pixel while the view turns, a movement writes the
 * address once, and leaving gives the map its own handlers back.
 */
async function explore() {
  const problems = [];
  const page = await browser.newPage({ viewport: { width: 800, height: 520 } });
  await page.addInitScript(() => {
    window.writes = 0;
    const write = history.replaceState;
    history.replaceState = function (...args) { window.writes++; return write.apply(this, args); };
  });
  await page.goto(`${home}?mode=explore#12.5/32.735/34.99/125/60`);
  await page.waitForSelector('html.exploring', { state: 'attached', timeout: 60000 });
  await page.waitForFunction(() => map.areTilesLoaded() && !map.isMoving(), null, { timeout: 60000 });
  const still = () => page.waitForFunction(() => !map.isMoving(), null, { timeout: 60000 });
  await page.evaluate(() => {
    const at = map.getCenter();
    window.off = 0;
    window.follow = () => { const p = map.project(at); window.off = Math.max(window.off, Math.hypot(p.x - 400, p.y - 260)); };
    map.on('render', window.follow);
    window.writes = 0;
    window.clicks = 0;
    map.on('click', () => { window.clicks++; });
  });
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(420, 280, { steps: 4 });
  await page.mouse.up();
  await still();
  const turned = await page.evaluate(() => { map.off('render', window.follow); return { off: window.off, bearing: map.getBearing(), writes: window.writes, clicks: window.clicks }; });
  if (turned.clicks) problems.push('explore: the map took a drag for a click');
  if (Math.abs(turned.bearing - 173) > 2) problems.push(`explore: a drag of 120 px turned the view to ${turned.bearing}, not 173`);
  if (turned.off > 1) problems.push(`explore: the ring's ground moved ${turned.off.toFixed(1)} px on the screen while turning`);
  if (turned.writes !== 1) problems.push(`explore: a turn wrote the address ${turned.writes} times`);
  const from = await page.evaluate(() => { window.writes = 0; return map.getCenter().toArray(); });
  await page.keyboard.down('w');
  await page.waitForTimeout(2500);
  await page.keyboard.up('w');
  await still();
  const glided = await page.evaluate(() => ({ to: map.getCenter().toArray(), writes: window.writes }));
  if (glided.to[0] === from[0]) problems.push('explore: W does not move the ring');
  if (glided.writes !== 1) problems.push(`explore: a glide wrote the address ${glided.writes} times`);
  await page.keyboard.press('e');
  const left = await page.waitForFunction(() => map.dragPan.isEnabled() && map.getMaxPitch() === 80 && !location.search.includes('mode='), null, { timeout: 15000 }).then(() => true, () => false);
  if (!left) problems.push('explore: leaving does not give the map back as it was');
  await page.close();
  return { problems, gaps: {} };
}

// `-- --only panel` or `-- --only explore` runs half of it.
const only = process.argv[process.argv.indexOf('--only') + 1];
const results = [];
// One language after the other, as in the render check: side by side they share one processor, and on a slow runner a
// screenshot waited out its 30 seconds behind the other page's frames.
if (only !== 'explore') for (const lang of ['en', 'he']) results.push(await check(lang));
if (only !== 'panel') results.push(await explore());
await browser.close();
server.close();
const problems = results.flatMap((r) => r.problems);
const gaps = Object.assign({}, ...results.map((r) => r.gaps));
console.log(`Gaps in CSS pixels: ${JSON.stringify(gaps, null, 1)}`);
// GitHub shows these beside the check; elsewhere they are plain lines.
console.log(`::notice title=Layout check::${problems.length} problems. Gaps in px: ${JSON.stringify(gaps)}`);
for (const p of problems) console.log(`::error title=Layout check::${p}`);
if (problems.length) process.exit(1);
if (only !== 'explore') console.log('Layout check: nothing around the map is covered, with the panel open or collapsed, in either language.');
if (only !== 'panel') console.log('Layout check: Explore mode keeps its ring still and writes the address once a movement.');
