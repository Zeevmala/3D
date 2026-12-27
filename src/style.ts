import type { ExpressionSpecification, LayerSpecification, LightSpecification, StyleSpecification, VectorSourceSpecification } from 'maplibre-gl';
import {
  BASE_TILES,
  DATA_BASE,
  DEFAULT_BUILDING_HEIGHT_M,
  DEFAULT_EXAGGERATION,
  DETAIL_BOUNDS,
  METRES_PER_FLOOR,
  TERRAIN_MAXZOOM,
  TERRAIN_MINZOOM,
  TERRAIN_TILE_SIZE,
  TERRAIN_TILES,
  WIDE_BOUNDS,
} from './config';
import type { Lang } from './i18n';
import { OFEK_ENABLED, OFEK_SOURCE_ID, ofekLayer, ofekSource } from './ofek';

const FONT = ['Rubik Regular'];
const FONT_BOLD = ['Rubik SemiBold'];

/** Layer ids toggled from the UI. */
export const BUILDING_LAYERS = ['buildings-flat', 'buildings-3d', 'building-parts-3d'];
export const LABEL_LAYERS = ['label-city', 'label-town', 'label-hood'];
/** Place names of the Hebrew interface; empty until places-he.ts fills it. */
export const HEBREW_PLACES_SOURCE = 'places-he';
export const QUERYABLE_BUILDING_LAYERS = ['buildings-3d', 'building-parts-3d'];
/** Lowest label layer; buildings are inserted just below it. */
export const FIRST_LABEL_LAYER = 'label-hood';
/** Zoom at which the 3D extrusions start (the flat footprints start one level earlier). */
export const BUILDINGS_3D_MINZOOM = 14;

/** The three.js close-up tier (closeup/): its layer, and the zoom at which it takes over from the extrusions. */
export const CLOSEUP_LAYER = 'closeup-buildings';
export const CLOSEUP_MINZOOM = 15;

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

/** The map's own lighting. The sun slider (tools/sun-tool.ts) changes these three and puts them back. */
export const DEFAULT_LIGHT: LightSpecification = { anchor: 'map', position: [1.3, 241.5, 52.4], intensity: 0.45 };
/** Degrees clockwise from north; 335 is MapLibre's default, written out so it can be restored. */
export const HILLSHADE_DIRECTION = 335;
export const HILLSHADE_EXAGGERATION = 0.45;
export const DEFAULT_SKY = {
  'sky-color': '#8fc2ee',
  'horizon-color': '#f1ede4',
  'fog-color': '#efeae0',
  'fog-ground-blend': 0.6,
  'horizon-fog-blend': 0.7,
  'sky-horizon-blend': 0.8,
  'atmosphere-blend': 0.6,
};

/** True when the pipeline found a height for the building from any source (see pipeline/06_fuse_heights.py). */
const hasMeasuredHeight: ExpressionSpecification = ['any', ['has', 'height'], ['has', 'num_floors']];

// `height` is the fused value. The floor-count branch only serves data built before the fusion step existed.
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

function fontUrl(file: string): string {
  return new URL(`fonts/${file}`, document.baseURI).href;
}

/** A file is fetched when a label needs a letter of its range. Latin Extended covers transliterations such as "Al Yamānīyah". */
function fontFaces(weight: 400 | 600) {
  return [
    { url: fontUrl(`rubik-hebrew-${weight}-normal.woff2`), 'unicode-range': ['U+0590-05FF', 'U+FB1D-FB4F'] },
    { url: fontUrl(`rubik-latin-${weight}-normal.woff2`), 'unicode-range': ['U+0000-00FF', 'U+2000-206F'] },
    { url: fontUrl(`rubik-latin-ext-${weight}-normal.woff2`), 'unicode-range': ['U+0100-024F', 'U+1E00-1EFF'] },
  ];
}

/**
 * Place names, least prominent first. English ones come from the base tiles; Hebrew ones from the search index
 * (places-he.ts), whose `kind` is 0 city, 1 town, 2 village, 3 smaller locality, 4 neighbourhood.
 */
