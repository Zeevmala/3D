import type { Map as MlMap, MapGeoJSONFeature, MapMouseEvent, PointLike } from 'maplibre-gl';
import type { PMTiles } from 'pmtiles';
import { addBuildingsWhenNeeded, addCloseupWhenNeeded } from './buildings';
import { COUNTRY_BOUNDS, DEFAULT_EXAGGERATION, PRESETS, STREET_BOUNDS } from './config';
import { applyLang, getLang, setLang, t } from './i18n';
import { hidePanelOnPhone, viewPadding } from './panel';
import type { Quality } from './quality';
import { LAYERS_UNDER_IMAGERY, OFEK_ENABLED, OFEK_LAYER_ID } from './ofek';
import { BUILDING_LAYERS, BUILDINGS_3D_MINZOOM, CLOSEUP_MINZOOM, HEIGHT_RAMP, LABEL_LAYERS, PLASTER_UNKNOWN_COLOR, QUERYABLE_BUILDING_LAYERS, UNKNOWN_HEIGHT_COLOR } from './style';
import { onSettings, pixelRatio, setSettings, settings } from './settings';
import type { TileLoader } from './tiles';
import type { ToolContext, ToolModules } from './tools/context';

/**
 * The tools, each behind its own import(): the browser downloads a tool the first time it is used, and
 * none of them is in the startup budget. Only the buttons and this table are.
 */
const TOOLS: { [K in keyof ToolModules]: () => Promise<ToolModules[K]> } = {
  info: () => import('./tools/info'),
  search: () => import('./tools/search'),
  measure: () => import('./tools/measure'),
  track: () => import('./tools/import'),
  sun: () => import('./tools/sun-tool'),
  tour: () => import('./tools/tour'),
  share: () => import('./tools/share'),
  image: () => import('./tools/snapshot'),
  explore: () => import('./tools/explore'),
};
/** The tools that have a button in the panel. */
type ButtonTool = 'measure' | 'track' | 'sun' | 'tour' | 'share' | 'image';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Layers that are not in the style yet (buildings before z12) are skipped; they get the state when added. */
function setVisibility(map: MlMap, layers: string[], visible: boolean): void {
  for (const id of layers) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
}

/**
 * Offer the optional layers the base archive holds. The module and the archive's layer list are fetched
 * only now, after the first frame, so neither delays it.
 */
async function renderOverlays(map: MlMap, base: PMTiles): Promise<void> {
  const { availableOverlays, setOverlay } = await import('./interface');
  const overlays = await availableOverlays(base);
  if (!overlays.length) return;
  const box = $('overlays');
  for (const overlay of overlays) {
    const label = document.createElement('label');
    label.className = 'check';
    const input = document.createElement('input');
    input.type = 'checkbox';
    // The share link reads and sets the layer toggles by this name (tools/viewstate.ts).
    input.dataset.layer = overlay.id;
    input.addEventListener('change', () => setOverlay(map, overlay, input.checked));
    const text = document.createElement('span');
    text.textContent = overlay.label[getLang()];
    label.append(input, ' ', text);
    box.append(label);
  }
  $('overlays-section').hidden = false;
}

/** The street sign and its names are fetched the first time the camera comes close to a place that has them. */
function addStreetSignWhenNeeded(map: MlMap): void {
  const check = (): void => {
    const { lng, lat } = map.getCenter();
    const [west, south, east, north] = STREET_BOUNDS;
    if (map.getZoom() < CLOSEUP_MINZOOM || lng < west || lng > east || lat < south || lat > north) return;
    map.off('moveend', check);
    import('./street-sign').then((sign) => sign.startStreetSign(map)).catch((e) => console.error('street sign:', e));
  };
  map.on('moveend', check);
  check();
}

function renderPresets(map: MlMap): void {
  const box = $('presets');
  box.replaceChildren();
  const add = (label: string, onClick: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', onClick);
    box.append(b);
  };
  // Worked out at the click: the panel may have been collapsed or the window resized since.
  add(t('country'), () => map.fitBounds(COUNTRY_BOUNDS, { pitch: 35, bearing: 0, padding: viewPadding(), duration: 2500 }));
  for (const p of PRESETS) {
    add(p[getLang()], () =>
      map.flyTo({ center: p.center, zoom: p.zoom, pitch: p.pitch, bearing: p.bearing, duration: 4500, essential: true }),
    );
  }
}

