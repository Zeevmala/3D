// A stand-in page and map for the tool tests (tests/tools.test.mjs).
//
// The tools are browser code. There is no browser in CI, so this gives them just enough of a document and of
// a MapLibre map to run their wiring: elements that hold children, text and listeners, and a map that records
// what it is asked to do. It checks that a tool opens, reacts and cleans up; it cannot check what is drawn.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'maplibre-gl') return { url: new URL('./maplibre-stub.mjs', import.meta.url).href, shortCircuit: true };
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      // The app's modules import each other without a file extension (Vite resolves that).
      if (specifier.startsWith('.')) return nextResolve(`${specifier}.ts`, context);
      throw error;
    }
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  },
});

class Emitter {
  listeners = new Map();
  addEventListener(type, fn, options) {
    const list = this.listeners.get(type) ?? [];
    list.push({ fn, once: !!options?.once });
    this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((l) => l.fn !== fn));
  }
  dispatchEvent(given) {
    // A real Event (Node has the class) has a read-only target; carry its fields on a plain object instead.
    const event = given.target === undefined ? given : { type: given.type, bubbles: given.bubbles, key: given.key, code: given.code, repeat: given.repeat, ctrlKey: given.ctrlKey, shiftKey: given.shiftKey, target: given.target ?? this, preventDefault() { given.preventDefault?.(); } };
    event.target ??= this;
    for (const l of [...(this.listeners.get(event.type) ?? [])]) {
      if (l.once) this.removeEventListener(event.type, l.fn);
      l.fn(event);
    }
    if (event.bubbles && this.parent) this.parent.dispatchEvent(event);
    return true;
  }
}

