import type { LngLatBoundsLike } from 'maplibre-gl';

/** Mapzen/AWS Terrain Tiles, Terrarium encoding (SRTM ~30 m over Israel, GEBCO bathymetry offshore). */
export const DEM_UPSTREAM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
/** Native resolution of the DEM is reached around z12; deeper tiles are only upsampled. */
export const DEM_MAXZOOM = 12;

/** Overture Maps hosted PMTiles. Only the newest ~2 releases are kept, so the release is resolved at runtime. */
export const OVERTURE_TILES_BUCKET = 'https://overturemaps-extras-us-west-2.s3.amazonaws.com';
export const OVERTURE_FALLBACK_RELEASE = '2026-11-18.0';

export const DEFAULT_EXAGGERATION = 1.5;
/** Height used when a footprint has neither `height` nor `num_floors` (the large majority in Israel). */
export const DEFAULT_BUILDING_HEIGHT_M = 9;
export const METRES_PER_FLOOR = 3.2;

export const COUNTRY_BOUNDS: LngLatBoundsLike = [[34.15, 29.4], [35.95, 33.4]];
export const MAX_BOUNDS: LngLatBoundsLike = [[30.5, 26.5], [39.5, 36.0]];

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
  { id: 'tlv', he: 'תל אביב', en: 'Tel Aviv', center: [34.7895, 32.0745], zoom: 14.6, pitch: 62, bearing: -25 },
  { id: 'jlm', he: 'ירושלים', en: 'Jerusalem', center: [35.2305, 31.7767], zoom: 14.2, pitch: 62, bearing: 20 },
  { id: 'haifa', he: 'חיפה', en: 'Haifa', center: [34.995, 32.81], zoom: 13.2, pitch: 65, bearing: 160 },
  { id: 'masada', he: 'מצדה וים המלח', en: 'Masada & Dead Sea', center: [35.3536, 31.3156], zoom: 13.2, pitch: 72, bearing: 70 },
  { id: 'ramon', he: 'מכתש רמון', en: 'Makhtesh Ramon', center: [34.84, 30.6], zoom: 11.4, pitch: 65, bearing: 35 },
  { id: 'kinneret', he: 'כנרת', en: 'Sea of Galilee', center: [35.59, 32.8], zoom: 11.2, pitch: 62, bearing: -10 },
  { id: 'hermon', he: 'חרמון', en: 'Mt. Hermon', center: [35.77, 33.33], zoom: 11.6, pitch: 68, bearing: 20 },
  { id: 'eilat', he: 'אילת', en: 'Eilat', center: [34.94, 29.55], zoom: 12.6, pitch: 65, bearing: -15 },
];
