import type { LayerSpecification, Map as MlMap } from 'maplibre-gl';
import type { PMTiles } from 'pmtiles';
import { BASE_TILES, DETAIL_BOUNDS } from './config';
import type { StringKey } from './i18n';

/**
 * Optional layers the visitor switches on: marked trails, bike tracks, forest reserves, drainage sub-basins.
 *
 * Their data sits in base.pmtiles next to the base map, so the tiles are already downloaded (tiles.ts shares
 * them). Each overlay still gets its own source, added the first time it is switched on: the source carries
 * the overlay's maximum zoom and its credit, and MapLibre shows a credit only while a layer of that source
 * is visible. Until then an overlay costs nothing.
 *
 * This module is loaded with import() after the map has drawn, so it stays outside the startup budget.
 */
export interface Overlay {
  id: string;
  label: StringKey;
  /** Layer inside base.pmtiles; the overlay is offered only when the archive has it. */
  sourceLayer: string;
  minzoom: number;
  maxzoom: number;
  attribution?: string;
  /** Existing style layer to draw below; the first one present is used. */
  below: string[];
  layers: LayerSpecification[];
}

const OSM = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>';
const MOAG = 'Ministry of Agriculture (Israel)';
const UNDER_BUILDINGS = ['buildings-flat', 'label-hood'];
const sourceId = (id: string): string => `overlay-${id}`;

export const OVERLAYS: Overlay[] = [
  {
    id: 'trails',
    label: 'layerTrails',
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
          'line-opacity': 0.9,
          'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.8, 14, 5, 17, 8],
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
          'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.9, 14, 2.6, 17, 4.5],
          'line-offset': ['interpolate', ['linear'], ['zoom'], 8, ['*', ['to-number', ['get', 'offset'], 0], 1.8], 14, ['*', ['to-number', ['get', 'offset'], 0], 5], 17, ['*', ['to-number', ['get', 'offset'], 0], 8]],
        },
      },
    ],
  },
  {
    id: 'bike',
    label: 'layerBike',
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
    label: 'layerForest',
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
    label: 'layerBasins',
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
];

/** The overlays whose data the base archive holds, read from the archive's own layer list. */
export async function availableOverlays(base: PMTiles): Promise<Overlay[]> {
  const metadata = (await base.getMetadata()) as { vector_layers?: { id: string }[] };
  const present = new Set((metadata.vector_layers ?? []).map((layer) => layer.id));
  return OVERLAYS.filter((overlay) => present.has(overlay.sourceLayer));
}

/** Show or hide an overlay, adding its source and layers the first time it is shown. */
export function setOverlay(map: MlMap, overlay: Overlay, visible: boolean): void {
  const id = sourceId(overlay.id);
  if (!map.getSource(id)) {
    if (!visible) return;
    map.addSource(id, {
      type: 'vector',
      tiles: [BASE_TILES],
      minzoom: overlay.minzoom,
      maxzoom: overlay.maxzoom,
      bounds: DETAIL_BOUNDS,
      ...(overlay.attribution ? { attribution: overlay.attribution } : {}),
    });
    const before = overlay.below.find((layer) => map.getLayer(layer));
    for (const layer of overlay.layers) map.addLayer(layer, before);
    return;
  }
  for (const layer of overlay.layers) map.setLayoutProperty(layer.id, 'visibility', visible ? 'visible' : 'none');
}
