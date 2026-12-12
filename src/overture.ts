import { OVERTURE_FALLBACK_RELEASE, OVERTURE_TILES_BUCKET } from './config';

/**
 * Overture publishes planet-wide PMTiles per release and prunes old ones, so a hard-coded release
 * eventually 404s. List the bucket and take the newest; fall back to the pinned release if the
 * listing fails.
 */
export async function resolveOvertureRelease(): Promise<string> {
  try {
    const res = await fetch(`${OVERTURE_TILES_BUCKET}/?list-type=2&prefix=tiles/&delimiter=/`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const releases = [...xml.matchAll(/<Prefix>tiles\/(\d{4}-\d{2}-\d{2}\.\d+)\/<\/Prefix>/g)].map((m) => m[1]).sort();
    const latest = releases.at(-1);
    if (latest) return latest;
    throw new Error('no releases listed');
  } catch (err) {
    console.warn('Overture release lookup failed, using pinned release', err);
    return OVERTURE_FALLBACK_RELEASE;
  }
}

export function overtureSourceUrl(release: string, theme: 'buildings' | 'base' | 'divisions' | 'transportation'): string {
  return `pmtiles://${OVERTURE_TILES_BUCKET}/tiles/${release}/${theme}.pmtiles`;
}
