/**
 * Track import: read a GPX or GeoJSON file in the browser, draw it on the terrain, and hand its longest line
 * to the measure card for length and profile. The file is never uploaded anywhere.
 */
import type { GeoJSONSource } from 'maplibre-gl';
import { el, openCard } from './card';
import type { ToolContext } from './context';
import { lineLength, type LngLat } from './geodesy';
import { tt, type ToolString } from './strings';
import { parseTrack, trackBounds, TrackFileError, type TrackError } from './track';

const SOURCE = 'track';
const LAYERS = ['track-casing', 'track-line'];
/** Text files larger than this are not tracks; reading one would only freeze the tab. */
const MAX_FILE_BYTES = 30 * 1024 * 1024;
const ERROR_TEXT: Record<TrackError, ToolString> = { empty: 'trackEmpty', 'not-a-track': 'trackNotTrack', 'not-wgs84': 'trackNotWgs84', 'too-big': 'trackTooBig' };

let dropReady = false;

function removeTrack(ctx: ToolContext): void {
  for (const id of LAYERS) if (ctx.map.getLayer(id)) ctx.map.removeLayer(id);
  if (ctx.map.getSource(SOURCE)) ctx.map.removeSource(SOURCE);
}

function drawTrack(ctx: ToolContext, lines: LngLat[][]): void {
  const { map } = ctx;
  const data = { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines } } as Parameters<GeoJSONSource['setData']>[0];
  const source = map.getSource(SOURCE) as GeoJSONSource | undefined;
  if (source) {
    source.setData(data);
    return;
  }
  map.addSource(SOURCE, { type: 'geojson', data });
  const layout = { 'line-cap': 'round', 'line-join': 'round' } as const;
  map.addLayer({ id: 'track-casing', type: 'line', source: SOURCE, layout, paint: { 'line-color': '#ffffff', 'line-width': 5.5, 'line-opacity': 0.9 } });
  map.addLayer({ id: 'track-line', type: 'line', source: SOURCE, layout, paint: { 'line-color': '#1d4ed8', 'line-width': 3 } });
}

async function readFile(ctx: ToolContext, file: File, report: (key: ToolString) => void): Promise<void> {
  if (file.size > MAX_FILE_BYTES) {
    report('trackTooBig');
    return;
  }
  let track;
  try {
    track = parseTrack(await file.text());
  } catch (error) {
    if (!(error instanceof TrackFileError)) console.error(error);
    report(error instanceof TrackFileError ? ERROR_TEXT[error.reason] : 'trackNotTrack');
    return;
  }
  drawTrack(ctx, track.lines);
  const [w, s, e, n] = trackBounds(track.lines);
  ctx.showMap();
  ctx.map.fitBounds([[w, s], [e, n]], { padding: { top: 60, bottom: 260, left: 60, right: 60 }, maxZoom: 15, pitch: 45, duration: 2500 });
  const longest = track.lines.reduce((best, line) => (lineLength(line) > lineLength(best) ? line : best));
  const measure = await ctx.tool('measure');
  measure.measureLine(ctx, longest, track.name ?? file.name, track.lines.length > 1 ? `${track.lines.length} ${tt('trackLines')}` : undefined);
}

/**
 * Accept a file dropped anywhere on the page: the panel and the tool card cover part of the map, and a file
 * dropped on them would otherwise make the browser open it and leave the map. Set up the first time the tool
 * is opened, so startup carries no listeners for it.
 */
function enableDrop(ctx: ToolContext): void {
  if (dropReady) return;
  dropReady = true;
  document.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files[0];
    if (!file) return;
    e.preventDefault();
    open(ctx, file);
  });
}

/** Open the import card; with `dropped`, read that file straight away. */
export function open(ctx: ToolContext, dropped?: File): void {
  enableDrop(ctx);
  const card = openCard(tt('trackTitle'));
  const error = el('p', { class: 'tool-error' });
  const report = (key: ToolString): void => {
    error.textContent = tt(key);
  };
  const input = el('input', { type: 'file', accept: '.gpx,.geojson,.json,application/gpx+xml,application/geo+json', hidden: true });
  const choose = el('button', { type: 'button', class: 'tool-file', textContent: tt('trackChoose') });
  choose.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    error.textContent = '';
    if (file) void readFile(ctx, file, report);
  });
  card.body.append(choose, input, el('p', { class: 'tool-note', textContent: tt('trackHint') }), error);
  if (ctx.map.getSource(SOURCE)) {
    const remove = el('button', { type: 'button', textContent: tt('trackRemove') });
    remove.addEventListener('click', () => {
      removeTrack(ctx);
      remove.remove();
    });
    card.body.append(el('div', { class: 'tool-actions' }, remove));
  }
  if (dropped) void readFile(ctx, dropped, report);
}
