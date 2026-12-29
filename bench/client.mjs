// The part of the benchmark that runs in the page. bench/server.mjs adds it when the address has ?bench.
//
// It only watches the map from outside (window.map, which the app exposes), so the app under test is the app
// that is published. On a laptop the runner calls window.__bench; on a phone (?bench=phone) it runs by itself,
// shows the numbers and hands them to the server.
import { PATH_SECONDS, poseAt } from './path.mjs';
import { buildingTone, changedShare, frameStats, pictureStats } from './stats.mjs';

const nextFrame = () => new Promise(requestAnimationFrame);
const paints = { lcp: null };
try {
  new PerformanceObserver((list) => { paints.lcp = Math.round(list.getEntries().at(-1).startTime); }).observe({ type: 'largest-contentful-paint', buffered: true });
} catch { /* Safari has no such entry */ }

async function theMap() {
  while (!window.map?.getCanvas) await nextFrame();
  return window.map;
}
// What the page is still waiting for. The map's own word, "all tiles loaded", is not enough: it is also true before the
// first tile is asked for, and between two waves of downloads (the buildings source is added only after the first frame).
const net = { open: 0, last: 0 };
const realFetch = window.fetch;
window.fetch = async (...args) => {
  net.open++;
  try { return await realFetch(...args); } finally { net.open--; net.last = performance.now(); }
};
// Scripts and styles that import() fetches do not go through fetch().
new PerformanceObserver(() => { net.last = performance.now(); }).observe({ type: 'resource', buffered: true });
/** The app has set the page up: ui.ts runs on the map's first `load`, and adds the rest of the view from there. */
let started = false;
theMap().then((map) => { if (map.loaded()) started = true; else map.once('load', () => { started = true; }); });
/** Zoom from which buildings.ts adds the buildings source. */
const BUILDINGS_FROM = 12;
/** A view is whole once nothing has been missing or on its way for this long. */
const QUIET_MS = 500;

/** Everything the current view needs is here now, the close-up tier included where the camera is near enough for it. */
const complete = (map) => started && map.isStyleLoaded() && map.areTilesLoaded() && !net.open
  && (map.getZoom() < BUILDINGS_FROM || !!map.getSource('buildings'))
  && (map.getZoom() < 15 || !!window.closeup?.settled());

/** Wait until the view is complete and stays so. Returns when it became complete, on performance.now()'s clock, or null. */
async function whole(timeoutMs) {
  const map = await theMap();
  const end = performance.now() + timeoutMs;
  let since = null;
  while (performance.now() < end) {
    map.triggerRepaint();
    // Checked right after a drawn frame, so the time is that of the picture and not of a poll.
    await new Promise((done) => { map.once('render', done); setTimeout(done, 250); });
    const now = performance.now();
    if (!complete(map)) since = null;
    else if (since === null || net.last > since) since = now;
    else if (now - since >= QUIET_MS) return since;
  }
  return null;
}

/**
 * Wait for the first live frame: a drawn frame, on a map that answers to input, with every tile of the view in it.
 * The clock starts when the browser starts loading the page (performance.now() counts from there).
 */
async function live(timeoutMs = 90000) {
  const at = await whole(timeoutMs - performance.now());
  return at === null ? null : Math.round(at);
}

