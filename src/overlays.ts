import type { ExpressionSpecification, FilterSpecification, LayerSpecification, Map as MlMap } from 'maplibre-gl';
import type { PMTiles } from 'pmtiles';
import { BASE_TILES, DETAIL_BOUNDS, streamsFile } from './config';
import { getLang, type Lang } from './i18n';
import { FIRST_LABEL_LAYER } from './style';
import type { ToolContext } from './tools/context';

/**
 * Optional layers the visitor switches on: marked trails, bike tracks, forest reserves, drainage sub-basins.
 *
 * All but the streams: their data sits in base.pmtiles next to the base map, so the tiles are already downloaded (tiles.ts shares
 * them). Each overlay still gets its own source, added the first time it is switched on: the source carries
 * the overlay's maximum zoom and its credit, and MapLibre shows a credit only while a layer of that source
 * is visible. Until then an overlay costs nothing.
 *
 * This module is loaded with import() after the map has drawn, so it stays outside the startup budget.
 */
export interface Overlay {
  id: string;
  /** Here and not in i18n.ts, which is startup code. */
  label: Record<Lang, string>;
  /** Layer inside base.pmtiles; the overlay is offered only when the archive has it. */
  sourceLayer?: string;
  /** Tile address of an overlay with an archive of its own. pages.yml refuses to deploy without that archive. */
  tiles?: string;
  minzoom: number;
  maxzoom: number;
  attribution?: string;
  /** Existing style layer to draw below; the first one present is used. */
  below: string[];
  layers: LayerSpecification[];
  /** What else happens when it is switched on or off. */
  shown?: (ctx: ToolContext, visible: boolean) => void;
}

let context: ToolContext | undefined;
/** The page's own context, handed over once by interface.ts. */
export const giveContext = (ctx: ToolContext): void => { context = ctx; };

const OSM = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>';
const MOAG = 'Ministry of Agriculture (Israel)';
const UNDER_BUILDINGS = ['buildings-flat', 'label-hood'];

/** National and regional routes against local ones: the same marks, one tier thinner. */
const byRoute = (major: number, local: number): ExpressionSpecification => ['case', ['==', ['get', 'major'], true], major, local];
/** Streams by Strahler order, 1 (a stream with no tributary) to 5 and over. */
const byOrder = <T extends number | string>(...values: [T, T, T, T, T]): ExpressionSpecification =>
  ['match', ['get', 'order'], 1, values[0], 2, values[1], 3, values[2], 4, values[3], values[4]] as ExpressionSpecification;
const RIVER = '#2f7fb8';
const RIVER_WIDTH: ExpressionSpecification = ['interpolate', ['exponential', 1.5], ['zoom'], 7, 1, 11, 2.6, 14, 5, 17, 10];
const sourceId = (id: string): string => `overlay-${id}`;

