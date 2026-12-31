// The score: every number the climbing plan moves, one per step, from one command.
//
//   npm run build && npm run score            all of them (about ten minutes with no graphics card)
//   npm run score -- --only drags,startup     some of them, by name
//   npm run score -- --dist ../old/dist       another build, to compare before and after
//   npm run score -- --json out.json          also written to a file
//
// It reports, it does not judge: limits that must hold are in CI (budget.json, bench/budget.json, layout-check). A
// number here says that something moved. Whether the map got better is for a person to look at.
//
// Views are drawn on the processor, so no number here is a speed. `aim` is the plan's target for the number.
import { execFileSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { launch } from './browser.mjs';
import { paths, requireBuild, startServer } from './server.mjs';
import { deltaE, labOf, latinWords } from './stats.mjs';

const { values: options } = parseArgs({ options: { only: { type: 'string' }, dist: { type: 'string' }, json: { type: 'string' }, runs: { type: 'string', default: '3' } } });
const ROOT = join(import.meta.dirname, '..');
const site = { ...paths, dist: options.dist ? resolve(options.dist) : paths.dist };
if (!options.dist) requireBuild();
const LAPTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };
const TEL_AVIV = '32.0779/34.7741';
const WINDOWS_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;

let browser;
/** Open a view in a fresh profile, wait until all of it is there, and hand the page to `use`. */
async function view(address, use, { viewport = LAPTOP, server: serverOptions = {}, wait = true, ...contextOptions } = {}) {
  browser ??= await launch({ software: true });
  const server = await startServer({ ...site, ...serverOptions });
  const context = await browser.newContext({ viewport, ...contextOptions });
  const page = await context.newPage();
  try {
    const [query, hash = ''] = address.split('#');
    await page.goto(`http://127.0.0.1:${server.port}/?bench=score&quality=high${query}${hash && `#${hash}`}`);
    await page.waitForFunction(() => window.__bench, null, { timeout: 30000 });
    if (wait && (await page.evaluate(() => window.__bench.live(120000))) === null) throw new Error(`${address || 'home'} never finished loading`);
    return await use(page, server);
  } finally {
    await context.close();
    server.close();
  }
}
const settle = (page) => page.evaluate(() => window.__bench.settle(60000));
/** The map's picture as RGBA bytes, top row first or last alike: every use compares the same pixel of two pictures. */
const picture = async (page) => Buffer.from(await page.evaluate(async () => {
  const bytes = await window.__bench.pixels();
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}), 'base64');
const click = (page, selector) => page.evaluate((s) => document.querySelector(s).click(), selector);
const hide = (page, prefix) => page.evaluate((p) => { for (const l of map.getStyle().layers) if (l.id.startsWith(p)) map.setLayoutProperty(l.id, 'visibility', 'none'); }, prefix);
const differs = (a, b, i) => Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24;
/** Mean colour (CIE Lab) of the pixels `keep` picks. */
function meanLab(rgba, keep = () => true) {
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (!keep(i)) continue;
    labOf(rgba[i], rgba[i + 1], rgba[i + 2]).forEach((v, k) => { sum[k] += v; });
    n++;
  }
  return n ? sum.map((v) => v / n) : null;
}
/** Names drawn on the map now, from the symbol layers whose id starts with `prefix`. */
const drawnNames = (page, prefix) => page.evaluate((p) => {
  const layers = map.getStyle().layers.filter((l) => l.type === 'symbol' && l.id.startsWith(p)).map((l) => l.id);
  return layers.length ? [...new Set(map.queryRenderedFeatures({ layers }).map((f) => f.properties.name ?? f.properties.ref).filter(Boolean))] : [];
}, prefix);