export class FakeElement extends Emitter {
  children = [];
  parent = null;
  attributes = {};
  dataset = {};
  style = {};
  hidden = false;
  className = '';
  value = '';
  ownText = '';
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
  }
  get textContent() {
    return this.ownText + this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
  }
  set textContent(text) {
    this.children = [];
    this.ownText = String(text);
  }
  get isConnected() {
    return this === document.body || !!this.parent?.isConnected;
  }
  get classList() {
    const names = () => (this.className ?? '').split(/\s+/).filter(Boolean);
    return {
      contains: (name) => names().includes(name),
      toggle: (name, on = !names().includes(name)) => { this.className = [...names().filter((n) => n !== name), ...(on ? [name] : [])].join(' '); return on; },
    };
  }
  get id() { return this.attributes.id ?? ''; }
  set id(value) { this.attributes.id = value; }
  append(...nodes) {
    for (const node of nodes) {
      if (typeof node !== 'string') {
        node.parent?.children.splice(node.parent.children.indexOf(node), 1);
        node.parent = this;
      }
      this.children.push(node);
    }
  }
  prepend(...nodes) {
    const rest = this.children;
    this.children = [];
    this.append(...nodes);
    this.children.push(...rest);
  }
  replaceChildren(...nodes) {
    for (const child of this.children) if (typeof child !== 'string') child.parent = null;
    this.children = [];
    this.ownText = '';
    this.append(...nodes);
  }
  remove() {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  click() { this.dispatchEvent({ type: 'click', bubbles: true, preventDefault() {} }); }
  focus() { this.dispatchEvent({ type: 'focus' }); }
  select() { this.selected = true; }
  scrollIntoView() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 320, height: 96 }; }
  closest(selector) {
    for (let node = this; node; node = node.parent) if (matches(node, selector)) return node;
    return null;
  }
  /** Every element below this one, depth first. */
  *descendants() {
    for (const child of this.children) {
      if (typeof child === 'string') continue;
      yield child;
      yield* child.descendants();
    }
  }
  querySelectorAll(selector) { return [...this.descendants()].filter((node) => matches(node, selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  /** Canvas: a 2D context that hands back `canvasPixels` and records what is drawn. */
  getContext() {
    const canvas = this;
    return {
      drawImage(source) { canvas.drawn = source; },
      getImageData: (x, y, width, height) => ({ width, height, data: FakeElement.canvasPixels(width, height) }),
      measureText: (text) => ({ width: text.length * 6 }),
      fillRect() {},
      fillText(text) { canvas.text = text; },
    };
  }
  toBlob(callback) { callback({ size: 1, type: 'image/png' }); }
  static canvasPixels = (width, height) => new Uint8Array(width * height * 4);
}

/** The few selector shapes the tools use: tag, #id, .class, [attr], [attr=value] and combinations of them. */
function matches(node, selector) {
  return selector.split(',').some((one) => {
    const s = one.trim();
    const tag = /^[a-z0-9]+/i.exec(s)?.[0];
    if (tag && node.tagName !== tag.toUpperCase()) return false;
    for (const [, id] of s.matchAll(/#([\w-]+)/g)) if (node.id !== id) return false;
    for (const [, cls] of s.matchAll(/\.([\w-]+)/g)) if (!node.className.split(/\s+/).includes(cls)) return false;
    for (const [, name, value] of s.matchAll(/\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\]/g)) {
      const actual = name === 'hidden' ? (node.hidden ? '' : null)
        : name.startsWith('data-') ? node.dataset[name.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())] ?? null
        : node.getAttribute(name);
      if (actual === null || actual === undefined || (value !== undefined && actual !== value)) return false;
    }
    return true;
  });
}

/** A fresh page: empty body, address `href`. Returns the document. */
export function resetPage(href = 'https://example.org/3D/') {
  const doc = new Emitter();
  doc.body = new FakeElement('body');
  doc.documentElement = new FakeElement('html');
  doc.baseURI = href.replace(/[?#].*$/, '');
  doc.createElement = (tag) => new FakeElement(tag);
  doc.createElementNS = (_ns, tag) => new FakeElement(tag);
  doc.querySelectorAll = (selector) => doc.body.querySelectorAll(selector);
  doc.querySelector = (selector) => doc.body.querySelector(selector);
  globalThis.document = doc;
  globalThis.window = globalThis;
  const url = new URL(href);
  globalThis.location = { href: url.href, origin: url.origin, pathname: url.pathname, search: url.search, hash: url.hash };
  globalThis.history = {
    state: null,
    replaceState(_state, _title, address) {
      const next = new URL(address, location.href);
      Object.assign(location, { href: next.href, pathname: next.pathname, search: next.search, hash: next.hash });
    },
  };
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { text: '', async writeText(text) { this.text = text; } } }, configurable: true, writable: true });
  return doc;
}

/** A map that records what it is asked to do. Screen pixels are 1000 per degree, north up, origin at 34 E, 33 N. */
export class FakeMap {
  calls = [];
  layers = new Map();
  sources = new Map();
  handlers = new Map();
  rendered = [];          // what queryRenderedFeatures answers
  zoom = 14;
  center = { lng: 34.78, lat: 32.08 };
  doubleClickZoom = { enabled: true, enable: () => { this.doubleClickZoom.enabled = true; }, disable: () => { this.doubleClickZoom.enabled = false; } };
  canvas = Object.assign(new FakeElement('canvas'), { width: 800, height: 600, clientWidth: 800 });
  container = new FakeElement('div');

  record(name, ...args) { this.calls.push([name, ...args]); return this; }
  called(name) { return this.calls.filter((c) => c[0] === name); }
  on(type, fn) { this.handlers.set(type, [...(this.handlers.get(type) ?? []), { fn }]); return this; }
  once(type, fn) { this.handlers.set(type, [...(this.handlers.get(type) ?? []), { fn, once: true }]); return this; }
  off(type, fn) { this.handlers.set(type, (this.handlers.get(type) ?? []).filter((h) => h.fn !== fn)); return this; }
  fire(type, event = {}) {
    for (const h of [...(this.handlers.get(type) ?? [])]) {
      if (h.once) this.off(type, h.fn);
      h.fn(event);
    }
  }
  getCanvas() { return this.canvas; }
  getContainer() { return this.container; }
  getZoom() { return this.zoom; }
  getCenter() { return this.center; }
  getBearing() { return 0; }
  getPitch() { return 60; }
  getTerrain() { return { source: 'dem-terrain', exaggeration: 1.5 }; }
  queryTerrainElevation() { return 300; }
  project([lng, lat]) { return { x: (lng - 34) * 1000, y: (33 - lat) * 1000 }; }
  /** A click event at a place, as MapLibre would build it. */
  clickAt(lng, lat) { return { lngLat: { lng, lat }, point: this.project([lng, lat]) }; }
  getLayer(id) { return this.layers.get(id); }
  /** Inserts below `before`, as MapLibre does; `layers` keeps the drawing order. */
  addLayer(layer, before) {
    const rest = before === undefined ? [] : [...this.layers].slice([...this.layers.keys()].indexOf(before));
    if (before !== undefined && !this.layers.has(before)) throw new Error(`no layer ${before}`);
    for (const [id] of rest) this.layers.delete(id);
    this.layers.set(layer.id, layer);
    for (const [id, l] of rest) this.layers.set(id, l);
    return this.record('addLayer', layer.id);
  }
  removeLayer(id) { this.layers.delete(id); return this.record('removeLayer', id); }
  getFilter(id) { return this.layers.get(id)?.filter; }
  setFilter(id, filter) { this.layers.get(id).filter = filter; return this.record('setFilter', id, filter); }
  setLayoutProperty(id, name, value) { const l = this.layers.get(id); l.layout = { ...l.layout, [name]: value }; return this.record('setLayoutProperty', id, name, value); }
  getLayoutProperty(id, name) { return this.layers.get(id)?.layout?.[name]; }
  getSource(id) { return this.sources.get(id); }
  addSource(id, spec) { this.sources.set(id, { ...spec, setData(data) { this.data = data; } }); return this.record('addSource', id); }
  removeSource(id) { this.sources.delete(id); return this.record('removeSource', id); }
  queryRenderedFeatures(geometry, options) { this.record('queryRenderedFeatures', geometry, options); return this.rendered.filter((f) => options.layers.includes(f.layer.id)); }
  setPaintProperty(...args) { return this.record('setPaintProperty', ...args); }
  setSky(sky) { return this.record('setSky', sky); }
  setLight(light) { return this.record('setLight', light); }
  flyTo(...args) { return this.record('flyTo', ...args); }
  easeTo(...args) { return this.record('easeTo', ...args); }
  fitBounds(...args) { return this.record('fitBounds', ...args); }
  jumpTo(...args) { this.record('jumpTo', ...args); this.fire('moveend'); return this; }
  stop() { return this.record('stop'); }
  areTilesLoaded() { return true; }
  triggerRepaint() { this.record('triggerRepaint'); this.fire('render'); }
}

/** The context the page hands the tools (ui.ts builds the real one the same way). */
export function makeContext(map, modules) {
  const loaded = new Set();
  const ctx = {
    map,
    clickTaker: null,
    viewChanges: 0,
    tool: async (name) => { loaded.add(name); return modules[name](); },
    isLoaded: (name) => loaded.has(name),
    takeClicks(handler) { ctx.clickTaker = handler; },
    viewChanged() { ctx.viewChanges += 1; },
    showMap() {},
  };
  return ctx;
}

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** All the text in an element, for assertions. */
export const text = (node) => node.textContent;
