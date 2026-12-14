import { Popup, type Map as MlMap, type MapGeoJSONFeature } from 'maplibre-gl';
import { COUNTRY_BOUNDS, DEFAULT_BUILDING_HEIGHT_M, DEFAULT_EXAGGERATION, METRES_PER_FLOOR, PRESETS } from './config';
import { applyLang, getLang, setLang, t } from './i18n';
import { LAYERS_UNDER_IMAGERY, OFEK_ENABLED, OFEK_LAYER_ID } from './ofek';
import { BUILDING_LAYERS, HEIGHT_RAMP, LABEL_LAYERS, QUERYABLE_BUILDING_LAYERS, UNKNOWN_HEIGHT_COLOR } from './style';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function setVisibility(map: MlMap, layers: string[], visible: boolean): void {
  for (const id of layers) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function buildingPopupHtml(f: MapGeoJSONFeature): string {
  const p = f.properties ?? {};
  const height = p.height != null ? Number(p.height) : null;
  const floors = p.num_floors != null ? Number(p.num_floors) : null;
  const shown = height ?? (floors != null ? floors * METRES_PER_FLOOR : DEFAULT_BUILDING_HEIGHT_M);
  const source = height != null ? t('measured') : floors != null ? t('fromFloors') : t('assumed');
  const name = typeof p.name === 'string' ? p.name : t('building');
  const rows = [
    `<dt>${t('height')}</dt><dd>${shown.toFixed(1)} ${t('metres')}</dd>`,
    floors != null ? `<dt>${t('floors')}</dt><dd>${floors}</dd>` : '',
    `<dt>${t('heightSource')}</dt><dd>${source}</dd>`,
  ].join('');
  return `<div class="popup" dir="${getLang() === 'he' ? 'rtl' : 'ltr'}"><h3>${escapeHtml(name)}</h3><dl>${rows}</dl></div>`;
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

export function initUi(map: MlMap): void {
  applyLang();
  renderLegend();
  renderPresets(map);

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
  buildingsBox.addEventListener('change', () => {
    setVisibility(map, BUILDING_LAYERS, buildingsBox.checked);
    // Flat footprints stay under the photography even when buildings are on.
    if (imageryBox.checked) setVisibility(map, ['buildings-flat'], false);
  });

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
  map.on('mousemove', (e) => {
    // queryTerrainElevation returns the exaggerated value; divide to report true metres.
    const raw = map.queryTerrainElevation(e.lngLat);
    const elev = raw == null ? '' : ` · ${t('elevation')} ${Math.round(raw / exaggeration)} ${t('metres')}`;
    readout.textContent = `${e.lngLat.lat.toFixed(5)}, ${e.lngLat.lng.toFixed(5)}${elev}`;
  });
  map.on('mouseout', () => (readout.textContent = ''));

  for (const layer of QUERYABLE_BUILDING_LAYERS) {
    map.on('click', layer, (e) => {
      const f = e.features?.[0];
      if (!f) return;
      new Popup({ maxWidth: '260px' }).setLngLat(e.lngLat).setHTML(buildingPopupHtml(f)).addTo(map);
    });
    map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
  }
}
