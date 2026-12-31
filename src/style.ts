import type { ExpressionSpecification, LayerSpecification, LightSpecification, StyleSpecification, VectorSourceSpecification } from 'maplibre-gl';
import {
  BASE_TILES,
  BUILDINGS_ARCHIVE,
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
export const LABEL_LAYERS = ['label-hood', 'label-village', 'label-town', 'label-city-small', 'label-city-mid', 'label-city', 'label-water'];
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
/**
 * The plain blocks in the colours of the close-up city (closeup/), so that it does not change colour at zoom 15: the
 * whitewash and plaster of buildings whose height is known, and the grey of the others. Matched by `npm run score`.
 */
const PLASTER_COLOR = '#f2ebdf';
export const PLASTER_UNKNOWN_COLOR = '#c8c2b6';
/** Offices of more than seven floors, which get a glass front up close (closeup/facades.ts). */
const GLASS_COLOR = '#b9c3c8';

/**
 * The map's own lighting. The sun slider (tools/sun-tool.ts) changes direction and strength and puts them back. What a
 * wall in shade still gets comes from the sky, so it is a little violet, like the shade of the relief.
 */
export const DEFAULT_LIGHT: LightSpecification = { anchor: 'map', position: [1.3, 241.5, 52.4], intensity: 0.45, 'ambient-color': '#eff0f9' };
/**
 * Degrees clockwise from north: relief is lit from the north-west, as mapmakers have it, or valleys look like ridges.
 * One lamp. Three at once (`multidirectional`) looked softer and made every redraw of the ground a third slower.
 */
export const HILLSHADE_DIRECTION = 315;
export const HILLSHADE_EXAGGERATION: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], 5, 0.5, 10, 0.48, 14, 0.44, 16, 0.25];
export const DEFAULT_SKY = {
  'sky-color': '#a9d0ec',
  'horizon-color': '#f7f3ec',
  'fog-color': '#f2f0ea',
  'fog-ground-blend': 0.7,
  'horizon-fog-blend': 0.6,
  'sky-horizon-blend': 0.8,
  'atmosphere-blend': 0.4,
};

// Colours shared by several layers. Land, water, roads and ink are the Cartowolf light map's.
const PAPER = '#f2f0ea';
const WATER = '#b4d7f0';
const WATER_LINE = '#6fa9cf';
const INK = '#262d33';
const WATER_INK = '#03507d';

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

/** The colour of the plain blocks: the city's own, or with the facades switched off the legend's height colours. */
export const buildingColor = (facades: boolean): ExpressionSpecification => facades
  ? ['case', ['!', hasMeasuredHeight], PLASTER_UNKNOWN_COLOR, ['all', ['in', ['get', 'class'], ['literal', ['office', 'commercial']]], ['>', buildingHeight, 7.5 * METRES_PER_FLOOR]], GLASS_COLOR, PLASTER_COLOR]
  : ['case', hasMeasuredHeight, ['interpolate', ['linear'], buildingHeight, ...HEIGHT_RAMP.flat()], UNKNOWN_HEIGHT_COLOR];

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

/** Countries whose cities step back one tier, so that this map's own places lead. */
const AROUND = ['CY', 'EG', 'IQ', 'JO', 'LB', 'SA', 'SY'];

/**
 * Place names, least prominent first. English ones come from the base tiles; Hebrew ones from the search index
 * (places-he.ts), whose `kind` is 0 city, 1 town, 2 village, 3 smaller locality, 4 neighbourhood and whose `rank`
 * counts from the most prominent place; places of the wide surround come last in it (FAR).
 *
 * Rank shows in size and weight alone, by population where it is known: OpenStreetMap calls Ashdod, 250,000 people,
 * a town, and Sakib, a village, a city.
 */
