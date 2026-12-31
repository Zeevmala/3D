// The render check CI runs: does the built map draw, and does it stay inside bench/budget.json?
//
//   npm run render-check                 draw the fixed views; exit 1 if one is blank or a limit is broken
//   npm run render-check -- --self-test  the same with the map data withheld; exit 1 if the check does NOT notice
//
// The machine has no graphics card, so frames are drawn on the processor (SwiftShader). The picture, the number
// of downloads, the work per frame and the memory asked for are the same as on a real card; the speed is not, so
// no limit here is a frame rate or a load time.
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './browser.mjs';
import { VIEWS } from './path.mjs';
import { paths, requireBuild, startServer } from './server.mjs';
import { breaches } from './stats.mjs';

const selfTest = process.argv.includes('--self-test');
const budget = JSON.parse(readFileSync(join(import.meta.dirname, 'budget.json'), 'utf8'));
const shots = join(import.meta.dirname, 'results', selfTest ? 'self-test' : 'render-check');
mkdirSync(shots, { recursive: true });
requireBuild();
const browser = await launch({ software: true });

async function check(name, view) {
  // A server for each view, so that their requests are counted apart.
  const server = await startServer({ ...paths, refuse: selfTest ? (path) => path.startsWith('/data/') : undefined });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`script: ${e.message}`));
  // Terrain past the survey area answers 404 on purpose (README), so failed downloads are not errors here.
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(`http://127.0.0.1:${server.port}/?bench=check&meter=1${view.query ?? ''}${view.hash}`);
  const ready = page.waitForFunction(() => window.__bench, null, { timeout: 30000 });
  await ready;
  let liveMs = await page.evaluate((ms) => window.__bench.live(ms), selfTest ? 15000 : 90000);
  // An optional layer named in the address is added after the first whole picture.
  if (view.water && liveMs !== null && !(await page.waitForFunction(() => window.map.getLayer('streams-flow'), null, { timeout: 15000 }).then(() => page.evaluate(() => window.__bench.settle(60000)), () => false))) liveMs = null;
  const values = { requests: server.log.length, mb: Math.round(server.log.reduce((s, r) => s + r.bytes, 0) / 1e4) / 100 };
  Object.assign(values, await page.evaluate(() => window.__bench.picture()));
  const gpu = await page.evaluate(() => { const m = window.__glMeter; return { gpuMb: Math.round((m.bufferBytes + m.textureBytes + m.renderbufferBytes) / 1e6) }; });
  Object.assign(values, gpu);
  await page.screenshot({ path: join(shots, `${name}.png`) });
  // The picture shown first is laid out for a camera worked out in index.html; the map must open with that very one.
  if (!view.hash) {
    values.openingOffPx = await page.evaluate(() => {
      const [zoom, x, y] = document.documentElement.dataset.opening.split(',').map(Number);
      const px = 512 * 2 ** map.getZoom();
      const { lng, lat } = map.getCenter();
      const own = [(lng + 180) / 360, 0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI / 2];
      // Middle of the view, and what a zoom difference does at its side.
      return Math.round(Math.hypot((x / 512 - own[0]) * px, (y / 512 - own[1]) * px) + Math.abs(2 ** (zoom - map.getZoom()) - 1) * innerWidth / 2);
    });
  }
  if (view.water) {
    // Two pictures of a camera at rest: they differ where water moves, and nowhere once it is paused.
    Object.assign(values, await page.evaluate(async () => {
      const moved = async () => { await window.__bench.keep(); await new Promise((done) => setTimeout(done, 700)); return (await window.__bench.changedSinceKept()).buildingShare; };
      const movingShare = await moved();
      document.querySelector('.streams-motion')?.click();
      await new Promise((done) => setTimeout(done, 300));
      return { movingShare, pausedShare: await moved(), streamLines: map.getLayer('streams') ? map.queryRenderedFeatures({ layers: ['streams', 'streams-rivers'] }).length : 0 };
    }));
  }
  if (view.city) {
    // The picture must change when the buildings are switched off, or no building was in it.
    Object.assign(values, await page.evaluate(async () => {
      await window.__bench.keep();
      document.getElementById('toggle-buildings').click();
      await window.__bench.settle(20000);
      return window.__bench.changedSinceKept();
    }));
  }
  const { glError } = await page.evaluate(() => window.__bench.resolution());
  await page.close();
  server.close();
  const problems = [...(liveMs === null ? ['the view never finished loading'] : []), ...breaches(values, budget[name]), ...(glError ? [`WebGL error ${glError}`] : []), ...errors];
  return { name, liveMs, values, problems };
}

// One view after another. Side by side they share one processor, and on a slow runner the last to finish ran out of
// its 90 seconds while the others were still drawing.
const results = [];
for (const [name, view] of Object.entries(VIEWS)) results.push(await check(name, view));
await browser.close();
for (const r of results) {
  console.log(`${r.problems.length ? 'FAIL' : 'ok  '} ${r.name}: ${JSON.stringify(r.values)} (${r.liveMs} ms on the processor)`);
  for (const p of r.problems) console.log(`       ${p}`);
}
const failed = results.filter((r) => r.problems.length);
if (selfTest) {
  const missed = results.filter((r) => !r.problems.length).map((r) => r.name);
  if (missed.length) { console.error(`The check passed a map with no data: ${missed.join(', ')}`); process.exit(1); }
  console.log('Self-test: with the data withheld every view fails, as it should.');
} else if (failed.length) process.exit(1);
