/**
 * What click-for-info says about a map feature. No map and no DOM here.
 *
 * Every value comes out of a tile, which is other people's data (OpenStreetMap names, ministry attribute
 * tables). The caller writes these strings as text, never as HTML.
 */
import type { Lang } from '../i18n';
import type { ToolString } from './strings';
import { markColour, term } from './terms';

export interface InfoLine {
  /** What kind of thing it is, as a wording key. */
  label: ToolString;
  /** Its name or class from the data; '' when the data has none. */
  value: string;
  /** A wording key to add after the value (a seasonal stream). */
  note?: ToolString;
}

type Props = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');

/** The map's layers that click-for-info reads, topmost first. Building layers are handled apart: they get the full card. */
export const INFO_LAYERS = [
  'label-city', 'label-city-mid', 'label-city-small', 'label-town', 'label-village', 'label-hood',
  'label-landmark', 'label-peak', 'label-park', 'label-road',
  'trails', 'bike-tracks', 'roads-major', 'roads-minor', 'rail',
  'sub-basins-area', 'forest-reserves', 'rivers', 'waterways', 'water', 'land-cover',
];

/** One line for a feature of one of INFO_LAYERS, or null when there is nothing worth saying. */
export function describeFeature(layerId: string, props: Props, lang: Lang = 'en'): InfoLine | null {
  const words = (value: unknown): string => term(text(value), lang);
  const name = (lang === 'he' && text(props.name_he)) || text(props.name);
  switch (layerId) {
    case 'label-city':
    case 'label-city-mid':
    case 'label-city-small':
    case 'label-village':
    case 'label-town':
    case 'label-hood':
      return name ? { label: 'place', value: name } : null;
    case 'label-landmark':
    case 'label-peak':
      return { label: props.kind === 'crater' ? 'crater' : 'summit', value: name };
    case 'label-park':
      return { label: props.kind === 'reserve' ? 'reserve' : 'park', value: name };
    case 'label-road':
      return { label: 'road', value: text(props.ref) };
    case 'trails':
      return { label: 'trail', value: [text(props.name), markColour(text(props.colour), lang)].filter(Boolean).join(', ') };
    case 'bike-tracks':
      return { label: 'bikeTrack', value: '' };
    case 'roads-major':
    case 'roads-minor':
      return { label: 'road', value: words(props.class) };
    case 'rail':
      return { label: 'rail', value: '' };
    case 'sub-basins-area':
      return { label: 'subBasin', value: [text(props.stream), text(props.basin)].filter(Boolean).join(', ') };
    case 'forest-reserves':
      return { label: 'forestReserve', value: [text(props.name), text(props.number)].filter(Boolean).join(', ') };
    case 'rivers':
    case 'waterways':
      return { label: 'waterway', value: words(props.subtype), ...(props.intermittent === true ? { note: 'seasonal' as const } : {}) };
    case 'water':
      return { label: 'water', value: words(props.subtype) };
    case 'land-cover':
      return text(props.subtype) ? { label: 'landCover', value: words(props.subtype) } : null;
    default:
      return null;
  }
}

/** Lines for a list of features: the first of each distinct line, at most `limit`. */
export function describeFeatures(features: { layerId: string; properties: Props }[], limit = 6, lang: Lang = 'en'): InfoLine[] {
  const seen = new Set<string>();
  const lines: InfoLine[] = [];
  for (const feature of features) {
    const line = describeFeature(feature.layerId, feature.properties, lang);
    if (!line) continue;
    const key = `${line.label}|${line.value}|${line.note ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(line);
    if (lines.length >= limit) break;
  }
  return lines;
}

export interface BuildingFacts {
  name: string;
  heightMetres: number;
  floors: number | null;
  /** Wording key for where the height comes from. */
  source: ToolString;
  errorMetres: number | null;
}

const HEIGHT_SOURCE: Record<string, ToolString> = { 'tlv-513-2019': 'sourceTlv', osm: 'sourceOsm', 'osm-floors': 'sourceOsmFloors' };

/**
 * The facts of the building card, from the attributes written by pipeline/06_fuse_heights.py.
 *
 * @param metresPerFloor  floor height used when only a floor count is known (data built before the fusion step)
 * @param defaultHeight   height the map draws when nothing is known
 */
export function buildingFacts(props: Props, metresPerFloor: number, defaultHeight: number): BuildingFacts {
  const number = (value: unknown): number | null => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));
  const height = number(props.height), floors = number(props.num_floors), error = number(props.height_error);
  const known = HEIGHT_SOURCE[String(props.height_source)];
  return {
    name: text(props.name),
    heightMetres: height ?? (floors !== null ? floors * metresPerFloor : defaultHeight),
    floors,
    source: known ?? (height !== null ? 'sourceData' : floors !== null ? 'sourceFloors' : 'sourceDefault'),
    // An error figure on the 9 m default would be a guess about a guess.
    errorMetres: error !== null && (height !== null || floors !== null) ? error : null,
  };
}