/** The map's pixels, read in the same task as the draw: afterwards the browser may already have cleared them. */
async function pixels() {
  const map = await theMap();
  return new Promise((done) => {
    map.once('render', () => {
      const gl = map.getCanvas().getContext('webgl2');
      const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
      const out = new Uint8Array(w * h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
      done(out);
    });
    map.triggerRepaint();
  });
}

const settle = async (timeoutMs = 60000) => (await whole(timeoutMs)) !== null;

/** Fly the path in real time and time every frame. */
async function fly() {
  const map = await theMap();
  const deltas = [];
  let hidden = false;
  let peakHeap = 0;
  const start = await nextFrame();
  let last = start;
  for (;;) {
    const now = await nextFrame();
    deltas.push(now - last);
    last = now;
    // Browsers slow or stop frames in a hidden tab, which would read as a slow map.
    hidden ||= document.visibilityState !== 'visible';
    peakHeap = Math.max(peakHeap, performance.memory?.usedJSHeapSize ?? 0);
    const t = (now - start) / 1000;
    if (t >= PATH_SECONDS) break;
    const { lng, lat, zoom, bearing, pitch } = poseAt(t);
    map.jumpTo({ center: [lng, lat], zoom, bearing, pitch });
  }
  return { ...frameStats(deltas), hidden, peakHeapMb: peakHeap ? Math.round(peakHeap / 1e6) : null };
}

/** A fixed number of frames along the path, each drawn as fast as the machine can. For machines with no graphics card. */
async function step(frames) {
  const map = await theMap();
  const deltas = [];
  for (let i = 0; i < frames; i++) {
    const { lng, lat, zoom, bearing, pitch } = poseAt((PATH_SECONDS * i) / (frames - 1));
    const before = performance.now();
    map.jumpTo({ center: [lng, lat], zoom, bearing, pitch });
    await new Promise((done) => { map.once('render', done); setTimeout(done, 5000); });
    deltas.push(performance.now() - before);
  }
  return frameStats(deltas);
}

/** Explore mode at its steepest: turn it on, hold W and the turn key for ten seconds, and time every frame. */
async function glide() {
  const map = await theMap();
  const button = document.querySelector('.explore-button');
  const { lng, lat } = poseAt(0);
  map.jumpTo({ center: [lng, lat], zoom: 16.2, bearing: 20, pitch: 72 });
  await settle();
  button.click();
  while (!document.querySelector('html.exploring')) await nextFrame();
  const press = (type) => { for (const code of ['KeyW', 'ArrowRight']) document.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true })); };
  const deltas = [];
  let hidden = false;
  const start = await nextFrame();
  press('keydown');
  for (let last = start; last - start < 10000;) {
    const now = await nextFrame();
    deltas.push(now - last);
    last = now;
    hidden ||= document.visibilityState !== 'visible';
  }
  press('keyup');
  button.click();
  return { ...frameStats(deltas), hidden };
}

/**
 * Between zoom 14 and 15 the plain blocks reach to the horizon, and the path above never goes there. Look low over the
 * city, turn a quarter of the way round in ten seconds, and time every frame.
 */
async function sweep() {
  const map = await theMap();
  const view = { center: [34.8, 32.0779], zoom: 14.6, pitch: 72 };
  // Seen once from both ends first, so that what is timed is drawing and not downloading.
  for (const bearing of [70, 25, -20]) { map.jumpTo({ ...view, bearing }); await settle(); }
  const deltas = [];
  let hidden = false;
  const start = await nextFrame();
  for (let last = start; last - start < 10000;) {
    const now = await nextFrame();
    deltas.push(now - last);
    last = now;
    hidden ||= document.visibilityState !== 'visible';
    map.jumpTo({ ...view, bearing: -20 + 9 * Math.min(10, (now - start) / 1000) });
  }
  return { ...frameStats(deltas), hidden };
}

/** What is in view, counted from the map's own rendered features. */
async function inView() {
  const map = await theMap();
  const features = map.queryRenderedFeatures({ layers: ['buildings-3d', 'building-parts-3d'].filter((id) => map.getLayer(id)) });
  const seen = new Map();
  // One building cut by a tile edge comes back once per tile. The tiles carry no ids, so buildings are told apart
  // by their first corner; a cut one can still count twice.
  for (const f of features) {
    const ring = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0];
    seen.set(ring[0].map((v) => v.toFixed(6)).join(), f.properties);
  }
  const known = [...seen.values()].filter((p) => p.height !== undefined || p.num_floors !== undefined).length;
  return { buildings: seen.size, knownHeightShare: seen.size ? Math.round((known / seen.size) * 1000) / 1000 : 0 };
}

