// The benchmark. One command, for the laptop and the phone:
//
//   npm run bench
//
// It builds nothing by itself (npm run bench does, first), measures in this computer's Chrome or Edge, then prints
// an address to open on a phone on the same Wi-Fi and waits for the phone's numbers. Results go to
// bench/results/*.json. Leave the browser window in front and the laptop on mains power.
//
//   npm run bench -- --no-phone     stop after this computer
//   npm run bench -- --software     no graphics card: draws on the processor; frame rates mean nothing as targets
//   npm run bench -- --dpr 2        draw at two pixels per CSS pixel (default 1, so laptops compare)
//   npm run bench -- --quality auto measure what visitors get, which draws less when it is slow (default high: a fixed picture)
//   npm run bench -- --url <address>  measure any site from the outside, the reference scene included
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { launch } from './browser.mjs';
import { CITY_HASH } from './path.mjs';
import { paths, requireBuild, startServer } from './server.mjs';

const { values: options } = parseArgs({
  options: {
    'no-phone': { type: 'boolean', default: false }, software: { type: 'boolean', default: false },
    dpr: { type: 'string', default: '1' }, url: { type: 'string' }, quality: { type: 'string', default: 'high' }, runs: { type: 'string' },
  },
});
const NETWORK = { latencyMs: 40, mbps: 50 };
// Load times on a processor are not worth repeating; on a real device the middle of three is kept.
const RUNS = Number(options.runs ?? (options.software ? 1 : 3));
const VIEWPORT = { width: 1280, height: 720 };
const RESULTS = join(import.meta.dirname, 'results');
const mb = (bytes) => Math.round(bytes / 1e4) / 100;
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const commit = () => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; } };

function save(name, result) {
  mkdirSync(RESULTS, { recursive: true });
  const file = join(RESULTS, `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}-${name}.json`);
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  console.log(`Saved ${file}`);
}
/** Downloads between two moments, from the server's own count: every byte sent, whoever asked for it. */
const downloads = (log, from, to) => {
  const part = log.filter((r) => r.at >= from && r.at <= to);
  return { requests: part.length, mb: mb(part.reduce((s, r) => s + r.bytes, 0)) };
};

const context = (browser) => browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: Number(options.dpr) });
const address = (server, hash, extra = '') => `http://127.0.0.1:${server.port}/?bench=laptop&quality=${options.quality}${extra}${hash}`;

/** Load a view in fresh profiles, so nothing is cached, and keep the middle run. */
async function startupOf(browser, hash) {
  const server = await startServer({ ...paths, ...NETWORK });
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    const ctx = await context(browser);
    const page = await ctx.newPage();
    const from = Date.now();
    await page.goto(address(server, hash), { waitUntil: 'commit' });
    const liveMs = await page.evaluate(async () => { while (!window.__bench) await new Promise((r) => setTimeout(r, 5)); return window.__bench.live(); });
    runs.push({ liveMs, ...(await page.evaluate(() => window.__bench.paintTimes())), ...downloads(server.log, from, Date.now()) });
    await ctx.close();
  }
  server.close();
  return Object.fromEntries(Object.keys(runs[0]).map((k) => [k, median(runs.map((r) => r[k]))]));
}

/** The city view, then the path twice. */
async function flights(browser, server) {
  const errors = [];
  const ctx = await context(browser);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push(m.text().slice(0, 300)); });
  await page.goto(address(server, CITY_HASH));
  await page.evaluate(async () => { while (!window.__bench) await new Promise((r) => setTimeout(r, 5)); await window.__bench.live(); });
  const out = await page.evaluate(async () => {
    const b = window.__bench;
    return { inView: await b.inView(), picture: await b.picture(), page: await b.page(), closeup: window.closeup?.stats?.() ?? null };
  });
  // First flight: the route is new and tiles arrive on the way, as for a visitor. Second: everything is at hand.
  if (options.software) {
    // On a processor 20 s of real time gives a handful of frames. Eight small ones, once, show that the route
    // draws without an error; the frame rate is not reported because it would be read as one.
    await page.setViewportSize({ width: 480, height: 270 });
    await page.evaluate(() => window.__bench.step(8));
    await page.setViewportSize(VIEWPORT);
  } else {
    out.firstFlight = await page.evaluate(() => window.__bench.fly());
    await page.evaluate(() => window.__bench.settle());
    out.secondFlight = await page.evaluate(() => window.__bench.fly());
    out.exploreGlide = await page.evaluate(() => window.__bench.glide());
    out.wideSweep = await page.evaluate(() => window.__bench.sweep());
  }
  out.heapMb = await page.evaluate(() => { globalThis.gc?.(); return window.__bench.heapMb(); });
  out.resolution = await page.evaluate(() => window.__bench.resolution());
  await ctx.close();
  return { ...out, errors };
}