export const OVERLAYS: Overlay[] = [
  {
    id: 'trails',
    label: { he: 'שבילים מסומנים', en: 'Marked trails' },
    sourceLayer: 'trails',
    minzoom: 8,
    maxzoom: 14,
    attribution: OSM,
    below: UNDER_BUILDINGS,
    layers: [
      {
        // The trail committee's mark is white-colour-white: a white casing under the coloured line.
        id: 'trails-casing',
        type: 'line',
        source: sourceId('trails'),
        'source-layer': 'trails',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 10, byRoute(0.9, 0), 11, 0.9],
          'line-width': ['interpolate', ['linear'], ['zoom'], 8, byRoute(1.8, 1), 14, byRoute(5, 3.4), 17, byRoute(8, 5.6)],
          // Two marks on one path are drawn side by side: `offset` is in line widths from the centre.
          'line-offset': ['interpolate', ['linear'], ['zoom'], 8, ['*', ['to-number', ['get', 'offset'], 0], 1.8], 14, ['*', ['to-number', ['get', 'offset'], 0], 5], 17, ['*', ['to-number', ['get', 'offset'], 0], 8]],
        },
      },
      {
        id: 'trails',
        type: 'line',
        source: sourceId('trails'),
        'source-layer': 'trails',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['to-color', ['get', 'colour'], '#7a5c3e'],
          // Local marks come in with zoom instead of appearing at 10.
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 10, byRoute(1, 0), 11, 1],
          'line-width': ['interpolate', ['linear'], ['zoom'], 8, byRoute(0.9, 0.5), 14, byRoute(2.6, 1.6), 17, byRoute(4.5, 2.8)],
          'line-offset': ['interpolate', ['linear'], ['zoom'], 8, ['*', ['to-number', ['get', 'offset'], 0], 1.8], 14, ['*', ['to-number', ['get', 'offset'], 0], 5], 17, ['*', ['to-number', ['get', 'offset'], 0], 8]],
        },
      },
    ],
  },
  {
    id: 'bike',
    label: { he: 'שבילי אופניים', en: 'Bike tracks' },
    sourceLayer: 'roads',
    minzoom: 6,
    maxzoom: 14,
    attribution: OSM,
    below: UNDER_BUILDINGS,
    layers: [
      {
        id: 'bike-tracks',
        type: 'line',
        source: sourceId('bike'),
        'source-layer': 'roads',
        minzoom: 11,
        filter: ['==', ['get', 'kind'], 'cycle'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#0f7c8a', 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 11, 0.8, 14, 2, 17, 4.5] },
      },
    ],
  },
  {
    id: 'forest',
    label: { he: 'שמורות יער', en: 'Forest reserves' },
    sourceLayer: 'forest_reserves',
    minzoom: 8,
    maxzoom: 12,
    attribution: MOAG,
    below: ['waterways'],
    layers: [
      { id: 'forest-reserves', type: 'fill', source: sourceId('forest'), 'source-layer': 'forest_reserves', paint: { 'fill-color': '#1b5e20', 'fill-opacity': 0.26 } },
      { id: 'forest-reserves-edge', type: 'line', source: sourceId('forest'), 'source-layer': 'forest_reserves', paint: { 'line-color': '#1b5e20', 'line-opacity': 0.7, 'line-width': 0.8 } },
    ],
  },
  {
    id: 'basins',
    label: { he: 'תת-אגני ניקוז', en: 'Drainage sub-basins' },
    sourceLayer: 'sub_basins',
    minzoom: 8,
    maxzoom: 12,
    attribution: MOAG,
    below: ['roads-minor-casing'],
    layers: [
      // Drawn with no fill, but present: a click inside a basin, not only on its outline, can then name it (tools/info.ts).
      { id: 'sub-basins-area', type: 'fill', source: sourceId('basins'), 'source-layer': 'sub_basins', paint: { 'fill-color': '#1565c0', 'fill-opacity': 0 } },
      {
        id: 'sub-basins',
        type: 'line',
        source: sourceId('basins'),
        'source-layer': 'sub_basins',
        paint: { 'line-color': '#1565c0', 'line-opacity': 0.75, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 13, 1.4] },
      },
    ],
  },
  {
    // The derived network takes the place of OpenStreetMap's waterways, so that a stream is drawn once. Where a derived
    // stretch lies off the valley floor it is not in the tiles, and the OpenStreetMap line is (pipeline/09_streams.py).
    id: 'streams',
    label: { he: 'נחלים ומסלול הגשם', en: 'Streams and rain trace' },
    tiles: `pmtiles://${streamsFile('streams.pmtiles')}/{z}/{x}/{y}`,
    minzoom: 5,
    maxzoom: 12,
    attribution: `Streams: <a href="https://github.com/Zeevmala/3D-hydrology" target="_blank" rel="noopener">3D-hydrology</a>, produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. ${OSM}`,
    below: ['trails-casing', 'bike-tracks', ...UNDER_BUILDINGS],
    shown: (ctx, visible) => void import('./tools/streams').then((streams) => streams.show(ctx, visible)).catch((e) => console.error('streams:', e)),
    layers: [
      // The base steps back under a veil of its own paper; none of its layers is touched.
      { id: 'streams-veil', type: 'background', paint: { 'background-color': '#f2f0ea', 'background-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.34, 15, 0.12] } },
      {
        id: 'streams-osm', type: 'line', source: sourceId('streams'), 'source-layer': 'osm',
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': '#6fa9cf',
          'line-dasharray': ['case', ['==', ['get', 'intermittent'], true], ['literal', [3, 2]], ['literal', [1, 0]]],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.2, 14, 0.55],
          'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 8, 0.4, 14, 1.1, 16, 2.3],
        },
      },
      {
        id: 'streams', type: 'line', source: sourceId('streams'), 'source-layer': 'streams',
        layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'order'] },
        paint: {
          'line-color': byOrder('#7db4d8', '#66a5cf', '#4f95c4', '#3a86b9', '#2877ac'),
          // A tier comes in over one zoom step from where its tiles start.
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 6, byOrder(0, 0, 0, 0, 0.95), 7, byOrder(0, 0, 0, 0.9, 0.95), 8, byOrder(0, 0, 0, 0.9, 0.95),
            9, byOrder(0, 0, 0.85, 0.9, 0.95), 10, byOrder(0, 0, 0.85, 0.9, 0.95), 11, byOrder(0, 0.8, 0.85, 0.9, 0.95), 12, byOrder(0.75, 0.8, 0.85, 0.9, 0.95)],
          'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 5, byOrder(0.1, 0.1, 0.2, 0.4, 0.8), 8, byOrder(0.2, 0.3, 0.5, 1, 1.7), 11, byOrder(0.5, 0.8, 1.3, 2, 3), 14, byOrder(1.1, 1.6, 2.4, 3.6, 5), 17, byOrder(2.4, 3.4, 5, 7, 10)],
        },
      },
      {
        id: 'streams-rivers', type: 'line', source: sourceId('streams'), 'source-layer': 'rivers',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': RIVER, 'line-width': RIVER_WIDTH },
      },
      {
        id: 'streams-names', type: 'symbol', source: sourceId('streams'), 'source-layer': 'names', minzoom: 9,
        layout: {
          'symbol-placement': 'line',
          'text-field': getLang() === 'he' ? ['get', 'name_he'] : ['get', 'name'],
          'text-font': ['Rubik Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 9, 11, 14, 13],
          'text-letter-spacing': 0.06,
          'text-max-angle': 50,
          'text-padding': 12,
          'symbol-spacing': 420,
          'symbol-sort-key': ['-', 0, ['get', 'order']],
        },
        paint: { 'text-color': '#03507d', 'text-halo-color': '#f2f0ea', 'text-halo-width': 1.5, 'text-halo-blur': 0.3 },
      },
    ],
  },
];

