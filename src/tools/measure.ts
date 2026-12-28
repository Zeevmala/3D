/**
 * Measure and profile: one line tool. Click to draw; the card shows the geodesic length, the area once the
 * line is closed, and an elevation profile read from the terrain tiles. Track import hands its line to the
 * same card.
 */
import type { GeoJSONSource, MapMouseEvent } from 'maplibre-gl';
import { TERRAIN_MAXZOOM, TERRAIN_MINZOOM, TERRAIN_TILE_SIZE, TERRAIN_TILES } from '../config';
import { closeCard, el, openCard, rows, type Card } from './card';
import type { ToolContext } from './context';
import { DemSampler, pickZoom, pixelSizeMetres, type DemTile } from './dem';
import { formatArea, formatDistance, lineLength, ringArea, sampleLine, type LngLat } from './geodesy';
import { profileShape, profileStats } from './profile';
import { tt, units } from './strings';

/** What a GeoJSON source accepts; taken from MapLibre's own signature so no extra type package is needed. */
type SourceData = Parameters<GeoJSONSource['setData']>[0];
const SOURCE = 'measure';
const LAYERS = ['measure-fill', 'measure-line', 'measure-points', 'measure-cursor'];
const ACCENT = '#b9564f';
/** A click this close to the first point (CSS pixels) closes the shape. */
const CLOSE_PX = 16;
/** A profile never needs more points than it has pixels to draw them in. */
const MAX_SAMPLES = 400;
/** Tiles a profile may read; a longer line reads a coarser zoom instead (see pickZoom). */
const MAX_TILES = 16;
const SVG = 'http://www.w3.org/2000/svg';
const VIEW_W = 320, VIEW_H = 96;

/** Fetch one terrain tile and read its pixels. The tiles the map has drawn come from the browser's cache. */
async function loadTerrainTile(z: number, x: number, y: number): Promise<DemTile | null> {
  const response = await fetch(TERRAIN_TILES.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)));
  // Outside the coverage of a zoom level the tile does not exist; the sampler then asks for its parent.
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`terrain tile ${z}/${x}/${y}: HTTP ${response.status}`);
  // No colour management and no alpha premultiplication: the pixel values are numbers, not colours.
  const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('no 2D canvas');
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  return { width: pixels.width, height: pixels.height, data: pixels.data };
}

const sampler = new DemSampler(loadTerrainTile, TERRAIN_MINZOOM);

interface Session {
  ctx: ToolContext;
  card: Card;
  points: LngLat[];
  closed: boolean;
  /** False for an imported track: it is shown and profiled, but clicks do not edit it. */
  editable: boolean;
  /** Counts profile requests, so a slow answer for an older line is dropped. */
  turn: number;
  summary: HTMLElement;
  profile: HTMLElement;
  undo: HTMLButtonElement | null;
  timer: number;
}
let session: Session | null = null;
/** The line drawn last. Closing the card, with Esc or for another tool, does not lose it; Clear does. */
let kept: { points: LngLat[]; closed: boolean } = { points: [], closed: false };

function ensureLayers(ctx: ToolContext): void {
  const { map } = ctx;
  if (map.getSource(SOURCE)) return;
  map.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'measure-fill', type: 'fill', source: SOURCE, filter: ['==', ['get', 'role'], 'area'], paint: { 'fill-color': ACCENT, 'fill-opacity': 0.18 } });
  map.addLayer({
    id: 'measure-line', type: 'line', source: SOURCE, filter: ['==', ['get', 'role'], 'line'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ACCENT, 'line-width': 3 },
  });
  map.addLayer({
    id: 'measure-points', type: 'circle', source: SOURCE, filter: ['==', ['get', 'role'], 'vertex'],
    paint: { 'circle-radius': 4.5, 'circle-color': '#ffffff', 'circle-stroke-color': ACCENT, 'circle-stroke-width': 2 },
  });
  map.addLayer({
    id: 'measure-cursor', type: 'circle', source: SOURCE, filter: ['==', ['get', 'role'], 'cursor'],
    paint: { 'circle-radius': 6, 'circle-color': '#2a2622', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
  });
}

function removeLayers(ctx: ToolContext): void {
  for (const id of LAYERS) if (ctx.map.getLayer(id)) ctx.map.removeLayer(id);
  if (ctx.map.getSource(SOURCE)) ctx.map.removeSource(SOURCE);
}

