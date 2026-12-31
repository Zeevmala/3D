import type { LngLatBoundsLike } from 'maplibre-gl';

/**
 * All map data is built by `pipeline/` and served from `data/` next to the app:
 *   terrain/{z}/{x}/{y}.webp  Terrarium DEM, 512 px (Survey of Israel contours; SRTM outside the survey area).
 *                             z9-12 cover Israel and its close surroundings, z5-8 a wider region.
 *   base.pmtiles              land_cover (to z9); water, places, waterways and the optional forest_reserves
 *                             and sub_basins (to z12); roads and the optional trails (to z14). English names.
 *   streams/                  the derived stream network and what the rain trace reads (pipeline/09_streams.py)
 *   buildings.pmtiles         building, building_part, z13-14, with the fused height and its source
 */
export const DATA_BASE = new URL('data/', document.baseURI).href;
/**
 * The commit of the `data` branch the site was built with (pages.yml sets it), added to every data address. A new
 * release then has new addresses, so neither a browser nor GitHub's servers can answer with a piece of the old one.
 */
const RELEASE = import.meta.env?.VITE_DATA_VERSION ? `?v=${import.meta.env.VITE_DATA_VERSION}` : '';
export const BASE_ARCHIVE = `${DATA_BASE}base.pmtiles${RELEASE}`;
export const BUILDINGS_ARCHIVE = `${DATA_BASE}buildings.pmtiles${RELEASE}`;
/** One file of the streams layer; none is fetched before the layer is switched on. */
export const streamsFile = (name: string): string => `${DATA_BASE}streams/${name}${RELEASE}`;
/** Tile URL template of the base archive, shared by every source that reads it (see style.ts). */
export const BASE_TILES = `pmtiles://${BASE_ARCHIVE}/{z}/{x}/{y}`;
/** west, south, east, north. Pipeline WIDE_BBOX: land cover, water and places reach this far. */
export const WIDE_BOUNDS: [number, number, number, number] = [29.5, 26.8, 40.6, 35.8];
/** Pipeline CONTEXT_BBOX: roads, waterways and the optional layers stay inside it. */
export const DETAIL_BOUNDS: [number, number, number, number] = [33.95, 29.25, 36.15, 33.55];
/** Address template of the terrain tiles: the map's DEM sources and the profile's own reader both use it. */
export const TERRAIN_TILES = `${DATA_BASE}terrain/{z}/{x}/{y}.webp${RELEASE}`;
export const TERRAIN_TILE_SIZE = 512;
export const TERRAIN_MINZOOM = 5;
export const TERRAIN_MAXZOOM = 12;

export const DEFAULT_EXAGGERATION = 1.5;
/** Height used when a footprint has neither `height` nor `num_floors` (the large majority in Israel). */
export const DEFAULT_BUILDING_HEIGHT_M = 9;
export const METRES_PER_FLOOR = 3.2;

export const COUNTRY_BOUNDS: LngLatBoundsLike = [[34.2, 29.45], [35.9, 33.35]];
/** Extent of the low-zoom surround (pipeline WIDE_BBOX); panning stops here. */
export const MAX_BOUNDS: LngLatBoundsLike = [[29.5, 26.8], [40.6, 35.8]];

/** What public/streets-tlv.json covers (scripts/build-streets.py): Tel Aviv-Yafo and its neighbours. */
export const STREET_BOUNDS: [number, number, number, number] = [34.735, 32.025, 34.855, 32.15];

export interface Preset {
  id: string;
  he: string;
  en: string;
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}

export const PRESETS: Preset[] = [
  { id: 'tlv', he: 'תל אביב', en: 'Tel Aviv', center: [34.7895, 32.0745], zoom: 15.2, pitch: 62, bearing: -25 },
  { id: 'jlm', he: 'ירושלים', en: 'Jerusalem', center: [35.2305, 31.7767], zoom: 15.2, pitch: 62, bearing: 20 },
  { id: 'haifa', he: 'חיפה', en: 'Haifa', center: [34.995, 32.81], zoom: 15.2, pitch: 65, bearing: 160 },
  { id: 'masada', he: 'מצדה וים המלח', en: 'Masada & Dead Sea', center: [35.3536, 31.3156], zoom: 13.2, pitch: 72, bearing: 70 },
  { id: 'ramon', he: 'מכתש רמון', en: 'Makhtesh Ramon', center: [34.84, 30.6], zoom: 11.4, pitch: 65, bearing: 35 },
  { id: 'kinneret', he: 'כנרת', en: 'Sea of Galilee', center: [35.59, 32.8], zoom: 11.2, pitch: 62, bearing: -10 },
  { id: 'hermon', he: 'חרמון', en: 'Mt. Hermon', center: [35.77, 33.33], zoom: 11.6, pitch: 68, bearing: 20 },
  { id: 'eilat', he: 'אילת', en: 'Eilat', center: [34.94, 29.55], zoom: 12.6, pitch: 65, bearing: -15 },
];