function placeLabels(lang: Lang): LayerSpecification[] {
  const hebrew = lang === 'he';
  const FAR = 4639;
  type Sizes = [zoom: number, px: number][];
  const layer = (id: string, tiles: ExpressionSpecification, index: ExpressionSpecification, font: string[], sizes: Sizes, spacing = 0): LayerSpecification => ({
    id, type: 'symbol', minzoom: sizes[0][0], filter: hebrew ? index : tiles,
    ...(hebrew ? { source: HEBREW_PLACES_SOURCE } : { source: 'base12', 'source-layer': 'places' }),
    layout: {
      'text-field': ['get', hebrew ? 'name_he' : 'name'],
      'text-font': font,
      'text-size': ['interpolate', ['linear'], ['zoom'], ...sizes.flat()],
      'text-letter-spacing': spacing,
      'text-max-width': 8,
      'text-padding': 4,
      'symbol-sort-key': hebrew ? ['get', 'rank'] : ['-', 0, ['to-number', ['get', 'population'], 0]],
    },
    paint: {
      'text-color': INK,
      'text-halo-color': PAPER,
      'text-halo-width': ['interpolate', ['linear'], ['zoom'], ...sizes.flatMap(([z, px]) => [z, px / 8])],
      'text-halo-blur': 0.3,
    },
  } as LayerSpecification);
  const people: ExpressionSpecification = ['to-number', ['get', 'population'], 0];
  const near: ExpressionSpecification = ['!', ['in', ['get', 'country'], ['literal', AROUND]]];
  const kind = (v: number): ExpressionSpecification => ['==', ['get', 'kind'], v];
  const rank = (from: number, to: number): ExpressionSpecification => ['all', ['>=', ['get', 'rank'], from], ['<', ['get', 'rank'], to]];
  const isClass = (v: string): ExpressionSpecification => ['==', ['get', 'class'], v];
  const locality = (...rest: ExpressionSpecification[]): ExpressionSpecification => ['all', ['==', ['get', 'subtype'], 'locality'], ...rest];

  // Each place falls into the first tier it fits, from the largest down.
  const largest: ExpressionSpecification = ['any', ['all', near, ['>=', people, 400000]], ['>=', people, 2500000]];
  const large: ExpressionSpecification = ['any', ['all', near, ['>=', people, 100000]], ['>=', people, 400000]];
  const largestHe: ExpressionSpecification = ['any', ['all', kind(0), rank(0, 4)], ['all', kind(0), rank(FAR, FAR + 1)]];
  const largeHe: ExpressionSpecification = ['any', ['all', kind(0), rank(4, 11)], ['all', kind(0), rank(FAR + 1, FAR + 14)], ['all', kind(1), rank(0, 45)]];
  const other = (...tiers: ExpressionSpecification[]): ExpressionSpecification => ['!', ['any', ...tiers]];
  return [
    layer('label-hood', ['in', ['get', 'subtype'], ['literal', ['neighborhood', 'macrohood']]], kind(4), FONT, [[13, 11], [16, 13]], 0.06),
    layer('label-village', locality(['in', ['get', 'class'], ['literal', ['village', 'hamlet']]], other(largest, large)), ['in', ['get', 'kind'], ['literal', [2, 3]]], FONT, [[11, 11], [14, 13]]),
    layer('label-town', locality(['any', isClass('town'), ['all', isClass('city'), ['<', people, 20000]]], other(largest, large)), ['any', ['all', kind(1), other(largeHe)], ['all', kind(0), rank(14, 22)]], FONT, [[9, 11.5], [14, 15]]),
    layer('label-city-small', locality(isClass('city'), ['>=', people, 20000], other(largest, large)), ['all', kind(0), other(largestHe, largeHe, rank(14, 22))], FONT_BOLD, [[8, 11], [12, 14], [14, 16]]),
    layer('label-city-mid', locality(large, other(largest)), largeHe, FONT_BOLD, [[6.5, 12], [10, 15], [14, 19]]),
    layer('label-city', locality(largest), largestHe, FONT_BOLD, [[5, 13], [8, 17], [12, 22]]),
    {
      id: 'label-water', type: 'symbol', source: 'water-names',
      filter: ['>=', ['zoom'], ['get', 'from']],
      layout: {
        'text-field': ['get', lang], 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 5, 12, 10, 16],
        // Spaced, as water names are; they give way to no town.
        'text-letter-spacing': 0.12, 'text-max-width': 6, 'text-line-height': 1.35,
      },
      paint: { 'text-color': WATER_INK, 'text-halo-color': WATER, 'text-halo-width': 1.5, 'text-halo-blur': 0.3 },
    },
  ];
}

/** The four waters everyone looks for. The tiles carry no water names. Each has the zoom it appears from. */
const WATER_NAMES: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: ([
    [33.35, 32.75, 5, 'הים התיכון', 'Mediterranean Sea'],
    [35.48, 31.52, 8, 'ים המלח', 'Dead Sea'],
    [35.59, 32.82, 9, 'הכנרת', 'Sea of Galilee'],
    [34.73, 29.05, 7, 'מפרץ אילת', 'Gulf of Eilat'],
  ] as const).map(([lng, lat, from, he, en]) => ({ type: 'Feature', properties: { from, he, en, name: he }, geometry: { type: 'Point', coordinates: [lng, lat] } })),
};

