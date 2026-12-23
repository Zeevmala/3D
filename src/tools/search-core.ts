/**
 * Place-name search over the index built by pipeline/08_search_index.py. No map and no DOM here.
 *
 * The index is a plain list, already ordered from the most to the least prominent place, so "the first good
 * match" is also the most likely one. A few thousand names need no search library: one pass over the list
 * takes well under a millisecond.
 */

/** Hebrew name, English name (either may be ''), longitude, latitude, kind. */
export type PlaceEntry = [he: string, en: string, lng: number, lat: number, kind: number];

/** What the index file holds. */
export interface SearchIndexFile {
  version: 1;
  /** Where the names come from, for the credit line. */
  attribution: string;
  places: PlaceEntry[];
}

/** Kinds, as written by the pipeline: 0 city, 1 town, 2 village, 3 smaller locality, 4 neighbourhood. */
export const KIND_ZOOM = [11.5, 13, 14, 14.5, 15];

export interface PreparedIndex {
  places: PlaceEntry[];
  /** Normalised Hebrew and English name of each place, same order. */
  keys: [string, string][];
}

/**
 * Fold a name or a query to the form names are compared in: lower case; Latin accents and Hebrew vowel points
 * removed; apostrophes, geresh, quotes and gershayim removed (so "Be'er Sheva" matches "beer sheva" and
 * "ת״א" matches "תא"); hyphens, the Hebrew maqaf and other punctuation turned into spaces; spaces collapsed.
 */
export function normalize(text: string): string {
  return text
    .normalize('NFKD')
    // Combining marks: Latin diacritics and Hebrew niqqud and cantillation.
    .replace(/[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g, '')
    .replace(/['’‘`"“”\u05f3\u05f4]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
}

/** Check a parsed index file and precompute the comparison keys. Entries that are not well-formed are dropped. */
export function prepareIndex(file: unknown): PreparedIndex {
  const list = (file as SearchIndexFile | null)?.places;
  if (!Array.isArray(list)) throw new Error('search index: no places list');
  const places = list.filter(
    (p): p is PlaceEntry =>
      Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string'
      && Number.isFinite(p[2]) && Number.isFinite(p[3]) && Math.abs(p[2]) <= 180 && Math.abs(p[3]) <= 90
      && Number.isInteger(p[4]) && p[4] >= 0 && p[4] < KIND_ZOOM.length,
  );
  return { places, keys: places.map((p) => [normalize(p[0]), normalize(p[1])]) };
}

/** How well a name answers a query: 4 the whole name, 3 its start, 2 the start of a later word, 1 anywhere, 0 not at all. */
function score(key: string, query: string): number {
  if (!key) return 0;
  if (key === query) return 4;
  if (key.startsWith(query)) return 3;
  if (key.includes(` ${query}`)) return 2;
  // A two-letter fragment inside a word matches half the country.
  return query.length >= 3 && key.includes(query) ? 1 : 0;
}

export interface SearchHit {
  place: PlaceEntry;
  /** True when the Hebrew name is the one that matched, so the list shows that one first. */
  hebrew: boolean;
}

/** The best `limit` places for a query: better kinds of match first, and within a kind the more prominent place. */
export function searchPlaces(index: PreparedIndex, query: string, limit = 8): SearchHit[] {
  const q = normalize(query);
  if (!q) return [];
  const tiers: SearchHit[][] = [[], [], [], []];
  for (let i = 0; i < index.places.length; i++) {
    const he = score(index.keys[i][0], q), en = score(index.keys[i][1], q);
    const best = Math.max(he, en);
    if (best > 0) tiers[4 - best].push({ place: index.places[i], hebrew: he >= en });
    // The list is in prominence order, so once the best tier is full nothing later can displace it.
    if (tiers[0].length >= limit) break;
  }
  return tiers.flat().slice(0, limit);
}