function draw(s: Session, cursor: LngLat | null = null): void {
  const features: object[] = [];
  const line = s.closed ? [...s.points, s.points[0]] : s.points;
  if (s.editable) {
    if (s.closed) features.push({ type: 'Feature', properties: { role: 'area' }, geometry: { type: 'Polygon', coordinates: [line] } });
    if (line.length >= 2) features.push({ type: 'Feature', properties: { role: 'line' }, geometry: { type: 'LineString', coordinates: line } });
    for (const p of s.points) features.push({ type: 'Feature', properties: { role: 'vertex' }, geometry: { type: 'Point', coordinates: p } });
  }
  if (cursor) features.push({ type: 'Feature', properties: { role: 'cursor' }, geometry: { type: 'Point', coordinates: cursor } });
  (s.ctx.map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features } as SourceData);
}

/** The line as measured: with the closing segment when the shape is closed. */
const path = (s: Session): LngLat[] => (s.closed ? [...s.points, s.points[0]] : s.points);

function renderSummary(s: Session): void {
  const line = path(s);
  const pairs: [string, string][] = [];
  if (line.length >= 2) pairs.push([s.closed ? tt('perimeter') : tt('length'), formatDistance(lineLength(line), units())]);
  if (s.closed) pairs.push([tt('area'), formatArea(ringArea(s.points), units())]);
  s.summary.replaceChildren(pairs.length ? rows(pairs) : el('p', { class: 'tool-note', textContent: tt('measureHint') }));
  if (s.undo) s.undo.disabled = !s.points.length;
}

