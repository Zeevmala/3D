// Pictures to grade the map by: a fixed set of views of this map, and of the ten maps it is measured against.
//
//   npm run build && npm run portraits        both, in a real browser window with this computer's graphics card
//   npm run portraits -- --software           draws on the processor, without a window
//   npm run portraits -- --only night,relief  views whose name contains one of these
//   npm run portraits -- --skip-references    this map alone
//
// Results land in bench/results/portraits: map/, references/ and numbers.json, what the criteria in docs/cartography.md
// can be measured by. No number here is a speed; that is npm run bench.
//
// The references are other people's sites, opened as any visitor opens them. Consent banners are hidden and never
// answered. A site that did not draw is seen in its picture: look at them before anyone grades.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { launch } from './browser.mjs';
import { paths, requireBuild, startServer } from './server.mjs';

const { values: options } = parseArgs({ options: { software: { type: 'boolean', default: false }, only: { type: 'string' }, dist: { type: 'string' }, 'skip-references': { type: 'boolean', default: false } } });
const OUT = join(import.meta.dirname, 'results', 'portraits');
const TLV = '32.0779/34.7741';

/** name: [address, phone]. Names say what a grader is looking at; the zoom series is one place from zoom 5 to 17. */
const MAP = {
  'opening-en': [''], 'opening-he': ['&lang=he'], 'opening-phone-he': ['&lang=he', true],
  'zoom-05': ['#5/32.0/34.9/0/0'], 'zoom-07': ['#7/32.0/34.9/0/0'], 'zoom-09': ['#9/32.05/34.9/0/0'], 'zoom-11': ['#11/32.0779/34.8/0/0'],
  'zoom-12': [`#12/${TLV}/0/0`], 'zoom-13': [`#13/${TLV}/0/0`], 'zoom-14': [`#14/${TLV}/0/0`], 'zoom-15': [`#15.1/${TLV}/0/0`], 'zoom-17': [`#17/${TLV}/0/0`],
  'north-en': ['#8.3/32.55/35.2/0/0'], 'north-he': ['&lang=he#8.3/32.55/35.2/0/0'], 'north-turned': ['#8.3/32.55/35.2/180/0'],
  'galilee': ['#10.3/32.82/35.55/0/0'], 'jerusalem-flat': ['#12.3/31.775/35.21/0/0'],
  'city-telaviv': [`#15.8/${TLV}/-20/60`], 'city-telaviv-he': [`&lang=he#15.8/${TLV}/-20/60`], 'city-jerusalem': ['#15.6/31.7767/35.23/20/60'], 'city-haifa': ['#14.6/32.812/34.99/160/60'],
  'city-street': [`#17.5/${TLV}/5/70`], 'city-steepest': [`#16/${TLV}/-20/80`], 'city-evening': [`&sun=2026-09-21T17:45#15.8/${TLV}/-20/60`], 'city-phone-he': [`&lang=he#15.5/${TLV}/-20/55`, true],
  'relief-masada': ['#13.2/31.3156/35.3536/70/72'], 'relief-ramon': ['#11.7/30.6/34.82/-160/65'], 'relief-hermon': ['#11.5/33.35/35.78/20/65'], 'relief-judea': ['#11.2/31.45/35.2/0/0'], 'relief-evening': ['&sun=2026-09-21T17:45#13.2/31.3156/35.3536/70/72'],
};
/** name: [address, seconds to wait]. Most open at their own default view, which is the one their makers chose. */
const REFERENCES = {
  'swisstopo': ['https://map.geo.admin.ch/', 20], 'swisstopo-eiger': ['https://map.geo.admin.ch/#/map?lang=en&center=2643000,1158500&z=8&bgLayer=ch.swisstopo.pixelkarte-farbe', 20],
  'nullschool': ['https://earth.nullschool.net/', 25], 'nullschool-near': ['https://earth.nullschool.net/#current/wind/surface/level/orthographic=35.00,32.00,1500', 25],
  'minitokyo3d': ['https://minitokyo3d.com/', 40], 'shadowmap': ['https://app.shadowmap.org/', 40],
  'peakfinder': ['https://www.peakfinder.com/?lat=46.5775&lng=8.0053&name=Eiger', 30], 'swissgeol': ['https://viewer.swissgeol.ch/', 40],
  'nicola-story': ['https://storymaps.arcgis.com/stories/8692e3a5c1c049ae8727e4a218eac928', 30], 'fishing-watch': ['https://globalfishingwatch.org/map', 40],
  'human-terrain': ['https://pudding.cool/2018/10/city_3d/', 40], 'infrastructure': ['https://openinframap.org/', 25], 'infrastructure-near': ['https://openinframap.org/#9/51.5/-0.1', 25],
};

const wanted = (name) => !options.only || options.only.split(',').some((part) => name.includes(part));
for (const dir of ['map', 'references']) mkdirSync(join(OUT, dir), { recursive: true });
if (!options.dist) requireBuild();
const browser = await launch({ software: options.software });
const numbers = { when: new Date().toISOString(), commit: null, gpu: null, views: {}, failed: [] };
try { numbers.commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* not a clone */ }

