/** What a MapLibre protocol handler answers for one request. */
export interface TileResponse {
  data: Uint8Array | null | unknown;
  cacheControl?: string;
  expires?: string;
}
export interface TileRequest {
  url: string;
  type?: string;
}
export type TileLoader = (request: TileRequest, abort: AbortController) => Promise<TileResponse>;

interface Entry {
  promise: Promise<TileResponse>;
  controller: AbortController;
  waiting: number;
  settled: boolean;
}

/**
 * Let several map sources read the same tile with one download.
 *
 * base.pmtiles holds layers with different maximum zooms, and the style reads it through one source per
 * maximum zoom so each layer is overzoomed past its own limit. At low zoom those sources ask for the very
 * same z/x/y; without this they would each fetch it. Requests for a URL that is in flight, or was answered
 * recently, share that one answer.
 *
 * Each caller gets its own copy of the bytes: MapLibre hands the buffer to its worker, which empties the
 * original. A shared download is cancelled only when every caller that waited for it has gone.
 *
 * @param load      the real loader (the PMTiles protocol)
 * @param isShared  which URLs to share; others pass straight through
 * @param capacity  how many answered tiles to remember (least recently used goes first)
 */
export function shareTiles(load: TileLoader, isShared: (url: string) => boolean, capacity = 32): TileLoader {
  const cache = new Map<string, Entry>();

  return async (request, abort) => {
    if (request.type === 'json' || !isShared(request.url)) return load(request, abort);

    const key = request.url;
    let entry = cache.get(key);
    if (entry) {
      // Re-insert: a Map iterates in insertion order, so the first key is always the least recently used.
      cache.delete(key);
      cache.set(key, entry);
    } else {
      const controller = new AbortController();
      const created: Entry = { promise: load(request, controller), controller, waiting: 0, settled: false };
      created.promise.then(
        () => { created.settled = true; },
        () => { created.settled = true; if (cache.get(key) === created) cache.delete(key); },
      );
      cache.set(key, created);
      entry = created;
      for (const [oldKey, old] of cache) {
        if (cache.size <= capacity) break;
        // Never drop a download someone is still waiting for.
        if (old.settled) cache.delete(oldKey);
      }
    }

    const shared = entry;
    const response = await new Promise<TileResponse>((resolve, reject) => {
      if (abort.signal.aborted) {
        reject(abort.signal.reason);
        return;
      }
      const counted = !shared.settled;
      if (counted) shared.waiting++;
      const leave = (): void => {
        // This caller is gone. Cancel the download only if nobody else waits for it.
        if (counted && --shared.waiting <= 0 && !shared.settled) {
          shared.controller.abort();
          if (cache.get(key) === shared) cache.delete(key);
        }
        reject(abort.signal.reason);
      };
      abort.signal.addEventListener('abort', leave, { once: true });
      shared.promise.then(
        (answer) => { abort.signal.removeEventListener('abort', leave); resolve(answer); },
        (error) => { abort.signal.removeEventListener('abort', leave); reject(error); },
      );
    });
    return { ...response, data: response.data instanceof Uint8Array ? response.data.slice() : response.data };
  };
}