const ROAD_ZOOMS = [6, 8, 10, 12, 14, 16, 18];
/** Width of each road at those zooms, pixels. It starts at nothing, so a class grows in instead of popping up. */
const ROAD_WIDTHS: Record<string, number[]> = {
  motorway: [0.7, 1.2, 2, 3.2, 6, 13, 26],
  trunk: [0.5, 1, 1.6, 2.6, 5, 11, 22],
  primary: [0, 0.5, 1.1, 2, 4, 9, 19],
  secondary: [0, 0, 0.6, 1.5, 3.2, 7.5, 16],
  tertiary: [0, 0, 0, 0.9, 2.4, 6, 13],
  service: [0, 0, 0, 0, 0.6, 2.5, 6],
};
ROAD_WIDTHS.pedestrian = ROAD_WIDTHS.service;
const LOCAL_WIDTH = [0, 0, 0, 0.3, 1.5, 5, 11];
/** What the casing, the darker edge that lifts a road off the paper, adds to that. */
const CASING = [0.6, 0.8, 1, 1.6, 2, 2.6, 3];
const MAJOR = ['motorway', 'trunk', 'primary', 'secondary'];
const MINOR = ['tertiary', 'residential', 'unclassified', 'living_street', 'service', 'pedestrian'];

/** One set of roads as a pair of layers: all casings are drawn before any road, so crossings join up. */
function roads(id: string, classes: string[], minzoom: number, fill: ExpressionSpecification, edge: ExpressionSpecification, edgeOpacity: ExpressionSpecification): [LayerSpecification, LayerSpecification] {
  const width = (extra: number[] | null): ExpressionSpecification => [
    'interpolate', ['exponential', 1.6], ['zoom'],
    ...ROAD_ZOOMS.flatMap((z, i) => [z, [
      'match', ['get', 'class'],
      ...classes.filter((c) => ROAD_WIDTHS[c]).flatMap((c) => [c, ROAD_WIDTHS[c][i] && ROAD_WIDTHS[c][i] + (extra?.[i] ?? 0)]),
      LOCAL_WIDTH[i] && LOCAL_WIDTH[i] + (extra?.[i] ?? 0),
    ]]),
  ] as unknown as ExpressionSpecification;
  const base = {
    type: 'line' as const, source: 'base14', 'source-layer': 'roads', minzoom,
    filter: ['all', ['==', ['get', 'kind'], 'road'], ['in', ['get', 'class'], ['literal', classes]]] as ExpressionSpecification,
    // The larger road lies on top where two meet.
    layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const, 'line-sort-key': ['-', 0, ['index-of', ['get', 'class'], ['literal', classes]]] as ExpressionSpecification },
  };
  return [
    { ...base, id: `${id}-casing`, paint: { 'line-color': edge, 'line-opacity': edgeOpacity, 'line-width': width(CASING) } },
    { ...base, id, paint: { 'line-color': fill, 'line-width': width(null) } },
  ];
}
const [MAJOR_CASING, MAJOR_ROADS] = roads('roads-major', MAJOR, 6,
  ['interpolate', ['linear'], ['zoom'],
    6, ['match', ['get', 'class'], 'motorway', '#dd9f62', 'trunk', '#e3b06f', 'primary', '#e6c88f', '#ffffff'],
    10, ['match', ['get', 'class'], 'motorway', '#f2bf8a', ['trunk', 'primary'], '#fbe3b8', '#ffffff']],
  ['match', ['get', 'class'], 'motorway', '#c98f50', 'trunk', '#cfa562', 'primary', '#d9b777', '#c4beb0'],
  ['interpolate', ['linear'], ['zoom'], 8, 0, 10, 1]);
const [MINOR_CASING, MINOR_ROADS] = roads('roads-minor', MINOR, 10.5,
  ['match', ['get', 'class'], ['service', 'pedestrian'], '#faf9f5', '#ffffff'],
  ['literal', '#cbc7bb'] as unknown as ExpressionSpecification,
  ['interpolate', ['linear'], ['zoom'], 11, 0.3, 13, 1]);