/** Decoded features of one layer over some tiles, read straight from an archive. */
async function* features(archive, layer, tiles) {
  const [{ PMTiles }, { VectorTile }, { PbfReader }] = await Promise.all([import('pmtiles'), import('@mapbox/vector-tile'), import('pbf')]);
  const file = openSync(join(paths.data, archive), 'r');
  const reader = new PMTiles({ getKey: () => archive, getBytes: async (offset, length) => { const b = Buffer.alloc(length); readSync(file, b, 0, length, offset); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + length) }; } });
  try {
    for (const [z, x, y] of tiles) {
      const tile = await reader.getZxy(z, x, y);
      const found = tile && new VectorTile(new PbfReader(new Uint8Array(tile.data))).layers[layer];
      for (let i = 0; i < (found?.length ?? 0); i++) yield found.feature(i).toGeoJSON(x, y, z);
    }
  } finally { closeSync(file); }
}
const tileOf = (lng, lat, z) => [z, Math.floor(((lng + 180) / 360) * 2 ** z), Math.floor((0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI / 2) * 2 ** z)];
function tilesIn([w, s, e, n], z) {
  const [, x0, y0] = tileOf(w, n, z), [, x1, y1] = tileOf(e, s, z);
  const out = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([z, x, y]);
  return out;
}

/** Two boxes of the page share at least a pixel. */
const overlaps = (page, pairs) => page.evaluate((list) => {
  const box = (s) => { const el = document.querySelector(s); if (!el || getComputedStyle(el).visibility === 'hidden') return null; const r = el.getBoundingClientRect(); return r.width && r.height ? r : null; };
  return list.filter(([a, b]) => { const [p, q] = [box(a), box(b)]; return p && q && p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom; }).map((p) => p.join(' over '));
}, pairs);
const AROUND = ['#search-input', '#panel', '#panel-toggle', '.maplibregl-ctrl-top-left .maplibregl-ctrl', '.maplibregl-ctrl-scale', '#osm-credit', '.maplibregl-ctrl-attrib'];

/** What a visitor may type, and what an answer to it must contain. */
const SEARCHES = [
  ['Haifa', /Haifa/], ['ירושלים', /ירושלים/], ["Be'er Sheva", /Sheva/], ['beer sheva', /Sheva/], ['תל אביב', /תל אביב/], ['Eilat', /Eilat/], ['Zichron Yaakov', /Zi[ck]h?ron/],
  ['Petah Tikva', /Peta[hc]/], ['Florentin', /Florentin/], ['קיסריה', /קיסריה/], ['Masada', /Masada/], ['מצדה', /מצדה/], ['Ben Gurion Airport', /Ben.Gurion/], ['נתב״ג', /נתב|בן.גוריון/],
  ['Dizengoff', /Dizengoff/], ['דיזנגוף', /דיזנגוף/], ['Rothschild Boulevard', /Rothschild/], ['אלנבי', /אלנבי/], ['Mount Hermon', /Hermon/], ['Dead Sea', /Dead Sea/], ['כנרת', /כנרת/],
  ['Makhtesh Ramon', /Ramon/], ['32.0779, 34.7741', /32\.0?7/], ['Tel Avvi', /Tel Aviv/], ['Jeruslem', /Jerusalem/], ['Yarkon Park', /Yarkon/],
];

