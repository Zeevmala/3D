import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';
import { DEFAULT_BUILDING_HEIGHT_M, DEFAULT_EXAGGERATION, DEM_MAXZOOM, METRES_PER_FLOOR } from './config';
import { DEM_PROTOCOL } from './dem';
import { overtureSourceUrl } from './overture';

const FONT = ['Rubik Regular'];
const FONT_BOLD = ['Rubik SemiBold'];

/** Layer ids toggled from the UI. */
export const BUILDING_LAYERS = ['buildings-flat', 'buildings-3d', 'building-parts-3d'];
export const LABEL_LAYERS = ['label-city', 'label-town', 'label-hood'];
export const QUERYABLE_BUILDING_LAYERS = ['buildings-3d', 'building-parts-3d'];

/** Height ramp stops shared with the legend. Sequential, light to dark, single hue family. */
export const HEIGHT_RAMP: [number, string][] = [
  [0, '#f3e3c3'],
  [15, '#ecc08a'],
  [40, '#de8f5f'],
  [90, '#b9564f'],
  [160, '#7e3a5e'],
  [250, '#45264f'],
];
export const UNKNOWN_HEIGHT_COLOR = '#d8d5cd';

const hasMeasuredHeight: ExpressionSpecification = ['any', ['has', 'height'], ['has', 'num_floors']];

const buildingHeight: ExpressionSpecification = [
  'case',
  ['has', 'height'],
  ['to-number', ['get', 'height'], DEFAULT_BUILDING_HEIGHT_M],
  ['has', 'num_floors'],
  ['*', ['to-number', ['get', 'num_floors'], 3], METRES_PER_FLOOR],
  DEFAULT_BUILDING_HEIGHT_M,
];

const buildingBase: ExpressionSpecification = ['to-number', ['get', 'min_height'], 0];

const buildingColor: ExpressionSpecification = [
  'case',
  hasMeasuredHeight,
  ['interpolate', ['linear'], buildingHeight, ...HEIGHT_RAMP.flat()],
  UNKNOWN_HEIGHT_COLOR,
];

const notUnderground: ExpressionSpecification = ['!=', ['get', 'is_underground'], true];

function fontUrl(file: string): string {
  return new URL(`fonts/${file}`, document.baseURI).href;
}

function fontFaces(weight: 400 | 600) {
  return [
    { url: fontUrl(`rubik-hebrew-${weight}-normal.woff2`), 'unicode-range': ['U+0590-05FF', 'U+FB1D-FB4F'] },
    { url: fontUrl(`rubik-arabic-${weight}-normal.woff2`), 'unicode-range': ['U+0600-06FF', 'U+0750-077F', 'U+FB50-FDFF', 'U+FE70-FEFF'] },
    { url: fontUrl(`rubik-latin-${weight}-normal.woff2`), 'unicode-range': ['U+0000-024F', 'U+2000-206F'] },
  ];
}