async function renderProfile(s: Session): Promise<void> {
  const turn = ++s.turn;
  const line = path(s);
  if (line.length < 2 || lineLength(line) === 0) {
    s.profile.replaceChildren();
    return;
  }
  s.profile.replaceChildren(el('p', { class: 'tool-note', textContent: tt('profileLoading') }));
  const length = lineLength(line);
  // Zoom from a coarse walk of the line, then one sample per terrain pixel at that zoom, up to the drawing's width.
  const zoom = pickZoom(sampleLine(line, 64).map((p) => p.point), TERRAIN_MINZOOM, TERRAIN_MAXZOOM, MAX_TILES);
  const pixel = pixelSizeMetres(line[0][1], zoom, TERRAIN_TILE_SIZE);
  const samples = sampleLine(line, Math.min(MAX_SAMPLES, Math.ceil(length / pixel) + 1));
  let elevations: (number | null)[];
  try {
    elevations = await sampler.elevations(samples.map((p) => p.point), zoom);
  } catch (error) {
    console.error(error);
    if (session === s && turn === s.turn) s.profile.replaceChildren(el('p', { class: 'tool-error', textContent: tt('profileFailed') }));
    return;
  }
  if (session !== s || turn !== s.turn) return;
  const stats = profileStats(elevations);
  if (!stats) {
    s.profile.replaceChildren(el('p', { class: 'tool-note', textContent: tt('profileNone') }));
    return;
  }

  const along = samples.map((p) => p.along);
  const shape = profileShape(along, elevations, VIEW_W, VIEW_H);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${VIEW_W} ${VIEW_H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${tt('lowest')} ${Math.round(stats.min)} ${tt('metres')}, ${tt('highest')} ${Math.round(stats.max)} ${tt('metres')}`);
  const part = (name: string, attrs: Record<string, string>): SVGElement => {
    const node = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    svg.append(node);
    return node;
  };
  part('path', { class: 'profile-area', d: shape.area });
  part('path', { class: 'profile-line', d: shape.line });
  const cursor = part('line', { class: 'profile-cursor', y1: '0', y2: String(VIEW_H), x1: '-10', x2: '-10' });
  const readout = el('div', { class: 'profile-readout', dir: 'auto' });

  const point = (e: PointerEvent): void => {
    const box = svg.getBoundingClientRect();
    const i = shape.indexAt(((e.clientX - box.left) / box.width) * VIEW_W);
    const x = String((along[i] / (along[along.length - 1] || 1)) * VIEW_W);
    cursor.setAttribute('x1', x);
    cursor.setAttribute('x2', x);
    const elevation = elevations[i];
    readout.textContent = `${formatDistance(along[i], units())} · ${elevation !== null ? `${Math.round(elevation)} ${tt('metres')}` : '?'}`;
    draw(s, samples[i].point);
  };
  svg.addEventListener('pointermove', point);
  svg.addEventListener('pointerdown', point);
  svg.addEventListener('pointerleave', () => {
    cursor.setAttribute('x1', '-10');
    cursor.setAttribute('x2', '-10');
    readout.textContent = '';
    draw(s);
  });

  s.profile.replaceChildren(
    el('div', { class: 'profile' }, svg as unknown as Node),
    readout,
    rows([
      [tt('lowest'), `${Math.round(stats.min)} ${tt('metres')}`],
      [tt('highest'), `${Math.round(stats.max)} ${tt('metres')}`],
      [tt('climb'), `${Math.round(stats.climb)} ${tt('metres')}`],
      [tt('descent'), `${Math.round(stats.descent)} ${tt('metres')}`],
    ]),
    el('p', { class: 'tool-note', textContent: tt('profileNote') }),
  );
}

function refresh(s: Session): void {
  draw(s);
  renderSummary(s);
  // A burst of clicks draws one profile, for the line as it stands when the clicking pauses.
  clearTimeout(s.timer);
  s.timer = window.setTimeout(() => void renderProfile(s), 200);
}

function onClick(s: Session, e: MapMouseEvent): void {
  if (s.closed) return;
  // The second click of a double-click lands on the first: one point, not two.
  const last = s.points[s.points.length - 1];
  if (last) {
    const at = s.ctx.map.project(last);
    if (Math.hypot(at.x - e.point.x, at.y - e.point.y) < 3) return;
  }
  if (s.points.length >= 3) {
    const first = s.ctx.map.project(s.points[0]);
    if (Math.hypot(first.x - e.point.x, first.y - e.point.y) <= CLOSE_PX) {
      s.closed = true;
      refresh(s);
      return;
    }
  }
  s.points.push([e.lngLat.lng, e.lngLat.lat]);
  refresh(s);
}

function start(ctx: ToolContext, title: string, editable: boolean, points: LngLat[], closed = false): Session {
  const card = openCard(title, () => {
    if (session !== s) return;
    session = null;
    if (editable) kept = { points: s.points, closed: s.closed };
    clearTimeout(s.timer);
    ctx.takeClicks(null);
    if (editable) ctx.map.doubleClickZoom.enable();
    removeLayers(ctx);
  });
  const summary = el('div');
  const profile = el('div');
  card.body.append(summary, profile);
  const s: Session = { ctx, card, points, closed, editable, turn: 0, summary, profile, undo: null, timer: 0 };
  if (editable) {
    const undo = el('button', { type: 'button', textContent: tt('undo') });
    undo.addEventListener('click', () => {
      if (s.closed) s.closed = false;
      else s.points.pop();
      refresh(s);
    });
    const clear = el('button', { type: 'button', textContent: tt('clear') });
    clear.addEventListener('click', () => {
      s.points.length = 0;
      s.closed = false;
      refresh(s);
    });
    s.undo = undo;
    card.body.append(el('div', { class: 'tool-actions' }, undo, clear));
    ctx.takeClicks((e) => onClick(s, e));
    // A double-click would zoom the map under the line being drawn.
    ctx.map.doubleClickZoom.disable();
  }
  session = s;
  ensureLayers(ctx);
  refresh(s);
  return s;
}

/** Open the tool for drawing, with the line it was closed on. */
export function open(ctx: ToolContext): void {
  ctx.showMap();
  // First, so that a card already open on a line hands that line over.
  closeCard();
  start(ctx, tt('measureTitle'), true, kept.points, kept.closed);
}

/**
 * Show length and profile for a line that is already on the map (an imported track).
 *
 * @param line   WGS84 longitude and latitude
 * @param title  the card's title, for example the track's name
 * @param note   an extra line of text above the numbers
 */
export function measureLine(ctx: ToolContext, line: LngLat[], title: string, note?: string): void {
  const s = start(ctx, title || tt('measureTitle'), false, line);
  if (note) s.card.body.prepend(el('p', { class: 'tool-note', textContent: note }));
}
