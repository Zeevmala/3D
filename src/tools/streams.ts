/**
 * The streams layer's own card: click a point and its rain is followed to the sea. Water moves on that way and on the rivers
 * that flow all year, and nowhere else: most of these streams are dry most of the year.
 *
 * The lines themselves are an optional layer (overlays.ts). What the trace reads, about 6 MB, is fetched at the first click.
 */
import type { GeoJSONSource, LayerSpecification } from 'maplibre-gl';
import { streamsFile } from '../config';
import { getLang } from '../i18n';
import { viewPadding } from '../panel';
import { closeCard, el, openCard, rows, type Card } from './card';
import type { ToolContext } from './context';
import { FlowLayer } from './flow-layer';
import { lineLength } from './geodesy';
import { decodeLookup, decodeNetwork, gunzip, trace, viaNames, type Lookup, type Network, type Trace } from './streams-core';
import { tt, units } from './strings';

type SourceData = Parameters<GeoJSONSource['setData']>[0];
type Position = [number, number];
const SOURCE = 'rain';
const WATER = '#1766a6';
const LAYERS: LayerSpecification[] = [
  { id: 'rain-casing', type: 'line', source: SOURCE, filter: ['==', ['get', 'role'], 'stream'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-opacity': 0.9, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 5, 14, 10] } },
  { id: 'rain-line', type: 'line', source: SOURCE, filter: ['==', ['get', 'role'], 'stream'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': WATER, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2.6, 14, 6.5] } },
  // Off the valley floor of this map, and over open ground before the first stream: dashed, and never moving.
  { id: 'rain-unsure', type: 'line', source: SOURCE, filter: ['in', ['get', 'role'], ['literal', ['unsure', 'overland']]], paint: { 'line-color': WATER, 'line-dasharray': [1.5, 1.5], 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.6, 14, 3] } },
  { id: 'rain-point', type: 'circle', source: SOURCE, filter: ['==', ['get', 'role'], 'point'], paint: { 'circle-radius': 6, 'circle-color': WATER, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } },
];

let on = false;
let flow: FlowLayer | null = null;
let card: Card | null = null;
/** The visitor's own choice; until there is one, the system's wish for less motion decides. */
let moving: boolean | null = null;
let rivers: Position[][] = [];
let found: Trace | null = null;
/** Counts clicks, so that a slow answer for an earlier one is dropped. */
let turn = 0;

const isMoving = (): boolean => moving ?? !matchMedia('(prefers-reduced-motion: reduce)').matches;

async function read(name: string): Promise<Response> {
  const response = await fetch(streamsFile(name));
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return response;
}

let network: Promise<[Network, Lookup, Uint8Array]> | null = null;
/** The network, the lookup and the fit to this terrain. A failed download is asked for again at the next click. */
function loadNetwork(): Promise<[Network, Lookup, Uint8Array]> {
  const unpacked = async (name: string): Promise<ArrayBuffer> => gunzip(await (await read(name)).arrayBuffer());
  network ??= Promise.all([unpacked('network.bin.gz').then(decodeNetwork), unpacked('lookup.bin.gz').then(decodeLookup), unpacked('fit.bin.gz').then((b) => new Uint8Array(b))])
    .catch((error: unknown) => { network = null; throw error; });
  return network;
}

/** Hand the lines that carry water to the layer that moves it. */
function setFlow(): void {
  const lines = rivers.map((line) => ({ line, from: 0 }));
  let from = 0;
  for (const part of found?.parts ?? []) {
    if (part.fits) lines.push({ line: part.line, from });
    from += lineLength(part.line);
  }
  flow?.setLines(lines);
}

function drawTrace(ctx: ToolContext, at: Position | null): void {
  const { map } = ctx;
  const line = (role: string, coordinates: Position[]): object => ({ type: 'Feature', properties: { role }, geometry: { type: 'LineString', coordinates } });
  const features: object[] = (found?.parts ?? []).map((part) => line(part.fits ? 'stream' : 'unsure', part.line));
  if (found?.overland) features.push(line('overland', found.overland));
  if (at) features.push({ type: 'Feature', properties: { role: 'point' }, geometry: { type: 'Point', coordinates: at } });
  const data = { type: 'FeatureCollection', features } as SourceData;
  if (map.getSource(SOURCE)) (map.getSource(SOURCE) as GeoJSONSource).setData(data);
  else {
    map.addSource(SOURCE, { type: 'geojson', data });
    const ground = ['buildings-flat', 'streams-flow'].find((id) => map.getLayer(id));
    // A circle is no ground layer: see overlays.ts on what one costs between two that are.
    for (const layer of LAYERS) map.addLayer(layer, layer.type === 'circle' ? 'streams-names' : ground);
  }
  setFlow();
}

function clearTrace(ctx: ToolContext): void {
  turn++;
  found = null;
  for (const { id } of LAYERS) if (ctx.map.getLayer(id)) ctx.map.removeLayer(id);
  if (ctx.map.getSource(SOURCE)) ctx.map.removeSource(SOURCE);
  setFlow();
}

function motionButton(): HTMLButtonElement {
  const name = (): string => tt(isMoving() ? 'streamsPause' : 'streamsPlay');
  const button = el('button', { type: 'button', class: 'streams-motion', textContent: name() });
  button.addEventListener('click', () => {
    moving = !isMoving();
    flow?.setRunning(moving);
    button.textContent = name();
  });
  return button;
}

function wholeWay(ctx: ToolContext, way: Trace): HTMLButtonElement {
  const button = el('button', { type: 'button', textContent: tt('streamsWhole') });
  button.addEventListener('click', () => {
    const points = [...(way.overland ?? []), ...way.parts.flatMap((part) => part.line)];
    const [lng, lat] = [0, 1].map((k) => points.map((p) => p[k]));
    // A loop and not Math.min(...): a way to the sea can have thousands of points.
    const range = (v: number[]): [number, number] => v.reduce(([lo, hi], x) => [Math.min(lo, x), Math.max(hi, x)], [Infinity, -Infinity]);
    const [[w, e], [s, n]] = [range(lng), range(lat)];
    const padding = viewPadding();
    // The card stays open under the way.
    const { height } = ctx.map.getContainer().getBoundingClientRect();
    padding.bottom = Math.max(padding.bottom, Math.min(height * 0.55, height - (card?.body.getBoundingClientRect().top ?? height) + 70));
    ctx.map.fitBounds([[w, s], [e, n]], { padding, pitch: 45, maxZoom: 13, duration: 2500 });
  });
  return button;
}

/** Fill the card, opening it if it is not there. */
function say(ctx: ToolContext, ...content: Node[]): void {
  if (!card) {
    ctx.showMap();
    card = openCard(tt('streamsTitle'), () => { card = null; clearTrace(ctx); });
  }
  card.body.replaceChildren(...content);
}
const note = (key: Parameters<typeof tt>[0], className = 'tool-note'): HTMLElement => el('p', { class: className, textContent: tt(key) });

/** Follow the rain of a point. Click-for-info hands the click over while the layer is on. */
export async function traceAt(ctx: ToolContext, { lng, lat }: { lng: number; lat: number }): Promise<void> {
  const mine = ++turn;
  if (!network) say(ctx, note('streamsLoading'));
  let way: Trace | null;
  try {
    const [streams, lookup, fit] = await loadNetwork();
    way = trace(lookup, streams, fit, lng, lat);
  } catch (error) {
    console.error('streams:', error);
    if (on && mine === turn) say(ctx, note('streamsFailed', 'tool-error'));
    return;
  }
  if (!on || mine !== turn) return;
  found = way;
  drawTrace(ctx, [lng, lat]);
  if (!way) {
    say(ctx, note('streamsNone'), el('div', { class: 'tool-actions' }, motionButton()));
    return;
  }
  const km = way.distKm < 99.95 ? way.distKm.toFixed(1) : String(Math.round(way.distKm));
  const facts: [string, string][] = [[tt('streamsReaches'), tt(`dest${way.dest}` as Parameters<typeof tt>[0])], [tt('streamsDistance'), `${km} ${units()?.km ?? 'km'}`]];
  const via = viaNames(way.via, getLang());
  // The arrow points the way the text runs.
  if (via.length) facts.push([tt('streamsVia'), via.join(getLang() === 'he' ? ' ← ' : ' → ')]);
  say(ctx, rows(facts),
    ...(way.overland ? [] : [note('streamsDirect')]),
    ...(way.parts.some((part) => !part.fits) ? [note('streamsUnsure')] : []),
    note('streamsNote'),
    el('div', { class: 'tool-actions' }, ...(way.overland ? [wholeWay(ctx, way)] : []), motionButton()));
}

/** The layer was switched on or off (overlays.ts). */
export function show(ctx: ToolContext, visible: boolean): void {
  if (visible === on) return;
  on = visible;
  const { map } = ctx;
  if (!on) {
    if (card) closeCard();
    else clearTrace(ctx);
    if (map.getLayer('streams-flow')) map.removeLayer('streams-flow');
    flow = null;
    return;
  }
  flow = new FlowLayer();
  flow.setRunning(isMoving());
  map.addLayer(flow, 'streams-names');
  setFlow();
  if (!rivers.length) {
    read('rivers.json').then((r) => r.json()).then((lines: Position[][]) => { rivers = lines; setFlow(); })
      .catch((error) => console.error('streams:', error));
  }
  if (!document.documentElement.classList.contains('embed')) say(ctx, note('streamsHint'), note('streamsNote'), el('div', { class: 'tool-actions' }, motionButton()));
}
