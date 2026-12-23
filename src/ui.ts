import { Popup, type Map as MlMap, type MapGeoJSONFeature, type PointLike } from 'maplibre-gl';
import type { PMTiles } from 'pmtiles';
import { addBuildingsWhenNeeded } from './buildings';
import { COUNTRY_BOUNDS, DEFAULT_BUILDING_HEIGHT_M, DEFAULT_EXAGGERATION, METRES_PER_FLOOR, PRESETS } from './config';
import { applyLang, getLang, setLang, t, type StringKey } from './i18n';
import { LAYERS_UNDER_IMAGERY, OFEK_ENABLED, OFEK_LAYER_ID } from './ofek';
import { BUILDING_LAYERS, BUILDINGS_3D_MINZOOM, HEIGHT_RAMP, LABEL_LAYERS, QUERYABLE_BUILDING_LAYERS, UNKNOWN_HEIGHT_COLOR } from './style';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Layers that are not in the style yet (buildings before z12) are skipped; they get the state when added. */
function setVisibility(map: MlMap, layers: string[], visible: boolean): void {
  for (const id of layers) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Popup wording for a `height_source` written by the pipeline (pipeline/06_fuse_heights.py). */
const HEIGHT_SOURCE_LABEL: Record<string, StringKey> = {
  'tlv-513-2019': 'sourceTlv',
  osm: 'sourceOsm',
  'osm-floors': 'sourceOsmFloors',
};

function buildingPopupHtml(f: MapGeoJSONFeature): string {
  const p = f.properties ?? {};
  const height = p.height != null ? Number(p.height) : null;
  const floors = p.num_floors != null ? Number(p.num_floors) : null;
  const error = p.height_error != null ? Number(p.height_error) : null;
  const shown = height ?? (floors != null ? floors * METRES_PER_FLOOR : DEFAULT_BUILDING_HEIGHT_M);
  const known = HEIGHT_SOURCE_LABEL[String(p.height_source)];
  // Data built before the fusion step has no pipeline source; fall back to what the attributes imply.
  const source = known ? t(known) : height != null ? t('measured') : floors != null ? t('fromFloors') : t('assumed');
  const name = typeof p.name === 'string' ? p.name : t('building');
  const rows = [
    `<dt>${t('height')}</dt><dd>${shown.toFixed(1)} ${t('metres')}</dd>`,
    floors != null ? `<dt>${t('floors')}</dt><dd>${floors}</dd>` : '',
    `<dt>${t('heightSource')}</dt><dd>${source}</dd>`,
    error != null && (height != null || floors != null) ? `<dt>${t('heightError')}</dt><dd>± ${error.toFixed(1)} ${t('metres')}</dd>` : '',
  ].join('');
  return `<div class="popup" dir="${getLang() === 'he' ? 'rtl' : 'ltr'}"><h3>${escapeHtml(name)}</h3><dl>${rows}</dl></div>`;
}

/**
 * Offer the optional layers the base archive holds. The module and the archive's layer list are fetched
 * only now, after the first frame, so neither delays it.
 */
async function renderOverlays(map: MlMap, base: PMTiles): Promise<void> {
  const { availableOverlays, setOverlay } = await import('./overlays');
  const overlays = await availableOverlays(base);
  if (!overlays.length) return;
  const box = $('overlays');
  for (const overlay of overlays) {
    const label = document.createElement('label');
    label.className = 'check';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.addEventListener('change', () => setOverlay(map, overlay, input.checked));
    const text = document.createElement('span');
    text.textContent = t(overlay.label);
    label.append(input, ' ', text);
    box.append(label);
  }
  $('overlays-section').hidden = false;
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
  const panelPad = innerWidth > 640 ? 320 : 30;
  const padding = { top: 30, bottom: 110, left: getLang() === 'he' ? 30 : panelPad, right: getLang() === 'he' ? panelPad : 30 };
  add(t('country'), () => map.fitBounds(COUNTRY_BOUNDS, { pitch: 35, bearing: 0, padding, duration: 2500 }));
  for (const p of PRESETS) {
    add(p[getLang()], () =>
      map.flyTo({ center: p.center, zoom: p.zoom, pitch: p.pitch, bearing: p.bearing, duration: 4500, essential: true }),
    );
  }
}

function renderLegend(): void {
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
  $('legend-unknown').style.background = UNKNOWN_HEIGHT_COLOR;
}

export function initUi(map: MlMap, base: PMTiles): void {
  applyLang();
  renderLegend();
  renderPresets(map);
  renderOverlays(map, base).catch((e) => console.error('optional layers:', e));

  $('lang').addEventListener('click', () => {
    setLang(getLang() === 'he' ? 'en' : 'he');
    // Reload so map controls swap sides with the text direction; the URL hash keeps the camera.
    location.reload();
  });

  const panel = $('panel');
  const toggle = $('panel-toggle');
  toggle.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
  });
  if (matchMedia('(max-width: 640px)').matches) {
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
  }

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
  const imageryBox = $<HTMLInputElement>('toggle-imagery');
  const applyBuildingVisibility = (): void => {
    setVisibility(map, BUILDING_LAYERS, buildingsBox.checked);
    // Flat footprints stay under the photography even when buildings are on.
    if (imageryBox.checked) setVisibility(map, ['buildings-flat'], false);
  };
  buildingsBox.addEventListener('change', applyBuildingVisibility);
  addBuildingsWhenNeeded(map, applyBuildingVisibility);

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
  const canvas = map.getCanvas();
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
      canvas.style.cursor = buildingsAt([p.x, p.y]).length ? 'pointer' : '';
    });
  });
  map.on('mouseout', () => {
    pending = null;
    readout.textContent = '';
    canvas.style.cursor = '';
  });

  // One query for both building layers, so a click on a building part opens one popup, not two.
  map.on('click', (e) => {
    const f = buildingsAt(e.point)[0];
    if (!f) return;
    new Popup({ maxWidth: '260px' }).setLngLat(e.lngLat).setHTML(buildingPopupHtml(f)).addTo(map);
  });
}
