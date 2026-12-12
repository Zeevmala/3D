import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { addProtocol, AttributionControl, Map as MlMap, NavigationControl, ScaleControl, setWorkerUrl } from 'maplibre-gl';
// MapLibre 6 is ESM-only and ships its worker as a separate module; have Vite bundle it and hand over the URL.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { Protocol } from 'pmtiles';
import { COUNTRY_BOUNDS, MAX_BOUNDS } from './config';
import { registerDemProtocol } from './dem';
import { applyLang, getLang } from './i18n';
import { resolveOvertureRelease } from './overture';
import { buildStyle } from './style';
import { initUi } from './ui';

async function main(): Promise<void> {
  applyLang();
  setWorkerUrl(workerUrl);
  registerDemProtocol();
  addProtocol('pmtiles', new Protocol().tile);

  const release = await resolveOvertureRelease();

  const map = new MlMap({
    container: 'map',
    style: buildStyle(release),
    bounds: COUNTRY_BOUNDS,
    fitBoundsOptions: { padding: 30 },
    pitch: 35,
    maxPitch: 80,
    minZoom: 5.5,
    maxZoom: 18.5,
    maxBounds: MAX_BOUNDS,
    hash: true,
    attributionControl: false,
  });

  // Controls sit opposite the panel: panel at inline-start, controls at inline-end.
  const controlSide = getLang() === 'he' ? 'top-left' : 'top-right';
  map.addControl(new NavigationControl({ visualizePitch: true }), controlSide);
  map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');
  map.addControl(new AttributionControl({ compact: true }), 'bottom-right');

  map.on('error', (e) => console.error('map error:', e.error?.message ?? e));
  map.once('load', () => initUi(map));

  // Exposed for debugging and automated checks.
  (window as unknown as { map: MlMap }).map = map;
}

void main();