/** What the graphics card holds and is asked to draw, on a page of its own: the counting slows every call. */
async function graphicsLoad(browser, server) {
  const ctx = await context(browser);
  const page = await ctx.newPage();
  await page.goto(address(server, CITY_HASH, '&meter=1'));
  const gpu = await page.evaluate(async () => {
    while (!window.__bench) await new Promise((r) => setTimeout(r, 5));
    await window.__bench.live();
    await window.__bench.settle();
    const m = window.__glMeter;
    // One whole frame: from the end of one to the end of the next.
    const frame = () => new Promise((done) => { window.map.once('render', done); window.map.triggerRepaint(); });
    await frame();
    const before = { draws: m.draws, triangles: m.triangles };
    await frame();
    return {
      memoryMb: Math.round((m.bufferBytes + m.textureBytes + m.renderbufferBytes) / 1e6),
      buffersMb: Math.round(m.bufferBytes / 1e6), texturesMb: Math.round((m.textureBytes + m.renderbufferBytes) / 1e6),
      drawCallsPerFrame: m.draws - before.draws, trianglesPerFrame: Math.round(m.triangles - before.triangles),
    };
  });
  await ctx.close();
  return gpu;
}

async function measureHere(browser, server) {
  const parts = [() => startupOf(browser, ''), () => startupOf(browser, CITY_HASH), () => flights(browser, server), () => graphicsLoad(browser, server)];
  const done = [];
  // One at a time where time is what is measured. On a processor the times mean nothing, so the parts share it.
  if (options.software) done.push(...(await Promise.all(parts.map((part) => part()))));
  else for (const part of parts) done.push(await part());
  const [home, city, flown, gpu] = done;
  return { startup: { home, city }, ...flown, gpu };
}

/**
 * Any site, from the outside: no knowledge of its camera or of when it is ready. The gesture is the same slow
 * drag for every site, so two sites measured this way compare with each other, and not with the fixed path.
 */
async function measureUrl(browser, url) {
  const ctx = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: Number(options.dpr) });
  const page = await ctx.newPage();
  const seen = [];
  page.on('requestfinished', async (request) => {
    const at = Date.now();
    const sizes = await request.sizes().catch(() => null);
    if (sizes) seen.push({ at, bytes: sizes.responseBodySize });
  });
  const from = Date.now();
  await page.goto(url, { waitUntil: 'commit' });
  const upTo = {};
  for (const s of [5, 10, 20, 30]) {
    await page.waitForTimeout(from + s * 1000 - Date.now());
    upTo[`${s}s`] = downloads(seen, from, from + s * 1000);
  }
  const paint = await page.evaluate(() => Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0) || null);
  await page.evaluate(() => {
    const deltas = (window.__deltas = []);
    let last = performance.now();
    const tick = (now) => { deltas.push(now - last); last = now; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  const [cx, cy] = [VIEWPORT.width * 0.6, VIEWPORT.height * 0.6];
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  const start = Date.now();
  while (Date.now() - start < 20000) {
    const a = ((Date.now() - start) / 20000) * Math.PI * 4;
    await page.mouse.move(cx + 220 * Math.sin(a), cy + 110 * Math.sin(2 * a));
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  const { frameStats } = await import('./stats.mjs');
  const drag = frameStats((await page.evaluate(() => window.__deltas)).slice(1));
  const heapMb = await page.evaluate(() => { globalThis.gc?.(); return Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6); });
  await ctx.close();
  return { url, firstPaintMs: paint, downloadedBy: upTo, drag, heapMb };
}

const browser = await launch({ software: options.software });
const meta = { when: new Date().toISOString(), commit: commit(), viewport: VIEWPORT, dpr: Number(options.dpr), quality: options.quality, software: options.software };
if (options.url) {
  save('url', { ...meta, network: 'as it is', ...(await measureUrl(browser, options.url)) });
  await browser.close();
} else {
  requireBuild();
  let server;
  const phone = new Promise((done) => {
    server = startServer({ ...paths, ...NETWORK, host: options['no-phone'] ? '127.0.0.1' : '0.0.0.0', onResult: done });
  });
  server = await server;
  const result = await measureHere(browser, server);
  await browser.close();
  save(options.software ? 'software' : 'laptop', { ...meta, network: NETWORK, ...result });
  if (!options['no-phone']) {
    const own = Object.values(networkInterfaces()).flat().filter((i) => i.family === 'IPv4' && !i.internal).map((i) => i.address);
    console.log('\nPhone: join the same Wi-Fi and open one of these (Windows may ask to let Node through the firewall: allow it on private networks):');
    for (const ip of own) console.log(`  http://${ip}:${server.port}/?bench=phone&quality=${options.quality}${CITY_HASH}`);
    console.log('Waiting for the phone. Ctrl+C to stop without it.');
    const { startedAt, liveAt, ...numbers } = await phone;
    const loading = server.log.filter((r) => r.at >= startedAt - 60000);
    // The phone's clock may be off, so its load is found by its own last request for the page.
    const opened = loading.findLast((r) => r.path === '/')?.at ?? 0;
    save('phone', { ...meta, viewport: numbers.resolution.cssPx, dpr: numbers.resolution.devicePixelRatio, network: NETWORK, startup: { city: { liveMs: numbers.liveMs, firstPaintMs: numbers.firstPaintMs, ...downloads(server.log, opened, opened + (liveAt - startedAt)) } }, ...numbers });
  }
  server.close();
}