/** Bare ground gets no colour of its own: the relief draws the desert. */
const landCover = (urban: string): ExpressionSpecification => [
  'match', ['get', 'subtype'],
  'forest', '#b5d3ae',
  'shrub', '#dfe5c4',
  'grass', '#cfe6cf',
  'crop', '#e8ecd0',
  ['wetland', 'mangrove'], '#c5e0d2',
  'urban', urban,
  'snow', '#ffffff',
  'rgba(0,0,0,0)',
];
const coverStrength = (forest: number, shrub: number, grass: number, crop: number, urban: number): ExpressionSpecification =>
  ['match', ['get', 'subtype'], 'forest', forest, 'shrub', shrub, 'grass', grass, 'crop', crop, 'urban', urban, 0.6];
/** The water layer also holds the centre-lines of rivers and canals, and a fill layer would close each into a lake. */
const IS_AREA: ExpressionSpecification = ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]];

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
      'sea-beyond': { type: 'geojson', data: new URL('sea-beyond.json', document.baseURI).href },
      'water-names': { type: 'geojson', data: WATER_NAMES },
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
      { id: 'background', type: 'background', paint: { 'background-color': PAPER } },
      {
        // Paper by the sea, ochre in the hills, and below sea level a rose that belongs to the Jordan Rift alone. It leans
        // to blue so that readers who do not tell red from green still tell it from the ochre (tests/colour.test.mjs).
        // No green: a tint must not promise plants. That is land cover's to say.
        id: 'relief-color',
        type: 'color-relief',
        source: 'dem-shade',
        paint: {
          'color-relief-color': [
            'interpolate',
            ['linear'],
            ['elevation'],
            -430, '#c9adb4',
            -370, '#d6c0c6',
            -250, '#e3d2d6',
            -50, '#efe5e4',
            20, PAPER,
            300, '#f3ecdc',
            650, '#f0e3ca',
            1000, '#e9d5b7',
            1600, '#dcc4a9',
            2200, '#ebe5de',
            2800, '#fdfcfa',
          ],
        },
      },
      {
        id: 'land-cover',
        type: 'fill',
        source: 'base9',
        'source-layer': 'land_cover',
        paint: {
          // City ground darkens again up close, so that sunlit roofs and walls stand out from it.
          'fill-antialias': false,
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 5, coverStrength(0.65, 0.35, 0.4, 0.45, 0.85), 9, coverStrength(0.6, 0.3, 0.4, 0.4, 0.8), 13, coverStrength(0.45, 0.2, 0.3, 0.25, 0.75), 15, coverStrength(0.35, 0.2, 0.3, 0.25, 0.95)],
          'fill-color': ['interpolate', ['linear'], ['zoom'], 6, landCover('#d3cfc6'), 11, landCover('#e4e1d9'), 15, landCover('#ccc7bc')],
        },
      },
      {
        id: 'hillshade',
        type: 'hillshade',
        source: 'dem-shade',
        paint: {
          'hillshade-exaggeration': HILLSHADE_EXAGGERATION,
          'hillshade-illumination-direction': HILLSHADE_DIRECTION,
          'hillshade-shadow-color': 'rgba(77,66,80,0.78)',
          'hillshade-highlight-color': 'rgba(255,250,236,0.9)',
          'hillshade-accent-color': 'rgba(77,66,80,0.6)',
          'hillshade-illumination-anchor': 'map',
        },
      },
      // Hidden until the imagery toggle; it covers everything below it, so it sits just above the relief.
      ...(OFEK_ENABLED ? [ofekLayer()] : []),
      {
        // Canals and streams, and the wadis that run only after rain, dashed and fainter. Under the water areas, so
        // that no line crosses a lake.
        id: 'waterways',
        type: 'line',
        source: 'base12',
        'source-layer': 'waterways',
        minzoom: 8,
        filter: ['any', ['!=', ['get', 'subtype'], 'river'], ['==', ['get', 'intermittent'], true]],
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-color': WATER_LINE,
          'line-dasharray': ['case', ['==', ['get', 'intermittent'], true], ['literal', [3, 2]], ['literal', [1, 0]]],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 10, ['case', ['==', ['get', 'intermittent'], true], 0.25, 0.9], 14, ['case', ['==', ['get', 'intermittent'], true], 0.5, 0.9]],
          'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 8, 0.4, 11, ['match', ['get', 'subtype'], 'river', 1, 0.5], 14, ['match', ['get', 'subtype'], 'river', 2.2, 1.1], 16, ['match', ['get', 'subtype'], 'river', 4, 2.3]],
        },
      },
      {
        // Rivers that flow all year, at every zoom and as far as the water tiles reach: the Nile and the Jordan.
        id: 'rivers',
        type: 'line',
        source: 'base12',
        'source-layer': 'water',
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'subtype'], 'river']],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': WATER_LINE, 'line-opacity': 0.9, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 5, 0.4, 8, 0.8, 12, 1.8, 16, 5] },
      },
      // The sea past the edge of the tiles, which a wide window shows (public/sea-beyond.json).
      { id: 'sea-beyond', type: 'fill', source: 'sea-beyond', maxzoom: 9, paint: { 'fill-color': WATER, 'fill-antialias': false } },
      {
        // Water bodies that hold water most of the year; dry wadi beds and pools are removed in the pipeline.
        // Ditches and small canals wait until they are more than a haze.
        id: 'water',
        type: 'fill',
        source: 'base12',
        'source-layer': 'water',
        filter: ['all', IS_AREA, ['any', ['>=', ['zoom'], 10], ['!=', ['get', 'subtype'], 'canal']]],
        paint: { 'fill-color': WATER },
      },
      {
        id: 'shoreline',
        type: 'line',
        source: 'base12',
        'source-layer': 'water',
        minzoom: 10,
        // The open sea is stored in one-degree squares, whose edges are no shore.
        filter: ['all', IS_AREA, ['!=', ['get', 'subtype'], 'ocean'], ['!=', ['get', 'subtype'], 'physical']],
        paint: { 'line-color': WATER_LINE, 'line-opacity': 0.6, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.4, 14, 1] },
      },
      MINOR_CASING,
      MAJOR_CASING,
      MINOR_ROADS,
      {
        // City light rail runs partly in tunnels the data does not tell apart, so it waits for close zooms.
        id: 'rail',
        type: 'line',
        source: 'base14',
        'source-layer': 'roads',
        minzoom: 9,
        filter: ['all', ['==', ['get', 'kind'], 'rail'], ['any', ['in', ['get', 'class'], ['literal', ['standard_gauge', 'narrow_gauge']]], ['>=', ['zoom'], 15]]],
        // From zoom 16 the main lines go on growing; light rail and the rest do not.
        paint: { 'line-color': '#9aa1a8', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 14, 1.4, 16, 2.4, 18, ['match', ['get', 'class'], 'standard_gauge', 5, 2.4]] },
      },
      {
        id: 'rail-dash',
        type: 'line',
        source: 'base14',
        'source-layer': 'roads',
        minzoom: 13,
        filter: ['all', ['==', ['get', 'kind'], 'rail'], ['any', ['in', ['get', 'class'], ['literal', ['standard_gauge', 'narrow_gauge']]], ['>=', ['zoom'], 15]]],
        paint: { 'line-color': PAPER, 'line-dasharray': [4, 4], 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.6, 16, 1.4] },
      },
      MAJOR_ROADS,
      ...placeLabels(lang),
    ],
  };
}

