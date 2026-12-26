/**
 * Click-for-info: what is under a click, from the layers that are on screen.
 *
 * One feature query per click, limited to layers that exist and are switched on, in a box a few pixels
 * around the click (a finger is not a pixel). Nothing is fetched: the answer is in the tiles already drawn.
 */
import { Popup, type Map as MlMap, type MapGeoJSONFeature, type MapMouseEvent } from 'maplibre-gl';
import { DEFAULT_BUILDING_HEIGHT_M, DEFAULT_EXAGGERATION, METRES_PER_FLOOR } from '../config';
import { getLang } from '../i18n';
import { BUILDINGS_3D_MINZOOM, QUERYABLE_BUILDING_LAYERS } from '../style';
import { el } from './card';
import type { ToolContext } from './context';
import { buildingFacts, describeFeatures, INFO_LAYERS } from './info-core';
import { tt } from './strings';

/** Half the side of the query box, CSS pixels. */
const REACH_PX = 5;
let popup: Popup | null = null;

function definition(pairs: [string, string][]): HTMLDListElement {
  const list = el('dl');
  for (const [label, value] of pairs) list.append(el('dt', { textContent: label }), el('dd', { textContent: value, dir: 'auto' }));
  return list;
}

function buildingSection(feature: MapGeoJSONFeature): Node[] {
  const facts = buildingFacts(feature.properties ?? {}, METRES_PER_FLOOR, DEFAULT_BUILDING_HEIGHT_M);
  const pairs: [string, string][] = [[tt('height'), `${facts.heightMetres.toFixed(1)} ${tt('metres')}`]];
  if (facts.floors !== null) pairs.push([tt('floors'), String(facts.floors)]);
  pairs.push([tt('heightSource'), tt(facts.source)]);
  if (facts.errorMetres !== null) pairs.push([tt('heightError'), `± ${facts.errorMetres.toFixed(1)} ${tt('metres')}`]);
  return [el('h3', { textContent: facts.name || tt('building'), dir: 'auto' }), definition(pairs)];
}

/** Gap left between a popup and the panel, CSS pixels. */
const PANEL_GAP_PX = 12;

/**
 * The panel floats over the right side of the map, above everything the map draws. A popup that opens under it
 * is brought out by sliding the map to the left; the click stays under the popup's tip.
 */
function clearOfPanel(map: MlMap, shown: Popup): void {
  const panel = document.querySelector('#panel')?.getBoundingClientRect();
  const box = shown.getElement?.()?.getBoundingClientRect();
  // A collapsed panel has no box.
  if (!panel?.width || !box) return;
  const under = box.right + PANEL_GAP_PX - panel.left;
  if (under > 0 && box.bottom > panel.top && box.top < panel.bottom) map.panBy([under, 0], { duration: 300 });
}

/** Show what is at a click. Called by the page for every map click that no tool has taken. */
export function showInfo(ctx: ToolContext, e: MapMouseEvent): void {
  const { map } = ctx;
  // On a phone the open panel covers the map; the answer is shown on the map, so the panel folds first.
  ctx.showMap();
  const visible = (id: string): boolean => !!map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none';

  // Buildings: the exact pixel. A box would also catch the tower next door, which stands in front in a tilted view.
  const buildingLayers = map.getZoom() >= BUILDINGS_3D_MINZOOM ? QUERYABLE_BUILDING_LAYERS.filter(visible) : [];
  const building = buildingLayers.length ? map.queryRenderedFeatures(e.point, { layers: buildingLayers })[0] : undefined;

  const layers = INFO_LAYERS.filter(visible);
  const { x, y } = e.point;
  const features = layers.length
    ? map.queryRenderedFeatures([[x - REACH_PX, y - REACH_PX], [x + REACH_PX, y + REACH_PX]], { layers })
    : [];
  const lines = describeFeatures(features.map((f) => ({ layerId: f.layer.id, properties: f.properties ?? {} })));

  const content = el('div', { class: 'info-popup', dir: getLang() === 'he' ? 'rtl' : 'ltr' });
  if (building) content.append(...buildingSection(building));
  else content.append(el('h3', { textContent: tt('whatsHere') }));

  // The terrain mesh's own height at the click, taken back from the exaggerated value the map works in.
  const terrain = map.getTerrain();
  const raw = map.queryTerrainElevation(e.lngLat);
  const here: [string, string][] = [];
  if (raw !== null) here.push([tt('elevation'), `${Math.round(raw / (terrain?.exaggeration ?? DEFAULT_EXAGGERATION))} ${tt('metres')}`]);
  here.push([tt('coordinates'), `${e.lngLat.lat.toFixed(5)}, ${e.lngLat.lng.toFixed(5)}`]);
  if (building) content.append(el('h4', { textContent: tt('whatsHere') }));
  content.append(definition(here));

  if (lines.length) {
    const list = el('ul');
    for (const line of lines) {
      const detail = [line.value, line.note ? tt(line.note) : ''].filter(Boolean).join(' · ');
      list.append(el('li', { textContent: detail ? `${tt(line.label)}: ${detail}` : tt(line.label), dir: 'auto' }));
    }
    content.append(list);
  }

  popup?.remove();
  popup = new Popup({ maxWidth: '280px' }).setLngLat(e.lngLat).setDOMContent(content).addTo(map);
  clearOfPanel(map, popup);
}