/** What the names and the frame measure, read in the page. */
async function measure() {
  const canvas = map.getCanvas();
  const [W, H] = [canvas.clientWidth, canvas.clientHeight];
  const symbols = map.getStyle().layers.filter((l) => l.type === 'symbol').map((l) => l.id);
  const seen = new Map();
  for (const f of map.queryRenderedFeatures({ layers: symbols })) {
    const text = f.layer.layout?.['text-field'];
    const words = typeof text === 'string' ? text : (text?.sections ?? []).map((s) => s.text).join('');
    if (!words) continue;
    const at = f.geometry.type === 'Point' ? map.project(f.geometry.coordinates) : null;
    if (at && (at.x < 0 || at.y < 0 || at.x > W || at.y > H)) continue;
    seen.set(`${f.layer.id} ${words}`, { layer: f.layer.id, words, size: f.layer.layout['text-size'], colour: f.layer.paint?.['text-color'], at });
  }
  // How dark or light the ground is behind each name, with the names taken off.
  const shown = symbols.filter((id) => map.getLayoutProperty(id, 'visibility') !== 'none');
  for (const id of shown) map.setLayoutProperty(id, 'visibility', 'none');
  await window.__bench.settle(40000);
  const rgba = await window.__bench.pixels();
  const gl = canvas.getContext('webgl2');
  const [w, h] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
  for (const id of shown) map.setLayoutProperty(id, 'visibility', 'visible');
  await window.__bench.settle(40000);
  const light = (r, g, b) => [r, g, b].map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const names = [...seen.values()];
  for (const n of names) {
    if (!n.at || !n.colour) continue;
    const ink = light(n.colour.r, n.colour.g, n.colour.b);
    const half = Math.min(90, (n.words.length * n.size * 0.55) / 2);
    const ratios = [];
    for (let x = n.at.x - half; x <= n.at.x + half; x += 2) for (let y = n.at.y - n.size / 2; y <= n.at.y + n.size / 2; y += 2) {
      const [px, py] = [Math.round((x / W) * w), Math.round((1 - y / H) * h)];
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      const i = (py * w + px) * 4;
      const back = light(rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255);
      ratios.push((Math.max(ink, back) + 0.05) / (Math.min(ink, back) + 0.05));
    }
    // The worst twentieth, so that one odd pixel does not speak for the name.
    if (ratios.length) n.contrast = ratios.sort((a, b) => a - b)[Math.floor(ratios.length / 20)];
  }
  // A pixel with no ground under it does not come back to itself.
  let empty = 0;
  for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
    const p = [((i + 0.5) / 40) * W, ((j + 0.5) / 40) * H];
    const back = map.project(map.unproject(p));
    if (Math.hypot(back.x - p[0], back.y - p[1]) > 4) empty++;
  }
  const sizes = names.map((n) => n.size).filter(Number.isFinite);
  const contrasts = names.map((n) => n.contrast).filter(Number.isFinite);
  const third = (k) => names.filter((n) => n.at && Math.floor((n.at.y / H) * 3) === k).length;
  const round = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
  return {
    names: names.length, namesFarMiddleNear: [third(0), third(1), third(2)], smallestTextPx: round(Math.min(...sizes)),
    worstContrast: round(Math.min(...contrasts)), namesUnder4_5: contrasts.filter((c) => c < 4.5).length, namesMeasured: contrasts.length,
    skyShare: round(empty / 1600),
  };
}

async function portray(server, name) {
  const [address, phone = false] = MAP[name];
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, deviceScaleFactor: phone ? 3 : 1, isMobile: phone, hasTouch: phone });
  const page = await context.newPage();
  try {
    const [query, hash = ''] = address.split('#');
    await page.goto(`http://127.0.0.1:${server.port}/?bench=check&quality=high${query}${hash && `#${hash}`}`);
    await page.waitForFunction(() => window.__bench, null, { timeout: 40000 });
    if ((await page.evaluate(() => window.__bench.live(120000))) === null) throw new Error('never finished loading');
    // The Hebrew names and a sun time arrive after the first whole view.
    await page.waitForTimeout(1500);
    if (!(await page.evaluate(() => window.__bench.settle(60000)))) throw new Error('did not settle');
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(OUT, 'map', `${name}.png`) });
    numbers.gpu ??= (await page.evaluate(() => window.__bench.resolution())).gpu;
    numbers.views[name] = await page.evaluate(measure);
    console.log(`ok   ${name} ${JSON.stringify(numbers.views[name])}`);
  } finally {
    await context.close();
  }
}

async function visit(name) {
  const [address, seconds] = REFERENCES[name];
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  try {
    await page.goto(address, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(seconds * 1000);
    await page.addStyleTag({ content: ['cookie', 'consent', 'onetrust', 'didomi', 'truste'].flatMap((w) => [`[id*="${w}" i]`, `[class*="${w}" i]`]).map((s) => `body ${s}`).join(',') + '{display:none!important}' }).catch(() => {});
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(OUT, 'references', `${name}.png`), timeout: 60000 });
    console.log(`ok   ${name}`);
  } finally {
    await context.close();
  }
}

const attempt = async (name, work) => {
  try { await work(); } catch (error) { numbers.failed.push(name); console.log(`FAIL ${name}: ${error.message.split('\n')[0]}`); }
};
const server = await startServer({ ...paths, ...(options.dist ? { dist: options.dist } : {}) });
const queue = Object.keys(MAP).filter(wanted);
// Several at once on a processor, where only the picture counts; one window at a time on a graphics card.
await Promise.all(Array.from({ length: options.software ? 3 : 1 }, async () => { while (queue.length) { const name = queue.shift(); await attempt(name, () => portray(server, name)); } }));
server.close();
if (!options['skip-references']) for (const name of Object.keys(REFERENCES).filter(wanted)) await attempt(name, () => visit(name));
await browser.close();
writeFileSync(join(OUT, 'numbers.json'), `${JSON.stringify(numbers, null, 2)}\n`);
console.log(`${numbers.failed.length ? `Missing: ${numbers.failed.join(', ')}. ` : ''}Drawn by ${numbers.gpu}. Pictures and numbers are in ${OUT}`);
