import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { addProtocol, AttributionControl, Map as MlMap, NavigationControl, setWorkerUrl } from 'maplibre-gl';
// MapLibre 6 is ESM-only and ships its worker as a separate module; have Vite bundle it and hand over the URL.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { PMTiles, Protocol } from 'pmtiles';
import { ArchiveSource } from './archive';
import { BASE_ARCHIVE, BUILDINGS_ARCHIVE, COUNTRY_BOUNDS, DATA_BASE, MAX_BOUNDS, streamsFile } from './config';
import { applyLang, getLang, mapLocale, t } from './i18n';
import { initPanel, viewPadding } from './panel';
import { smoothEdges } from './quality';
import { LightScaleControl } from './scale';
import { pixelRatio, settings } from './settings';
import { buildStyle } from './style';
import { shareTiles, type TileLoader } from './tiles';
import { initUi } from './ui';

function main(): void {
  applyLang();
  initPanel();
  // ?embed=1 hides the panels, for an iframe on another page (style.css). The map then waits for Ctrl + scroll
  // or two fingers, so scrolling the host page does not zoom the map by accident.
  const embed = /[?&]embed=1(&|$)/.test(location.search);
  document.documentElement.classList.toggle('embed', embed);
  setWorkerUrl(workerUrl);
  // metadata: an archive read by URL (buildings) brings its own credit line, written by the pipeline.
  const protocol = new Protocol({ metadata: true });
  // The base archive is read by three sources (style.ts); register it here so the panel can ask it which layers it holds.
  const base = new PMTiles(new ArchiveSource(BASE_ARCHIVE));
  protocol.add(base);
  // Named here for their reader (archive.ts); nothing of them is fetched until the camera comes near (buildings.ts) or
  // the layer is switched on (overlays.ts).
  for (const url of [BUILDINGS_ARCHIVE, streamsFile('streams.pmtiles')]) protocol.add(new PMTiles(new ArchiveSource(url)));
  const shared = shareTiles(protocol.tile as unknown as TileLoader, (url) => url.startsWith(`pmtiles://${DATA_BASE}`), 64);
  // Shared by both archives: the base map's three sources read the same tiles, and so do the plain and the close-up buildings.
  addProtocol('pmtiles', shared as unknown as Parameters<typeof addProtocol>[1]);

  // Keep the country clear of the control panel, which is docked to the right on wide screens.
  const padding = viewPadding(embed);

  // Asked before the map exists: with `hash: true` it writes its own # into the address as it is made.
  const linked = location.hash.length > 1;
  const map = new MlMap({
    container: 'map',
    style: buildStyle(getLang()),
    center: [35.05, 31.4],
    zoom: 6.8,
    pitch: 35,
    maxPitch: 80,
    minZoom: 5,
    maxZoom: 18.5,
    maxBounds: MAX_BOUNDS,
    hash: true,
    attributionControl: false,
    cooperativeGestures: embed,
    // A right drag turns the map the same way wherever on the screen it starts.
    aroundCenter: false,
    locale: mapLocale(),
    pixelRatio: pixelRatio(),
    canvasContextAttributes: { antialias: smoothEdges(settings.quality, devicePixelRatio) },
  });

  // The zoom buttons sit opposite the panel, which is on the right whatever the language.
  map.addControl(new NavigationControl({ visualizePitch: true }), 'top-left');
  // Not MapLibre's ScaleControl: with terrain on, it reads the depth buffer back from the GPU on every move.
  map.addControl(new LightScaleControl(100, [t('metres'), t('kilometres')]), 'bottom-left');
  map.addControl(new AttributionControl({ compact: true }), 'bottom-right');
  // The source details wait for a click on their icon. MapLibre opens them the first time it folds them, so it is told
  // that this has been done. #osm-credit (index.html) stands beside the icon meanwhile.
  document.querySelector('.maplibregl-ctrl-attrib')?.classList.add('maplibregl-compact');

  // A shared link (URL hash) wins; otherwise frame the whole country.
  // index.html works the same view out for the picture it shows first.
  if (!linked) map.fitBounds(COUNTRY_BOUNDS, { padding, pitch: 35, duration: 0 });

  if (embed) {
    const link = document.getElementById('full-map') as HTMLAnchorElement;
    link.hidden = false;
    const fullMap = (): void => {
      const url = new URL(location.href);
      url.searchParams.delete('embed');
      link.href = url.href;
    };
    // A real link from the start (keyboard, middle click), refreshed at the click so the full map opens
    // on the view the visitor has reached.
    fullMap();
    for (const type of ['click', 'auxclick', 'contextmenu', 'focus']) link.addEventListener(type, fullMap);
  }

  // The picture shown while the map loads (index.html) goes when the map is whole, or as soon as the visitor moves it.
  const poster = document.getElementById('poster');
  const reveal = (): void => {
    poster?.classList.add('gone');
    setTimeout(() => poster?.remove(), 500);
  };
  map.once('load', reveal);
  map.once('movestart', reveal);

  map.on('error', (e) => console.error('map error:', e.error?.message ?? e));
  map.once('load', () => initUi(map, base, shared));

  // Exposed for debugging and automated checks.
  (window as unknown as { map: MlMap }).map = map;
}

main();