export function buildingsSource(): VectorSourceSpecification {
  return { type: 'vector', url: `pmtiles://${BUILDINGS_ARCHIVE}` };
}

/** Building layers in draw order, inserted below the labels by buildings.ts. */
export function buildingLayers(facades: boolean): LayerSpecification[] {
  const solid = {
    'fill-extrusion-color': buildingColor(facades),
    'fill-extrusion-height': buildingHeight,
    'fill-extrusion-base': buildingBase,
    'fill-extrusion-opacity': 1,
    // Not the gradient: it shades a wall by the building's height. Less sky reaches the foot of a wall than its top, and
    // the close-up walls darken over the same 9 m.
    'fill-extrusion-vertical-gradient': false,
    'fill-extrusion-ambient-occlusion-wall-intensity': 0.45,
    'fill-extrusion-ambient-occlusion-wall-radius': 9,
  };
  return [
    {
      // Flat footprints for the overview; extrusion starts at z14 where every footprint is present.
      id: 'buildings-flat',
      type: 'fill',
      source: 'buildings',
      'source-layer': 'building',
      minzoom: 13,
      maxzoom: 14,
      paint: { 'fill-color': '#d3cec3', 'fill-outline-color': '#bfb9ac' },
    },
    {
      id: 'buildings-3d',
      type: 'fill-extrusion',
      source: 'buildings',
      'source-layer': 'building',
      minzoom: BUILDINGS_3D_MINZOOM,
      // A building with parts is drawn by its parts; drawing both would double the volume.
      filter: ['!=', ['get', 'has_parts'], true],
      paint: solid,
    },
    {
      id: 'building-parts-3d',
      type: 'fill-extrusion',
      source: 'buildings',
      'source-layer': 'building_part',
      minzoom: BUILDINGS_3D_MINZOOM,
      paint: solid,
    },
  ];
}