async function resolution() {
  const canvas = (await theMap()).getCanvas();
  const gl = canvas.getContext('webgl2');
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    cssPx: [canvas.clientWidth, canvas.clientHeight],
    drawnPx: [gl.drawingBufferWidth, gl.drawingBufferHeight],
    devicePixelRatio,
    drawnPerScreenPixel: Math.round((gl.drawingBufferWidth / (canvas.clientWidth * devicePixelRatio)) * 100) / 100,
    edgeSamples: gl.getParameter(gl.SAMPLES),
    gpu: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    glError: gl.getError(),
  };
}

/** Checks on the page around the map. */
async function page() {
  await theMap();
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const controls = [...document.querySelectorAll('button, a[href], input, select, summary')].filter(visible);
  const named = (el) => (el.getAttribute('aria-label') || el.textContent || el.title || el.placeholder || el.labels?.[0]?.textContent || '').trim();
  // A checkbox is as large as the label that toggles it.
  const box = (el) => (el.labels?.[0] ?? el).getBoundingClientRect();
  // Links in the credits line are text in a sentence, which WCAG 2.2's target size rule leaves out.
  const targets = controls.filter((el) => !el.closest('.maplibregl-ctrl-attrib-inner'));
  const map = (await theMap()).getCanvas().getBoundingClientRect();
  let free = 0;
  const N = 40;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const at = document.elementFromPoint(map.left + ((i + 0.5) / N) * map.width, map.top + ((j + 0.5) / N) * map.height);
      if (at?.closest('.maplibregl-canvas-container')) free++;
    }
  }
  return {
    mapFreeShare: Math.round((free / (N * N)) * 1000) / 1000,
    controls: controls.length,
    unnamedControls: controls.filter((el) => !named(el)).length,
    controlsUnder24px: targets.filter((el) => { const r = box(el); return r.width < 24 || r.height < 24; }).length,
    hebrewLabels: (await theMap()).getStyle().layers.some((l) => l.type === 'symbol' && JSON.stringify(l.layout?.['text-field'] ?? '').includes('name_he')),
  };
}

const paintTimes = () => ({
  firstPaintMs: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0) || null,
  largestPaintMs: paints.lcp,
});
const heapMb = () => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null);

let kept = null;
window.__bench = {
  live, settle, pixels, fly, glide, sweep, step, inView, resolution, page, paintTimes, heapMb,
  picture: async () => pictureStats(await pixels()),
  keep: async () => { kept = await pixels(); },
  changedSinceKept: async () => { const now = await pixels(); return { buildingShare: changedShare(kept, now), ...buildingTone(kept, now) }; },
};

if (new URLSearchParams(location.search).get('bench') === 'phone') {
  const note = document.createElement('pre');
  note.style.cssText = 'position:fixed;inset:auto 8px 8px 8px;z-index:99;margin:0;padding:10px;max-height:60vh;overflow:auto;background:#000c;color:#fff;font:12px/1.4 monospace;white-space:pre-wrap;direction:ltr';
  const say = (text) => { note.textContent = text; };
  document.body.append(note);
  say('Benchmark: loading. Keep this tab open and the screen on.');
  const startedAt = Math.round(Date.now() - performance.now());
  const liveMs = await live();
  const result = { ...paintTimes(), liveMs, startedAt, liveAt: Date.now() };
  say('Benchmark: first flight, about 20 seconds.');
  result.firstFlight = await fly();
  await settle();
  say('Benchmark: second flight, about 20 seconds.');
  result.secondFlight = await fly();
  await settle();
  say('Benchmark: Explore mode, about 10 seconds.');
  result.exploreGlide = await glide();
  say('Benchmark: the wide city view, about 10 seconds.');
  result.wideSweep = await sweep();
  Object.assign(result, { resolution: await resolution(), page: await page(), inView: await inView(), heapMb: heapMb(), userAgent: navigator.userAgent });
  const sent = await fetch('/__bench/result', { method: 'POST', body: JSON.stringify(result) }).then((r) => r.ok, () => false);
  say(`${sent ? 'Done. Sent to the computer.' : 'Done, but the computer did not take the result. Copy this:'}\n${JSON.stringify(result, null, 1)}`);
}
