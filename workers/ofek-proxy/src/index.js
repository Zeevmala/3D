/**
 * Ofek imagery proxy (Cloudflare Worker).
 *
 * Holds the Ofek WMTS service URL, which carries an access key, as the secret OFEK_WMTS_URL, so the key
 * never reaches the browser or the repository. The map asks for plain XYZ tiles:
 *
 *   GET /<layer>/<z>/<x>/<y>.png
 *
 * and the Worker turns each into a WMTS KVP GetTile request. It serves only the listed layers, zooms 5 to 19,
 * tiles over Israel, and only to the origins in ALLOWED_ORIGINS, then caches tiles at the edge.
 *
 * @typedef {{ OFEK_WMTS_URL?: string, ALLOWED_ORIGINS?: string }} Env
 */

const SERVICE_URL = /^https:\/\/maps\.ofekonline\.com\/mapservice\/[A-Za-z0-9_-]+\/service$/;

/** Web Mercator mosaics in the service's capabilities. The ITM variants are left out on purpose. */
export const LAYERS = new Set([
  'arzi2019',
  'arzi2020',
  'arzi2021',
  'arzi2022',
  'arzi2023',
  'arzi2024',
  'arzi2025',
  'arzi2026',
  'arzi2025_2026',
]);

export const MIN_ZOOM = 5;
export const MAX_ZOOM = 19;

/** lon/lat box around the advertised extent, widened slightly so edge tiles are not cut. */
const BOUNDS = { west: 34.1, south: 29.3, east: 36.0, north: 33.5 };

const TILE_PATH = /^\/([a-z0-9_]+)\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.png$/;

/** Tile cached for a day in browsers and a week at the edge; the mosaics change rarely. */
const CACHE_CONTROL = 'public, max-age=86400, s-maxage=604800';

/**
 * Slippy-map tile column/row containing a lon/lat at zoom z (EPSG:3857, north-west origin).
 * @param {number} lon
 * @param {number} lat
 * @param {number} z
 * @returns {[number, number]}
 */
export function lonLatToTile(lon, lat, z) {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const r = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return [x, y];
}

/**
 * True when tile z/x/y overlaps the Israel box.
 * @param {number} z
 * @param {number} x
 * @param {number} y
 */
export function inBounds(z, x, y) {
  const [x0, y0] = lonLatToTile(BOUNDS.west, BOUNDS.north, z);
  const [x1, y1] = lonLatToTile(BOUNDS.east, BOUNDS.south, z);
  return x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

/**
 * Upstream KVP GetTile URL. TileMatrix ids are zero-padded ("05" ... "19").
 * @param {string} serviceUrl
 * @param {string} layer
 * @param {number} z
 * @param {number} x
 * @param {number} y
 */
export function upstreamUrl(serviceUrl, layer, z, x, y) {
  const q = new URLSearchParams({
    SERVICE: 'WMTS',
    REQUEST: 'GetTile',
    VERSION: '1.0.0',
    LAYER: layer,
    STYLE: 'default',
    FORMAT: 'image/png',
    TILEMATRIXSET: 'webmercator',
    TILEMATRIX: String(z).padStart(2, '0'),
    TILEROW: String(y),
    TILECOL: String(x),
  });
  return `${serviceUrl}?${q.toString()}`;
}

/**
 * The request's origin if it is allowed, else null. Browsers send Origin on cross-origin fetches;
 * Referer is the fallback. "*" in ALLOWED_ORIGINS allows any caller.
 * @param {Request} request
 * @param {Env} env
 * @returns {string | null}
 */
export function allowedOrigin(request, env) {
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (allowed.includes('*')) return '*';
  let origin = request.headers.get('Origin');
  if (!origin) {
    const referer = request.headers.get('Referer');
    if (referer) {
      try {
        origin = new URL(referer).origin;
      } catch {
        origin = null;
      }
    }
  }
  return origin && allowed.includes(origin) ? origin : null;
}

/**
 * @param {string} body
 * @param {number} status
 * @param {string | null} origin
 */
function text(body, status, origin) {
  const headers = new Headers({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  if (origin) headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Vary', 'Origin');
  return new Response(body, { status, headers });
}

/**
 * @param {Response} res
 * @param {string} origin
 */
function withCors(res, origin) {
  const out = new Response(res.body, res);
  out.headers.set('Access-Control-Allow-Origin', origin);
  out.headers.set('Vary', 'Origin');
  return out;
}

export default {
  /**
   * @param {Request} request
   * @param {Env} env
   * @param {{ waitUntil(p: Promise<unknown>): void }} ctx
   * @returns {Promise<Response>}
   */
  async fetch(request, env, ctx) {
    const origin = allowedOrigin(request, env);
    if (!origin) return text('Forbidden', 403, null);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Max-Age': '86400',
          Vary: 'Origin',
        },
      });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return text('Method not allowed', 405, origin);

    const serviceUrl = (env.OFEK_WMTS_URL ?? '').trim();
    if (!SERVICE_URL.test(serviceUrl)) return text('Proxy not configured', 503, origin);

    const url = new URL(request.url);
    const m = TILE_PATH.exec(url.pathname);
    if (!m) return text('Not found', 404, origin);
    const [, layer, zs, xs, ys] = m;
    const z = Number(zs);
    const x = Number(xs);
    const y = Number(ys);
    if (!LAYERS.has(layer) || z < MIN_ZOOM || z > MAX_ZOOM || x >= 2 ** z || y >= 2 ** z || !inBounds(z, x, y)) {
      return text('Not found', 404, origin);
    }

    // Cache key is the public tile path only, so the key never appears in it.
    const cacheKey = new Request(`${url.origin}/${layer}/${z}/${x}/${y}.png`, { method: 'GET' });
    const cache = typeof caches !== 'undefined' ? /** @type {any} */ (caches).default : null;
    if (cache) {
      const hit = await cache.match(cacheKey);
      if (hit) return withCors(hit, origin);
    }

    let upstream;
    try {
      upstream = await fetch(upstreamUrl(serviceUrl, layer, z, x, y), { headers: { Accept: 'image/png' } });
    } catch {
      return text('Upstream unreachable', 502, origin);
    }
    // Never pass upstream bodies or URLs through on error: they may echo the key.
    if (upstream.status === 404) return text('Not found', 404, origin);
    if (!upstream.ok) return text(`Upstream error ${upstream.status}`, 502, origin);
    const type = upstream.headers.get('Content-Type') ?? '';
    if (!type.startsWith('image/')) return text('Upstream returned no image', 502, origin);

    const res = new Response(upstream.body, {
      status: 200,
      headers: { 'Content-Type': type, 'Cache-Control': CACHE_CONTROL },
    });
    if (cache) ctx.waitUntil(cache.put(cacheKey, res.clone()));
    return withCors(res, origin);
  },
};