const CHECKS = {
  early: { step: 1, what: 'Jerusalem view called loaded too early, of the runs made', aim: '0', async run() {
    let early = 0;
    for (let i = 0; i < Number(options.runs); i++) {
      early += await view('#13.4/31.775/35.21/0/0', async (page, server) => {
        const before = server.log.length;
        await page.waitForTimeout(4000);
        return server.log.slice(before).some((r) => r.status !== 404) ? 1 : 0;
      }, { server: { latencyMs: 40, mbps: 50 } });
    }
    return early;
  } },
  drags: { step: 2, what: 'clicks the map hears from 3 drags in Explore mode', aim: '0', run: () => view(`&mode=explore#16/${TEL_AVIV}/0/50`, async (page) => {
    await page.waitForSelector('html.exploring', { state: 'attached' });
    await page.evaluate(() => { window.heard = 0; map.on('click', () => { window.heard++; }); });
    for (const x of [400, 460, 520]) {
      await page.mouse.move(x, 380);
      await page.mouse.down();
      await page.mouse.move(x + 90, 360, { steps: 4 });
      await page.mouse.up();
      await page.waitForFunction(() => !map.isMoving(), null, { timeout: 60000 });
    }
    return page.evaluate(() => window.heard);
  }) },
  tags: { step: 3, what: 'errors from tiles when servers disagree on the archive\'s tag', aim: '0', run: () => view('#14.2/32.075/34.78/0/0', async (page) => {
    await page.waitForFunction(() => window.map?.on);
    await page.evaluate(() => { window.failed = 0; map.on('error', () => { window.failed++; }); });
    await page.evaluate(() => window.__bench.live(60000));
    return page.evaluate(() => window.failed);
    // As Chrome on Windows, where the reader goes past the browser's cache; elsewhere the cache hides most of the disagreement.
  }, { wait: false, userAgent: WINDOWS_CHROME, server: { latencyMs: 20, etag: (n) => ((n * 0.618034) % 1 < 0.5 ? '"6b318042-558092f"' : '"6b318043-558092f"') } }) },
  covered: { step: 4, what: '% of a laptop\'s screen the interface covers on a first visit', aim: 'under 6', run: () => view('', async (page) => round((1 - (await page.evaluate(() => window.__bench.page())).mapFreeShare) * 100, 1)) },
  overlaps: { step: 5, what: 'things on the map that lie over each other with a tool open, at three widths', aim: '0', run: () => view(`#15.8/${TEL_AVIV}/-20/60`, async (page) => {
    const found = new Set();
    await page.waitForSelector('#street-sign', { state: 'attached' });
    // With the panel open, which leaves the least room; on a phone it folds by itself when the tool opens.
    await click(page, '#panel-toggle');
    for (const viewport of [LAPTOP, { width: 768, height: 1024 }, PHONE]) {
      await page.setViewportSize(viewport);
      for (const tool of ['sun', 'measure']) {
        await click(page, `[data-tool="${tool}"]`);
        await page.waitForSelector('#tool-card');
        await page.waitForTimeout(700);
        const pairs = ['#street-sign', '#tool-card', '#sun-chip'].flatMap((a) => [...AROUND, '#street-sign', '#sun-chip'].filter((b) => b !== a).map((b) => [a, b]));
        // The credits lie over nothing but the ground they have on a phone, behind the card.
        for (const hit of await overlaps(page, pairs)) found.add(`${viewport.width}: ${hit}`);
      }
    }
    if (found.size) console.log(`  ${[...found].join('\n  ')}`);
    return found.size;
  }) },
  latin: { step: 5, what: 'English words in Hebrew cards and popups (names of formats and sources aside)', aim: '0', run: () => view(`&lang=he#15.8/${TEL_AVIV}/0/0`, async (page) => {
    const words = new Set();
    const read = async (selector) => { for (const w of latinWords(await page.evaluate((s) => [...document.querySelectorAll(s)].map((el) => el.innerText).join(' '), selector))) words.add(w); };
    for (const tool of ['sun', 'share', 'track', 'tour', 'measure']) {
      await click(page, `[data-tool="${tool}"]`);
      await page.waitForTimeout(1200);
      await read('#tool-card');
      await page.evaluate(() => map.stop());
    }
    // The measure tool is open: a line long enough for kilometres, closed into an area.
    await page.evaluate(() => map.jumpTo({ center: [34.7741, 32.0779], zoom: 12 }));
    for (const [x, y] of [[400, 200], [600, 200], [600, 350], [400, 200]]) { await page.mouse.click(x, y); await page.waitForTimeout(400); }
    await page.waitForSelector('.profile', { timeout: 30000 });
    await read('#tool-card');
    await click(page, '.tool-close');
    for (const [lng, lat, zoom] of [[34.7741, 32.0779, 16], [34.7741, 32.0779, 12], [34.76, 32.09, 12], [35.0, 32.72, 12], [35.58, 32.82, 11], [35.35, 31.32, 12], [34.9, 31.6, 10]]) {
      await page.evaluate((c) => map.jumpTo(c), { center: [lng, lat], zoom });
      await settle(page);
      for (const [x, y] of [[640, 360], [500, 300], [700, 500], [560, 430], [450, 520]]) { await page.mouse.click(x, y); await page.waitForTimeout(250); await read('.info-popup'); }
    }
    await read('.maplibregl-ctrl-scale');
    if (words.size) console.log(`  ${[...words].join(', ')}`);
    return words.size;
  }) },
  jump: { step: 6, what: 'colour jump of the city across zoom 15, ΔE', aim: '5 or less', run: () => view(`#14.9/${TEL_AVIV}/0/0`, async (page) => {
    const colour = async () => {
      const on = await picture(page);
      await click(page, '#toggle-buildings'); await settle(page);
      const off = await picture(page);
      await click(page, '#toggle-buildings'); await settle(page);
      return meanLab(on, (i) => differs(on, off, i));
    };
    const below = await colour();
    await page.evaluate(() => map.jumpTo({ zoom: 15.1 })); await settle(page);
    return round(deltaE(below, await colour()), 1);
  }) },
  dark: { step: 7, what: '% of the picture darker than L 55, Tel Aviv from above at zoom 16', aim: 'under 8', run: () => view(`#16/${TEL_AVIV}/0/0`, async (page) => {
    const rgba = await picture(page);
    let n = 0;
    for (let i = 0; i < rgba.length; i += 4) if (labOf(rgba[i], rgba[i + 1], rgba[i + 2])[0] < 55) n++;
    return round((n / (rgba.length / 4)) * 100, 1);
  }) },
  evening: { step: 8, what: 'how much warmer (b*) the ground is under a 5° sun than at noon', aim: '8 or more', async run() {
    // 21 June in Tel Aviv: the sun is highest at 12:43 and stands 5° high at about 19:20.
    const ground = (time) => view(`&layers=&sun=2026-06-21T${time}#15.5/${TEL_AVIV}/0/0`, async (page) => meanLab(await picture(page)));
    return round((await ground('19:20'))[2] - (await ground('12:43'))[2], 1);
  } },
  roads: { step: 9, what: '% of the road area still visible with buildings on, from above at zoom 16', aim: '95 or more', run: () => view(`&layers=buildings#16/${TEL_AVIV}/0/0`, async (page) => {
    const full = await picture(page);
    await click(page, '#toggle-buildings'); await settle(page);
    const open = await picture(page);
    await hide(page, 'roads-'); await settle(page);
    const bare = await picture(page);
    let area = 0, seen = 0;
    for (let i = 0; i < open.length; i += 4) if (differs(open, bare, i)) { area++; if (!differs(open, full, i)) seen++; }
    return round((seen / area) * 100, 1);
  }) },
  windows: { step: 10, what: 'religious buildings in Jerusalem\'s Old City drawn with windows', aim: '0', async run() {
    const [{ readBuilding }, { FACADE, facadeOf }, { DEFAULT_BUILDING_HEIGHT_M, METRES_PER_FLOOR }] = await inApp(['closeup/attributes', 'closeup/facades', 'config']);
    const windowless = new Set([FACADE.plain, FACADE.roof, FACADE.shed]);
    let n = 0;
    for await (const f of features('buildings.pmtiles', 'building', tilesIn([35.222, 31.77, 35.245, 31.786], 14))) {
      if (!/^(synagogue|mosque|church|cathedral|chapel|monastery|religious|temple|shrine)$/.test(f.properties.class ?? '')) continue;
      const b = readBuilding(f.properties, { defaultHeight: DEFAULT_BUILDING_HEIGHT_M, metresPerFloor: METRES_PER_FLOOR });
      if (!windowless.has(facadeOf(b, 0).layer)) n++;
    }
    return n;
  } },
  startup: { step: 11, what: 'startup code, KB', aim: 'about 350', async run() {
    const out = execFileSync(process.execPath, [join(ROOT, 'scripts/check-budget.mjs')], { cwd: join(site.dist, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return Number(/([\d.]+) KB {2}startup total/.exec(out)[1]);
  } },
  search: { step: 12, what: `test searches answered, of ${SEARCHES.length}`, aim: '24 or more', run: () => view('', async (page) => {
    let n = 0;
    const missed = [];
    for (const [query, answer] of SEARCHES) {
      await page.fill('#search-input', '');
      await page.fill('#search-input', query);
      await page.waitForFunction(() => { const l = document.getElementById('search-results'); return !l.hidden && l.children.length; }, null, { timeout: 15000 });
      await page.waitForTimeout(150);
      const lines = await page.evaluate(() => [...document.querySelectorAll('#search-results li:not(.search-message)')].map((li) => li.textContent));
      if (lines.some((l) => answer.test(l))) n++; else missed.push(query);
    }
    if (missed.length) console.log(`  no answer: ${missed.join(' | ')}`);
    return n;
  }) },
  streets: { step: 13, what: 'named streets on screen at zoom 16', aim: '15 or more', run: () => view(`#16/${TEL_AVIV}/0/0`, async (page) => {
    const sign = await page.waitForSelector('#street-sign:not([hidden])', { timeout: 15000 }).then(() => 1, () => 0);
    return Math.max(sign, (await drawnNames(page, 'label-street')).length);
  }) },
  ranks: { step: 14, what: 'places in Israel ranked differently in Hebrew and English', aim: '0', async run() {
    const [{ buildStyle }] = await inApp(['style']);
    const { featureFilter } = await import('@maplibre/maplibre-gl-style-spec');
    const tiers = (lang) => buildStyle(lang).layers.filter((l) => /^label-(city|town|village)/.test(l.id)).map((l) => ({ id: l.id, test: featureFilter(l.filter, 'filter') }));
    const tierOf = (list, type, properties) => list.find((t) => t.test.filter({ zoom: 14 }, { type, properties }))?.id ?? 'none';
    const [english, hebrew] = [tiers('en'), tiers('he')];
    const box = [34.2, 29.45, 35.9, 33.35];
    const byName = new Map();
    JSON.parse(readFileSync(join(ROOT, 'public/search-index.json'), 'utf8')).places.forEach(([, name, lng, lat, kind], rank) => { if (kind < 4) byName.set(name, [...(byName.get(name) ?? []), { lng, lat, tier: tierOf(hebrew, 1, { kind, rank }) }]); });
    const seen = new Set();
    let n = 0;
    for await (const f of features('base.pmtiles', 'places', tilesIn(box, 12))) {
      const { name, subtype } = f.properties;
      const [lng, lat] = f.geometry.coordinates;
      if (subtype !== 'locality' || lng < box[0] || lng > box[2] || lat < box[1] || lat > box[3] || seen.has(`${name}${lng.toFixed(2)}`)) continue;
      seen.add(`${name}${lng.toFixed(2)}`);
      const twin = byName.get(name)?.find((p) => Math.hypot(p.lng - lng, p.lat - lat) < 0.03);
      if (twin && twin.tier !== tierOf(english, 1, f.properties)) n++;
    }
    return n;
  } },
  park: { step: 15, what: 'Yarkon Park against the city ground, ΔE', aim: '12 or more', run: () => view('&layers=#14/32.0975/34.81/0/0', async (page) => {
    // Ground only: a road in one of the two patches would be the difference.
    await hide(page, 'roads-'); await hide(page, 'rail'); await settle(page);
    const rgba = await picture(page);
    // Rows come from the bottom up.
    const patch = async (lng, lat) => {
      const { x, y, w, h } = await page.evaluate((at) => { const c = map.getCanvas(); const k = c.width / c.clientWidth; const p = map.project(at); return { x: p.x * k, y: c.height - p.y * k, w: c.width, h: c.height }; }, [lng, lat]);
      return meanLab(rgba, (i) => { const n = i / 4; return Math.abs((n % w) - x) < 15 && Math.abs(Math.floor(n / w) - y) < 15 && h > 0; });
    };
    return round(deltaE(await patch(34.8155, 32.1035), await patch(34.80, 32.087)), 1);
  }) },
  numbers: { step: 16, what: 'road numbers in the northern view', aim: '8 or more', run: () => view('#8.3/32.55/35.2/0/0', async (page) => (await drawnNames(page, 'label-road')).length) },
  cliff: { step: 17, what: 'largest false step in the terrain at Mount Hermon, m', aim: 'under 5', run: () => view('#11.5/33.35/35.78/0/0', (page) => page.evaluate(async (tiles) => {
    // A step counts by what is left of it after the slope on either side of it: a mountain is steep for many cells, a seam for one.
    let worst = 0;
    for (const [z, x, y] of tiles) {
      const answer = await fetch(`data/terrain/${z}/${x}/${y}.webp`);
      if (!answer.ok) continue;
      const image = await createImageBitmap(await answer.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      const { data, width: w, height: h } = context.getImageData(0, 0, image.width, image.height);
      const at = (i) => data[i * 4] * 256 + data[i * 4 + 1] + data[i * 4 + 2] / 256;
      for (let r = 2; r < h - 2; r++) for (let c = 2; c < w - 2; c++) for (const s of [1, w]) {
        const i = r * w + c;
        const [before, step, after] = [at(i) - at(i - s), at(i + s) - at(i), at(i + 2 * s) - at(i + s)];
        worst = Math.max(worst, Math.abs(step) - Math.max(Math.abs(before), Math.abs(after)));
      }
    }
    return Math.round(worst);
  }, tilesIn([35.7, 33.2, 35.95, 33.5], 12))) },
  opening: { step: 18, what: 'download of the opening view at 960 x 540, MB', aim: 'about 2.1', run: () => view('', async (page, server) => round(server.log.reduce((s, r) => s + r.bytes, 0) / 1e6, 2), { viewport: { width: 960, height: 540 } }) },
  rain: { step: 20, what: 'known places whose rain the trace takes to the right sea, of 12', aim: '12', async run() {
    const [core] = await inApp(['tools/streams-core']);
    const read = (name) => { const b = readFileSync(join(paths.data, 'streams', name)); return core.gunzip(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
    const [network, lookup, fit] = [core.decodeNetwork(await read('network.bin.gz')), core.decodeLookup(await read('lookup.bin.gz')), new Uint8Array(await read('fit.bin.gz'))];
    const { places } = JSON.parse(readFileSync(join(paths.data, 'streams/report.json'), 'utf8'));
    return places.filter((p) => core.trace(lookup, network, fit, p.lng, p.lat)?.dest === p.dest).length;
  } },
  valleys: { step: 20, what: '% of the stream length on the valley floor of the map\'s terrain (the pipeline\'s measurement)', aim: '90 or more', run: async () => round(JSON.parse(readFileSync(join(paths.data, 'streams/report.json'), 'utf8')).valley_floor.share_on_valley_floor * 100, 1) },
  presets: { step: 19, what: 'presets whose view shows their own name, of 8', aim: '8', async run() {
    const { PRESETS } = (await inApp(['config']))[0];
    const NAMES = { tlv: /Tel Aviv/, jlm: /Jerusalem/, haifa: /Haifa/, masada: /Masada/, ramon: /Ramon/, kinneret: /Galilee|Kinneret/, hermon: /Hermon/, eilat: /Eilat/ };
    return view('#9/31.5/35/0/0', async (page) => {
      const missing = [];
      for (const p of PRESETS) {
        await page.evaluate((c) => map.jumpTo(c), { center: p.center, zoom: p.zoom, pitch: p.pitch, bearing: p.bearing });
        await settle(page);
        if (!(await drawnNames(page, 'label-')).some((n) => NAMES[p.id].test(n))) missing.push(p.en);
      }
      if (missing.length) console.log(`  unnamed: ${missing.join(', ')}`);
      return PRESETS.length - missing.length;
    });
  } },
};

/** The app's own modules, for the numbers that are rules and not pictures. They expect a page, so they get a stand-in. */
async function inApp(names) {
  const { resetPage } = await import('../tests/helpers/page.mjs');
  if (!globalThis.document) resetPage();
  return Promise.all(names.map((n) => import(`../src/${n}.ts`)));
}

const names = options.only?.split(',') ?? Object.keys(CHECKS);
const unknown = names.filter((n) => !CHECKS[n]);
if (unknown.length) { console.error(`No such number: ${unknown.join(', ')}. There are: ${Object.keys(CHECKS).join(', ')}`); process.exit(2); }
const results = {};
let failed = false;
for (const name of names) {
  const { step, what, aim, run } = CHECKS[name];
  try {
    results[name] = await run();
  } catch (error) {
    failed = true;
    results[name] = null;
    console.log(`  ${error.message.split('\n')[0]}`);
  }
  console.log(`${String(step).padStart(2)}  ${name.padEnd(9)} ${String(results[name] ?? 'not measured').padStart(6)}   ${what} (aim: ${aim})`);
}
await browser?.close();
if (options.json) writeFileSync(options.json, `${JSON.stringify(results, null, 1)}\n`);
if (failed) process.exit(1);
