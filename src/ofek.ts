import { addProtocol, type RasterLayerSpecification, type RasterSourceSpecification } from 'maplibre-gl';

/**
 * Ofek aerial imagery (WMTS 1.0.0, KVP GetTile only, PNG, 256 px tiles).
 *
 * The service URL carries an access key in its path, so it is never committed: it comes from the
 * build-time variable VITE_OFEK_WMTS_URL (a repository secret in CI). Without it the layer does not exist.
 * Note that a static site cannot hide it: once set, the key is in the shipped JavaScript.
 */
const SERVICE_URL = /^https:\/\/maps\.ofekonline\.com\/mapservice\/[A-Za-z0-9_-]+\/service$/;
const serviceUrl = (import.meta.env.VITE_OFEK_WMTS_URL ?? '').trim();

export const OFEK_ENABLED = SERVICE_URL.test(serviceUrl);
export const OFEK_SOURCE_ID = 'ofek';
export const OFEK_LAYER_ID = 'ofek';

/** The 2025 + 2026 national mosaic; yearly layers (arzi2019 ... arzi2026) exist but are left out on purpose. */
const LAYER = 'arzi2025_2026';
/** EPSG:3857, north-west origin, 2^z x 2^z matrices: XYZ maps straight onto it, but matrix ids are two digits ("00"-"21"). */
const MATRIX_SET = 'webmercator';
/** WGS84BoundingBox advertised for arzi2025_2026; keeps MapLibre from requesting tiles outside it. */
const BOUNDS: [number, number, number, number] = [34.244, 29.481, 35.882, 33.296];

/** Style layers that photography replaces. Buildings, labels and terrain stay. */
export const LAYERS_UNDER_IMAGERY = ['relief-color', 'land-cover', 'hillshade', 'water', 'roads-minor', 'rail', 'roads-major', 'buildings-flat'];

function getTileUrl(z: number, x: number, y: number): string {
  const q = new URLSearchParams({
    SERVICE: 'WMTS',
    REQUEST: 'GetTile',
    VERSION: '1.0.0',
    LAYER,
    STYLE: 'default',
    FORMAT: 'image/png',
    TILEMATRIXSET: MATRIX_SET,
    TILEMATRIX: String(z).padStart(2, '0'),
    TILEROW: String(y),
    TILECOL: String(x),
  });
  return `${serviceUrl}?${q.toString()}`;
}

/** `ofek://z/x/y` -> KVP GetTile. A URL template cannot zero-pad {z}, hence the protocol. */
export function registerOfekProtocol(): void {
  if (!OFEK_ENABLED) return;
  addProtocol('ofek', async (params, abortController) => {
    const m = /^ofek:\/\/(\d+)\/(\d+)\/(\d+)$/.exec(params.url);
    if (!m) throw new Error(`Bad Ofek tile address: ${params.url}`);
    const res = await fetch(getTileUrl(Number(m[1]), Number(m[2]), Number(m[3])), { signal: abortController.signal });
    // Never echo the request URL: it contains the key.
    if (!res.ok) throw new Error(`Ofek tile ${m[1]}/${m[2]}/${m[3]} failed: HTTP ${res.status}`);
    return { data: await res.arrayBuffer() };
  });
}

export function ofekSource(): RasterSourceSpecification {
  return {
    type: 'raster',
    tiles: ['ofek://{z}/{x}/{y}'],
    tileSize: 256,
    minzoom: 5,
    // Map maxZoom is 18.5; 256 px tiles are requested one level deeper, so z19 is the deepest needed.
    maxzoom: 19,
    bounds: BOUNDS,
    attribution: 'Imagery: Ofek Aerial Photography',
  };
}

export function ofekLayer(): RasterLayerSpecification {
  return { id: OFEK_LAYER_ID, type: 'raster', source: OFEK_SOURCE_ID, layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 0 } };
}