function placeLabels(lang: Lang): LayerSpecification[] {
  const hebrew = lang === 'he';
  const layer = (id: string, minzoom: number, tiles: ExpressionSpecification, index: ExpressionSpecification, layout: object, ink: string, halo: number): LayerSpecification => ({
    id, type: 'symbol', minzoom, filter: hebrew ? index : tiles,
    ...(hebrew ? { source: HEBREW_PLACES_SOURCE } : { source: 'base12', 'source-layer': 'places' }),
    layout: {
      'text-field': ['get', hebrew ? 'name_he' : 'name'],
      'text-max-width': 7,
      'symbol-sort-key': hebrew ? ['get', 'rank'] : ['-', 100, ['to-number', ['get', 'prominence'], 0]],
      ...layout,
    },
    paint: { 'text-color': ink, 'text-halo-color': 'rgba(255,252,245,0.9)', 'text-halo-width': halo },
  });
  const locality: ExpressionSpecification = ['==', ['get', 'subtype'], 'locality'];
  return [
    layer('label-hood', 13, ['in', ['get', 'subtype'], ['literal', ['neighborhood', 'macrohood']]], ['==', ['get', 'kind'], 4],
      { 'text-font': FONT, 'text-size': 12, 'text-padding': 6 }, '#5b5248', 1.4),
    layer('label-town', 9, ['all', locality, ['!=', ['get', 'class'], 'city']], ['in', ['get', 'kind'], ['literal', [1, 2, 3]]],
      { 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 9, 11, 14, 15] }, '#3f3a34', 1.5),
    layer('label-city', 0, ['all', locality, ['==', ['get', 'class'], 'city']], ['==', ['get', 'kind'], 0],
      { 'text-font': FONT_BOLD, 'text-size': ['interpolate', ['linear'], ['zoom'], 6, 12, 10, 16, 14, 20] }, '#2a2622', 1.8),
  ];
}

/** Land cover colours; built-up land pales as the camera comes down to it. */
const landCover = (urban: string): ExpressionSpecification => [
  'match', ['get', 'subtype'],
  'forest', '#7fa26a',
  'shrub', '#b5bb86',
  'grass', '#b9cf8f',
  'crop', '#cfd59a',
  'wetland', '#9fc5b0',
  'barren', '#e3d2ac',
  'urban', urban,
  'snow', '#ffffff',
  'rgba(0,0,0,0)',
];