/** The height colours are explained only while the map shows them; the grey of an unknown height always is. */
function renderLegend(): void {
  $('legend-ramp').hidden = $('legend-ticks').hidden = settings.facades;
  $('legend-unknown').style.background = settings.facades ? PLASTER_UNKNOWN_COLOR : UNKNOWN_HEIGHT_COLOR;
  const max = HEIGHT_RAMP[HEIGHT_RAMP.length - 1][0];
  const stops = HEIGHT_RAMP.map(([h, c]) => `${c} ${(h / max) * 100}%`).join(', ');
  // The ramp reads low-to-high left-to-right in both languages, matching the LTR tick labels.
  $('legend-ramp').style.background = `linear-gradient(to right, ${stops})`;
  $('legend-ticks').replaceChildren(
    ...[0, 50, 100, 150, 200, max].map((v) => {
      const s = document.createElement('span');
      s.textContent = v === max ? `${v}+` : String(v);
      return s;
    }),
  );
}

export function initUi(map: MlMap, base: PMTiles, loader: TileLoader): void {
  applyLang();
  renderLegend();
  renderPresets(map);

  // How the pointer looks is in pointer.css; without it the browser's own shows.
  const pointer = (state: '' | 'draw' | 'over'): void => { map.getContainer().dataset.pointer = state; };
  const loaded = new Set<keyof ToolModules>();
  const failed = (e: unknown): void => console.error('tool:', e);
  let clickTaker: ((e: MapMouseEvent) => void) | null = null;
  let addressTimer = 0;
  const ctx: ToolContext = {
    map,
    tool<K extends keyof ToolModules>(name: K): Promise<ToolModules[K]> {
      loaded.add(name);
      return TOOLS[name]() as Promise<ToolModules[K]>;
    },
    isLoaded: (name) => loaded.has(name),
    takeClicks(handler) {
      clickTaker = handler;
      pointer(handler ? 'draw' : '');
    },
    viewChanged() {
      // One address write once the changes pause. Browsers allow about a hundred history writes in ten
      // seconds, and MapLibre's own camera hash draws on the same allowance; a dragged sun slider would spend it.
      clearTimeout(addressTimer);
      addressTimer = window.setTimeout(() => void ctx.tool('share').then((share) => share.syncAddress(ctx)).catch(failed), 300);
    },
    showMap: hidePanelOnPhone,
  };

  import('./interface').then((i) => i.startInterface(ctx)).catch(failed);

  // An address that carries layers or a sun time (a shared link) is applied once the layer toggles exist.
  const shared = /[?&](layers|sun)=/.test(location.search);
  renderOverlays(map, base)
    .catch((e) => console.error('optional layers:', e))
    .then(() => (shared ? ctx.tool('share').then((share) => share.applyViewState(ctx)) : undefined))
    .catch(failed);

  $('tools').addEventListener('click', (e) => {
    const name = (e.target as HTMLElement).closest<HTMLElement>('[data-tool]')?.dataset.tool as ButtonTool | undefined;
    if (!name) return;
    // On a phone the card would open under the panel.
    ctx.showMap();
    ctx.tool(name).then((tool) => tool.open(ctx)).catch(failed);
  });
  const searchInput = $<HTMLInputElement>('search-input');
  searchInput.addEventListener(
    'focus',
    () => void ctx.tool('search').then((search) => search.attach(ctx, searchInput, $<HTMLUListElement>('search-results'))).catch(failed),
    { once: true },
  );
  // Any change to a toggle rewrites the address, so the address bar is always a link to this view.
  $('panel').addEventListener('change', (e) => {
    if ((e.target as HTMLElement).dataset.layer) ctx.viewChanged();
  });

  $('lang').addEventListener('click', () => {
    setLang(getLang() === 'he' ? 'en' : 'he');
    // Reload so the map's labels and the page's direction change together; the URL hash keeps the camera.
    location.reload();
  });

  const slider = $<HTMLInputElement>('exaggeration');
  const sliderOut = $('exaggeration-value');
  let exaggeration = DEFAULT_EXAGGERATION;
  slider.value = String(exaggeration);
  sliderOut.textContent = `×${exaggeration.toFixed(1)}`;
  slider.addEventListener('input', () => {
    exaggeration = Number(slider.value);
    sliderOut.textContent = `×${exaggeration.toFixed(1)}`;
    map.setTerrain({ source: 'dem-terrain', exaggeration });
  });

  const buildingsBox = $<HTMLInputElement>('toggle-buildings');
  const facadesBox = $<HTMLInputElement>('toggle-facades');
  facadesBox.checked = settings.facades;
  onSettings(renderLegend);
  facadesBox.addEventListener('change', () => setSettings({ facades: facadesBox.checked }));
  const quality = $<HTMLSelectElement>('quality');
  quality.value = settings.quality;
  quality.addEventListener('change', () => {
    // A quality in the address would win again on the next visit.
    const url = new URL(location.href);
    url.searchParams.delete('quality');
    history.replaceState(null, '', url);
    setSettings({ quality: quality.value as Quality });
    $('quality-hint').hidden = false;
  });
  const applyRatio = (): void => {
    if (map.getPixelRatio() !== pixelRatio()) map.setPixelRatio(pixelRatio());
  };
  onSettings(applyRatio);
  // Browser zoom and a move to another screen change the pixels there are.
  addEventListener('resize', applyRatio);
  const imageryBox = $<HTMLInputElement>('toggle-imagery');
  const applyBuildingVisibility = (): void => {
    setVisibility(map, BUILDING_LAYERS, buildingsBox.checked);
    // Flat footprints stay under the photography even when buildings are on.
    if (imageryBox.checked) setVisibility(map, ['buildings-flat'], false);
  };
  buildingsBox.addEventListener('change', applyBuildingVisibility);
  addBuildingsWhenNeeded(map, applyBuildingVisibility);
  addCloseupWhenNeeded(map, loader);
  addStreetSignWhenNeeded(map);
  if (getLang() === 'he') import('./places-he').then((places) => places.fillHebrewPlaces(map)).catch(failed);

  if (OFEK_ENABLED) {
    $('imagery-row').hidden = false;
    imageryBox.addEventListener('change', () => {
      const on = imageryBox.checked;
      setVisibility(map, [OFEK_LAYER_ID], on);
      setVisibility(map, LAYERS_UNDER_IMAGERY.filter((id) => id !== 'buildings-flat'), !on);
      setVisibility(map, ['buildings-flat'], !on && buildingsBox.checked);
    });
  }
  $<HTMLInputElement>('toggle-labels').addEventListener('change', (e) =>
    setVisibility(map, LABEL_LAYERS, (e.target as HTMLInputElement).checked),
  );

  const readout = $('readout');
  /** Buildings under a screen point; skipped (no query at all) where none can be drawn. */
  const buildingsAt = (point: PointLike): MapGeoJSONFeature[] =>
    buildingsBox.checked && map.getZoom() >= BUILDINGS_3D_MINZOOM && map.getLayer(QUERYABLE_BUILDING_LAYERS[0])
      ? map.queryRenderedFeatures(point, { layers: QUERYABLE_BUILDING_LAYERS })
      : [];

  // One rAF-throttled handler for the readout and the pointer cursor. Per-layer mouseenter/mouseleave
  // listeners would each run their own feature query on every mouse event (four per move for two layers).
  let pending: { lng: number; lat: number; x: number; y: number } | null = null;
  map.on('mousemove', (e) => {
    const first = pending === null;
    pending = { lng: e.lngLat.lng, lat: e.lngLat.lat, x: e.point.x, y: e.point.y };
    if (!first) return;
    requestAnimationFrame(() => {
      const p = pending;
      pending = null;
      if (!p) return;
      // queryTerrainElevation returns the exaggerated value; divide to report true metres.
      const raw = map.queryTerrainElevation([p.lng, p.lat]);
      const elev = raw == null ? '' : ` · ${t('elevation')} ${Math.round(raw / exaggeration)} ${t('metres')}`;
      readout.textContent = `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}${elev}`;
      // While a tool is taking clicks (drawing a line) the pointer is its own.
      if (!clickTaker) pointer(buildingsAt([p.x, p.y]).length ? 'over' : '');
    });
  });
  map.on('mouseout', () => {
    pending = null;
    readout.textContent = '';
    if (!clickTaker) pointer('');
  });

  // A click goes to the tool that asked for clicks, else to click-for-info, which is fetched on the first click.
  map.on('click', (e) => {
    if (clickTaker) clickTaker(e);
    else ctx.tool('info').then((info) => info.showInfo(ctx, e)).catch(failed);
  });
}