export function buildStyle(release: string): StyleSpecification {
  const dem = {
    type: 'raster-dem' as const,
    tiles: [`${DEM_PROTOCOL}://{z}/{x}/{y}`],
    encoding: 'terrarium' as const,
    tileSize: 256,
    maxzoom: DEM_MAXZOOM,
    attribution:
      '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Terrain Tiles (Mapzen/AWS): SRTM, GEBCO</a>',
  };
  const overtureAttribution =
    '<a href="https://overturemaps.org" target="_blank" rel="noopener">Overture Maps</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>';

  return {
    version: 8,
    name: 'Israel 3D',
    'font-faces': { 'Rubik Regular': fontFaces(400), 'Rubik SemiBold': fontFaces(600) },
    sources: {
      // Separate DEM sources for the terrain mesh and for shading, as MapLibre recommends:
      // sharing one makes the hillshade resolution follow the coarser terrain mesh tiles.
      'dem-terrain': dem,
      'dem-shade': dem,
      base: { type: 'vector', url: overtureSourceUrl(release, 'base'), attribution: overtureAttribution },
      transportation: { type: 'vector', url: overtureSourceUrl(release, 'transportation') },
      buildings: { type: 'vector', url: overtureSourceUrl(release, 'buildings') },
      divisions: { type: 'vector', url: overtureSourceUrl(release, 'divisions') },
    },
    terrain: { source: 'dem-terrain', exaggeration: DEFAULT_EXAGGERATION },
    sky: {
      'sky-color': '#8fc2ee',
      'horizon-color': '#f1ede4',
      'fog-color': '#efeae0',
      'fog-ground-blend': 0.6,
      'horizon-fog-blend': 0.7,
      'sky-horizon-blend': 0.8,
      'atmosphere-blend': 0.6,
    },
    light: { anchor: 'map', position: [1.3, 315, 45], intensity: 0.45 },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#e4dcc6' } },
      {
        id: 'relief-color',
        type: 'color-relief',
        source: 'dem-shade',
        paint: {
          'color-relief-color': [
            'interpolate',
            ['linear'],
            ['elevation'],
            -430, '#d9cfa9',
            -200, '#d3d0a2',
            0, '#cfd6a8',
            250, '#dcd9ad',
            600, '#e2cfa3',
            1000, '#d3b68f',
            1600, '#bd9e84',
            2200, '#e6e0d8',
            2800, '#ffffff',
          ],
        },
      },
      {
        id: 'land-cover',
        type: 'fill',
        source: 'base',
        'source-layer': 'land_cover',
        paint: {
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.5, 13, 0.3],
          'fill-antialias': false,
          'fill-color': [
            'match',
            ['get', 'subtype'],
            'forest', '#7fa26a',
            'shrub', '#b5bb86',
            'grass', '#b9cf8f',
            'crop', '#cfd59a',
            'wetland', '#9fc5b0',
            'barren', '#e3d2ac',
            'urban', '#cfc6bb',
            'snow', '#ffffff',
            'rgba(0,0,0,0)',
          ],
        },
      },
      {
        id: 'hillshade',
        type: 'hillshade',
        source: 'dem-shade',
        paint: {
          'hillshade-exaggeration': 0.45,
          'hillshade-shadow-color': '#4a3f33',
          'hillshade-highlight-color': '#fffaf0',
          'hillshade-accent-color': '#6b5d4c',
          'hillshade-illumination-anchor': 'map',
        },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'base',
        'source-layer': 'water',
        // The layer mixes polygons with stream centre-lines (a fill layer would close those into
        // bogus polygons) and dry wadis tagged intermittent, which are not water most of the year.
        filter: [
          'all',
          ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]],
          ['!=', ['get', 'is_intermittent'], true],
        ],
        paint: { 'fill-color': '#9cc7de' },
      },
      {
        id: 'roads-minor',
        type: 'line',
        source: 'transportation',
        'source-layer': 'segment',
        minzoom: 12.5,
        filter: ['all', ['==', ['get', 'subtype'], 'road'], ['in', ['get', 'class'], ['literal', ['tertiary', 'residential', 'unclassified', 'living_street', 'service', 'pedestrian']]]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#fbf8f1', 'line-opacity': 0.85, 'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 12.5, 0.4, 16, 5, 18, 12] },
      },
      {
        id: 'rail',
        type: 'line',
        source: 'transportation',
        'source-layer': 'segment',
        minzoom: 9,
        filter: ['==', ['get', 'subtype'], 'rail'],
        paint: { 'line-color': '#7d7468', 'line-dasharray': [4, 3], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 15, 1.6] },
      },
      {
        id: 'roads-major',
        type: 'line',
        source: 'transportation',
        'source-layer': 'segment',
        minzoom: 7,
        filter: ['all', ['==', ['get', 'subtype'], 'road'], ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['match', ['get', 'class'], 'motorway', '#e9a960', 'trunk', '#efc078', '#fffdf6'],
          'line-width': [
            'interpolate', ['exponential', 1.6], ['zoom'],
            7, ['match', ['get', 'class'], ['motorway', 'trunk'], 0.8, 0.2],
            12, ['match', ['get', 'class'], ['motorway', 'trunk'], 2.4, 1.2],
            16, ['match', ['get', 'class'], ['motorway', 'trunk'], 12, 8],
          ],
        },
      },
      {
        // Below z14 the Overture tiles drop height attributes, so buildings are drawn flat.
        id: 'buildings-flat',
        type: 'fill',
        source: 'buildings',
        'source-layer': 'building',
        minzoom: 11.5,
        maxzoom: 14,
        filter: notUnderground,
        paint: { 'fill-color': '#c9bfb0', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 11.5, 0, 12.5, 0.8] },
      },
      {
        id: 'buildings-3d',
        type: 'fill-extrusion',
        source: 'buildings',
        'source-layer': 'building',
        minzoom: 14,
        // A building with parts is drawn by its parts; drawing both would double the volume.
        filter: ['all', notUnderground, ['!=', ['get', 'has_parts'], true]],
        paint: {
          'fill-extrusion-color': buildingColor,
          'fill-extrusion-height': buildingHeight,
          'fill-extrusion-base': buildingBase,
          'fill-extrusion-opacity': 1,
          'fill-extrusion-vertical-gradient': true,
        },
      },
      {
        id: 'building-parts-3d',
        type: 'fill-extrusion',
        source: 'buildings',
        'source-layer': 'building_part',
        minzoom: 14,
        filter: notUnderground,
        paint: {
          'fill-extrusion-color': buildingColor,
          'fill-extrusion-height': buildingHeight,
          'fill-extrusion-base': buildingBase,
          'fill-extrusion-opacity': 1,
          'fill-extrusion-vertical-gradient': true,
        },
      },
      {
        id: 'label-hood',
        type: 'symbol',
        source: 'divisions',
        'source-layer': 'division',
        minzoom: 13,
        filter: ['in', ['get', 'subtype'], ['literal', ['neighborhood', 'macrohood']]],
        layout: { 'text-field': ['get', '@name'], 'text-font': FONT, 'text-size': 12, 'text-max-width': 7, 'text-padding': 6 },
        paint: { 'text-color': '#5b5248', 'text-halo-color': 'rgba(255,252,245,0.9)', 'text-halo-width': 1.4 },
      },
      {
        id: 'label-town',
        type: 'symbol',
        source: 'divisions',
        'source-layer': 'division',
        minzoom: 9,
        filter: ['all', ['==', ['get', 'subtype'], 'locality'], ['!=', ['get', 'class'], 'city']],
        layout: {
          'text-field': ['get', '@name'],
          'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 9, 11, 14, 15],
          'text-max-width': 7,
          'symbol-sort-key': ['-', 100, ['to-number', ['get', '@prominence'], 0]],
        },
        paint: { 'text-color': '#3f3a34', 'text-halo-color': 'rgba(255,252,245,0.9)', 'text-halo-width': 1.5 },
      },
      {
        id: 'label-city',
        type: 'symbol',
        source: 'divisions',
        'source-layer': 'division',
        filter: ['all', ['==', ['get', 'subtype'], 'locality'], ['==', ['get', 'class'], 'city']],
        layout: {
          'text-field': ['get', '@name'],
          'text-font': FONT_BOLD,
          'text-size': ['interpolate', ['linear'], ['zoom'], 6, 12, 10, 16, 14, 20],
          'text-max-width': 7,
          'symbol-sort-key': ['-', 100, ['to-number', ['get', '@prominence'], 0]],
        },
        paint: { 'text-color': '#2a2622', 'text-halo-color': 'rgba(255,252,245,0.92)', 'text-halo-width': 1.8 },
      },
    ],
  };
}