export function buildStyle(lang: Lang = 'en'): StyleSpecification {
  const dem = {
    type: 'raster-dem' as const,
    tiles: [TERRAIN_TILES],
    encoding: 'terrarium' as const,
    tileSize: TERRAIN_TILE_SIZE,
    minzoom: TERRAIN_MINZOOM,
    maxzoom: TERRAIN_MAXZOOM,
    attribution:
      'Elevation: Survey of Israel contours (DEM by <a href="https://omap.org.il" target="_blank" rel="noopener">omap.org.il</a>), SRTM',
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
      // One archive, three sources. base.pmtiles holds layers with different maximum zooms; a source overzooms
      // past its declared maxzoom, so each group of layers gets a source that stops where its data stops.
      // The sources ask for the same tiles at low zoom, and tiles.ts makes that one download.
      base9: { type: 'vector', tiles: [BASE_TILES], minzoom: 5, maxzoom: 9, bounds: WIDE_BOUNDS, attribution: overtureAttribution },
      base12: { type: 'vector', tiles: [BASE_TILES], minzoom: 5, maxzoom: 12, bounds: WIDE_BOUNDS },
      base14: { type: 'vector', tiles: [BASE_TILES], minzoom: 6, maxzoom: 14, bounds: DETAIL_BOUNDS },
      ...(lang === 'he' ? { [HEBREW_PLACES_SOURCE]: { type: 'geojson' as const, data: { type: 'FeatureCollection' as const, features: [] } } } : {}),
      // buildings: added by buildings.ts once the map nears zoom 13, so the national view skips its header fetch.
      // Optional aerial photography; absent unless the build was given the service URL.
      ...(OFEK_ENABLED ? { [OFEK_SOURCE_ID]: ofekSource() } : {}),
    },
    terrain: { source: 'dem-terrain', exaggeration: DEFAULT_EXAGGERATION },
    sky: DEFAULT_SKY,
    light: DEFAULT_LIGHT,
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
        source: 'base9',
        'source-layer': 'land_cover',
        paint: {
          // The relief's green stands for low ground. Under a city seen close up it would be wrong, so there the built-up cover hides it.
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.5, 13, 0.3, 15, ['match', ['get', 'subtype'], 'urban', 0.85, 0.3]],
          'fill-antialias': false,
          'fill-color': ['interpolate', ['linear'], ['zoom'], 13, landCover('#cfc6bb'), 15, landCover('#d0cbc1')],
        },
      },
      {
        id: 'hillshade',
        type: 'hillshade',
        source: 'dem-shade',
        paint: {
          'hillshade-exaggeration': HILLSHADE_EXAGGERATION,
          'hillshade-illumination-direction': HILLSHADE_DIRECTION,
          'hillshade-shadow-color': '#4a3f33',
          'hillshade-highlight-color': '#fffaf0',
          'hillshade-accent-color': '#6b5d4c',
          'hillshade-illumination-anchor': 'map',
        },
      },
      // Hidden until the imagery toggle; it covers everything below it, so it sits just above the relief.
      ...(OFEK_ENABLED ? [ofekLayer()] : []),
      // Water bodies that hold water most of the year; dry wadi beds and pools are removed in the pipeline.
      { id: 'water', type: 'fill', source: 'base12', 'source-layer': 'water', paint: { 'fill-color': '#9cc7de' } },
      {
        // Rivers, canals and streams as centre-lines. A wadi that runs only after rain is fainter.
        id: 'waterways',
        type: 'line',
        source: 'base12',
        'source-layer': 'waterways',
        minzoom: 8,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#7fb2cf',
          'line-opacity': ['case', ['==', ['get', 'intermittent'], true], 0.55, 0.95],
          'line-width': [
            'interpolate', ['exponential', 1.5], ['zoom'],
            8, ['match', ['get', 'subtype'], 'river', 0.8, 0.3],
            12, ['match', ['get', 'subtype'], 'river', 2, 0.8],
            16, ['match', ['get', 'subtype'], 'river', 6, 2.5],
          ],
        },
      },
      {
        id: 'roads-minor',
        type: 'line',
        source: 'base14',
        'source-layer': 'roads',
        minzoom: 12.5,
        filter: ['all', ['==', ['get', 'kind'], 'road'], ['in', ['get', 'class'], ['literal', ['tertiary', 'residential', 'unclassified', 'living_street', 'service', 'pedestrian']]]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#fbf8f1', 'line-opacity': 0.85, 'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 12.5, 0.4, 16, 5, 18, 12] },
      },
      {
        id: 'rail',
        type: 'line',
        source: 'base14',
        'source-layer': 'roads',
        minzoom: 9,
        filter: ['==', ['get', 'kind'], 'rail'],
        paint: { 'line-color': '#7d7468', 'line-dasharray': [4, 3], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 15, 1.6] },
      },
      {
        id: 'roads-major',
        type: 'line',
        source: 'base14',
        'source-layer': 'roads',
        minzoom: 7,
        filter: ['all', ['==', ['get', 'kind'], 'road'], ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]]],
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
      ...placeLabels(lang),
    ],
  };
}

export function buildingsSource(): VectorSourceSpecification {
  return { type: 'vector', url: `pmtiles://${DATA_BASE}buildings.pmtiles` };
}

/** Building layers in draw order, inserted below the labels by buildings.ts. */
export function buildingLayers(): LayerSpecification[] {
  return [
    {
      // Flat footprints for the overview; extrusion starts at z14 where every footprint is present.
      id: 'buildings-flat',
      type: 'fill',
      source: 'buildings',
      'source-layer': 'building',
      minzoom: 13,
      maxzoom: 14,
      paint: { 'fill-color': '#c9bfb0', 'fill-opacity': 0.8 },
    },
    {
      id: 'buildings-3d',
      type: 'fill-extrusion',
      source: 'buildings',
      'source-layer': 'building',
      minzoom: BUILDINGS_3D_MINZOOM,
      // A building with parts is drawn by its parts; drawing both would double the volume.
      filter: ['!=', ['get', 'has_parts'], true],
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
      minzoom: BUILDINGS_3D_MINZOOM,
      paint: {
        'fill-extrusion-color': buildingColor,
        'fill-extrusion-height': buildingHeight,
        'fill-extrusion-base': buildingBase,
        'fill-extrusion-opacity': 1,
        'fill-extrusion-vertical-gradient': true,
      },
    },
  ];
}
