import type { RasterLayerSpecification, RasterSourceSpecification } from 'maplibre-gl';

/**
 * Ofek aerial imagery, served through the Ofek proxy Worker (workers/ofek-proxy).
 *
 * The Ofek service URL carries an access key, so the browser never sees it: the Worker holds it as a secret
 * and answers plain XYZ requests (`<proxy>/<layer>/<z>/<x>/<y>.png`). The build only needs the proxy's public
 * address in VITE_OFEK_TILE_URL. Without it the layer does not exist.
 */
const PROXY_URL = /^(https:\/\/[^\s?#]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
const proxyUrl = (import.meta.env?.VITE_OFEK_TILE_URL ?? '').trim().replace(/\/+$/, '');

export const OFEK_ENABLED = PROXY_URL.test(proxyUrl);
export const OFEK_SOURCE_ID = 'ofek';
export const OFEK_LAYER_ID = 'ofek';

/** The 2025 + 2026 national mosaic; the proxy also serves the yearly layers (arzi2019 ... arzi2026). */
const LAYER = 'arzi2025_2026';
/** WGS84BoundingBox advertised for arzi2025_2026; keeps MapLibre from requesting tiles outside it. */
const BOUNDS: [number, number, number, number] = [34.244, 29.481, 35.882, 33.296];

/** Style layers that photography replaces. Buildings, labels and terrain stay. */
export const LAYERS_UNDER_IMAGERY = ['relief-color', 'land-cover', 'hillshade', 'waterways', 'rivers', 'sea-beyond', 'water', 'shoreline', 'parks', 'roads-minor-casing', 'roads-major-casing', 'roads-minor', 'rail', 'rail-dash', 'roads-major', 'buildings-flat'];

export function ofekSource(): RasterSourceSpecification {
  return {
    type: 'raster',
    tiles: [`${proxyUrl}/${LAYER}/{z}/{x}/{y}.png`],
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
