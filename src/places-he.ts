/**
 * Hebrew names on the map. The base tiles carry English names only, so in the Hebrew interface the place labels read
 * a source of their own, filled from the search index (Hebrew and English names of every place, the most prominent
 * first). Fetched after the first frame.
 */
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import { HEBREW_PLACES_SOURCE } from './style';
import { type PlaceEntry, prepareIndex } from './tools/search-core';

export function placesToGeoJson(entries: PlaceEntry[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: entries.map(([hebrew, english, lng, lat, kind], rank) => ({
      // `name` is what click-for-info reads.
      type: 'Feature', properties: { name_he: hebrew || english, name: hebrew || english, kind, rank }, geometry: { type: 'Point', coordinates: [lng, lat] },
    })),
  };
}

export async function fillHebrewPlaces(map: MlMap): Promise<void> {
  const url = new URL('search-index.json', document.baseURI).href;
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
  (map.getSource(HEBREW_PLACES_SOURCE) as GeoJSONSource).setData(placesToGeoJson(prepareIndex(await answer.json()).places));
}
