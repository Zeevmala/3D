/**
 * Read a track file (GPX or GeoJSON) into lines of WGS84 longitude and latitude. Runs in the browser; the
 * file never leaves the device.
 *
 * CRS note: GPX is WGS84 by definition and RFC 7946 GeoJSON is too. A GeoJSON file in another CRS (Israel TM
 * grid coordinates in metres, for example) fails the range check and is refused with a message, not drawn in
 * the wrong place.
 */
import type { LngLat } from './geodesy';

export interface Track {
  /** A name from the file, if it has one. Text from someone else's file: show it as text, never as HTML. */
  name: string | null;
  lines: LngLat[][];
}

/** Why a file was refused; the tool turns it into a sentence. */
export type TrackError = 'empty' | 'not-a-track' | 'not-wgs84' | 'too-big';
export class TrackFileError extends Error {
  readonly reason: TrackError;
  constructor(reason: TrackError) {
    super(reason);
    this.reason = reason;
  }
}

/** Above this the browser tab would stall; a day's ride at one point a second is about 30,000 points. */
export const MAX_TRACK_POINTS = 200_000;

function validPoint(lng: number, lat: number): boolean {
  return Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90;
}

/** Drop consecutive duplicates and lines left with fewer than two points; enforce the point limit. */
function finish(name: string | null, lines: LngLat[][]): Track {
  const kept: LngLat[][] = [];
  let points = 0;
  for (const line of lines) {
    const out: LngLat[] = [];
    for (const p of line) {
      const last = out[out.length - 1];
      if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
    }
    if (out.length >= 2) {
      kept.push(out);
      points += out.length;
    }
  }
  if (!kept.length) throw new TrackFileError('empty');
  if (points > MAX_TRACK_POINTS) throw new TrackFileError('too-big');
  return { name: name?.trim().slice(0, 120) || null, lines: kept };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeEntities = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, code: string) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole;
    const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  });

/**
 * GPX: every track segment (`trkseg`) and every route (`rte`) becomes a line. Waypoints are not lines and are skipped.
 *
 * The file is scanned for point tags, not parsed as a document: only the `lat` and `lon` attributes are read,
 * so there is nothing in the file that could be interpreted, and the same code runs in the tests without a browser.
 */
export function parseGpx(text: string): Track {
  // Comments and CDATA could hold text that looks like a tag.
  const xml = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  if (!/<(?:\w+:)?gpx[\s>]/i.test(xml)) throw new TrackFileError('not-a-track');
  const lines: LngLat[][] = [];
  const container = /<(?:\w+:)?(trkseg|rte)\b[^>]*>([\s\S]*?)<\/(?:\w+:)?\1>/gi;
  const point = /<(?:\w+:)?(?:trkpt|rtept)\b([^>]*)>/gi;
  const attribute = (attrs: string, name: string): number => {
    const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs);
    return m ? Number((m[1] ?? m[2]).trim()) : NaN;
  };
  for (const block of xml.matchAll(container)) {
    const line: LngLat[] = [];
    for (const p of block[2].matchAll(point)) {
      const lat = attribute(p[1], 'lat'), lng = attribute(p[1], 'lon');
      if (!validPoint(lng, lat)) throw new TrackFileError('not-wgs84');
      line.push([lng, lat]);
    }
    lines.push(line);
  }
  // The track's own name, else the file's metadata name. A waypoint's name is not the track's.
  const name = /<(?:\w+:)?(?:trk|rte)\b[^>]*>[\s\S]*?<(?:\w+:)?name\b[^>]*>([^<]*)</i.exec(xml) ?? /<(?:\w+:)?metadata\b[^>]*>[\s\S]*?<(?:\w+:)?name\b[^>]*>([^<]*)</i.exec(xml);
  return finish(name ? decodeEntities(name[1]) : null, lines);
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function isPosition(value: Json): value is number[] {
  return Array.isArray(value) && value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number';
}

function toLine(coords: Json): LngLat[] {
  if (!Array.isArray(coords)) throw new TrackFileError('not-a-track');
  return coords.map((c) => {
    if (!isPosition(c)) throw new TrackFileError('not-a-track');
    if (!validPoint(c[0], c[1])) throw new TrackFileError('not-wgs84');
    return [c[0], c[1]] as LngLat;
  });
}

/** GeoJSON: every LineString and MultiLineString, and the rings of every Polygon, anywhere in the file. */
export function parseGeoJson(text: string): Track {
  let root: Json;
  try {
    root = JSON.parse(text) as Json;
  } catch {
    throw new TrackFileError('not-a-track');
  }
  const lines: LngLat[][] = [];
  let name: string | null = null;
  const lists = (coords: Json): Json[] => {
    if (!Array.isArray(coords)) throw new TrackFileError('not-a-track');
    return coords;
  };
  const visit = (node: Json, depth: number): void => {
    if (node === null || typeof node !== 'object' || Array.isArray(node) || depth > 8) return;
    switch (node.type) {
      case 'FeatureCollection':
        for (const feature of Array.isArray(node.features) ? node.features : []) visit(feature, depth + 1);
        break;
      case 'Feature': {
        const props = node.properties;
        if (name === null && props && typeof props === 'object' && !Array.isArray(props) && typeof props.name === 'string') name = props.name;
        visit(node.geometry ?? null, depth + 1);
        break;
      }
      case 'GeometryCollection':
        for (const geometry of Array.isArray(node.geometries) ? node.geometries : []) visit(geometry, depth + 1);
        break;
      case 'LineString':
        lines.push(toLine(node.coordinates));
        break;
      case 'MultiLineString':
      case 'Polygon':
        for (const part of lists(node.coordinates)) lines.push(toLine(part));
        break;
      case 'MultiPolygon':
        for (const polygon of lists(node.coordinates)) for (const ring of lists(polygon)) lines.push(toLine(ring));
        break;
      default:
        break;
    }
  };
  if (root === null || typeof root !== 'object' || Array.isArray(root) || typeof root.type !== 'string') throw new TrackFileError('not-a-track');
  visit(root, 0);
  return finish(name, lines);
}

/** Pick the parser from the content, not the file name: a `.json` export of a GPX app is still GeoJSON. */
export function parseTrack(text: string): Track {
  const start = text.trimStart().replace(/^\uFEFF/, '');
  if (start.startsWith('{')) return parseGeoJson(start);
  if (start.startsWith('<')) return parseGpx(start);
  throw new TrackFileError('not-a-track');
}

/** west, south, east, north of all the lines. */
export function trackBounds(lines: LngLat[][]): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const line of lines) {
    for (const [lng, lat] of line) {
      if (lng < w) w = lng;
      if (lng > e) e = lng;
      if (lat < s) s = lat;
      if (lat > n) n = lat;
    }
  }
  return [w, s, e, n];
}