/** The overlays whose data the base archive holds, read from the archive's own layer list. */
export async function availableOverlays(base: PMTiles): Promise<Overlay[]> {
  const metadata = (await base.getMetadata()) as { vector_layers?: { id: string }[] };
  const present = new Set((metadata.vector_layers ?? []).map((layer) => layer.id));
  return OVERLAYS.filter((overlay) => overlay.tiles || present.has(overlay.sourceLayer!));
}

/** Show or hide an overlay, adding its source and layers the first time it is shown. */
export function setOverlay(map: MlMap, overlay: Overlay, visible: boolean): void {
  draw(map, overlay, visible);
  if (overlay.id === 'streams') setWaterways(map, !visible);
  if (context) overlay.shown?.(context, visible);
}

let waterways: FilterSpecification | undefined;
/** The base map's own stream lines, taken out by their filter: the imagery toggle owns their visibility. */
function setWaterways(map: MlMap, visible: boolean): void {
  if (!map.getLayer('waterways')) return;
  if (visible) {
    if (waterways) map.setFilter('waterways', waterways);
    waterways = undefined;
  } else if (!waterways) {
    waterways = map.getFilter('waterways') as FilterSpecification;
    map.setFilter('waterways', ['literal', false] as unknown as FilterSpecification);
  }
}

function draw(map: MlMap, overlay: Overlay, visible: boolean): void {
  const id = sourceId(overlay.id);
  if (!map.getSource(id)) {
    if (!visible) return;
    map.addSource(id, {
      type: 'vector',
      tiles: [overlay.tiles ?? BASE_TILES],
      minzoom: overlay.minzoom,
      maxzoom: overlay.maxzoom,
      bounds: DETAIL_BOUNDS,
      ...(overlay.attribution ? { attribution: overlay.attribution } : {}),
    });
    const before = overlay.below.find((layer) => map.getLayer(layer));
    // Names go above everything that lies on the ground. MapLibre bakes each unbroken run of ground layers into a texture per
    // terrain tile, so a name between two of them doubles the graphics memory.
    for (const layer of overlay.layers) map.addLayer(layer, layer.type === 'symbol' ? FIRST_LABEL_LAYER : before);
    return;
  }
  for (const layer of overlay.layers) map.setLayoutProperty(layer.id, 'visibility', visible ? 'visible' : 'none');
}
