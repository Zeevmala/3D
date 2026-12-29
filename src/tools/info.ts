/**
 * Click-for-info: what is under a click, from the layers that are on screen.
 *
 * One feature query per click, limited to layers that exist and are switched on, in a box a few pixels
 * around the click (a finger is not a pixel). Nothing is fetched: the answer is in the tiles already drawn.
 */
import { Popup, type LngLatLike, type MapGeoJSONFeature, type MapMouseEvent } from 'maplibre-gl';
import { DEFAULT_BUILDING_HEIGHT_M, DEFAULT_EXAGGERATION, METRES_PER_FLOOR } from '../config';
import { getLang } from '../i18n';
import { BUILDINGS_3D_MINZOOM, QUERYABLE_BUILDING_LAYERS } from '../style';
import { el } from './card';
import type { ToolContext } from './context';
import { buildingFacts, describeFeatures, INFO_LAYERS } from './info-core';
import { tt } from './strings';

/** Told of every building a click describes; what it returns is where the popup stands. Explore mode flies there. */
type BuildingTaker = (building: MapGeoJSONFeature) => LngLatLike;
let buildingTaker: BuildingTaker | null = null;
export function takeBuildings(taker: BuildingTaker | null): void {
  buildingTaker = taker;
}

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

/** The popup's width, CSS pixels. Centred on a click, half of it stands to each side. */
const POPUP_WIDTH_PX = 280;

/**
 * The panel floats over the right side of the map, above everything the map draws. A popup centred on a click
 * close to the panel would stand partly under it, so there the popup opens to the left of the click instead:
 * its corner on the click, the map unmoved. Elsewhere MapLibre chooses the side, as before.
 */
export function anchorBesidePanel(point: { x: number; y: number }): 'bottom-right' | 'top-right' | undefined {
  // The map fills the window, so the click and the panel's box are in the same pixels. A collapsed panel has no box.
  const panel = document.querySelector('#panel')?.getBoundingClientRect();
  if (!panel?.width || point.x + POPUP_WIDTH_PX / 2 <= panel.left) return undefined;
  // Above the click where there is room for the card, below it near the top of the window.
  return point.y > 300 ? 'bottom-right' : 'top-right';
}

/** Show what is at a click. Called by the page for every map click that no tool has taken. */
export function showInfo(ctx: ToolContext, e: MapMouseEvent): void {
  const { map } = ctx;
  // While the streams are on, a click asks where the rain of that place goes.
  if (map.getLayer('streams') && map.getLayoutProperty('streams', 'visibility') !== 'none') {
    import('./streams').then((streams) => streams.traceAt(ctx, e.lngLat)).catch((error) => console.error('streams:', error));
    return;
  }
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
  const lines = describeFeatures(features.map((f) => ({ layerId: f.layer.id, properties: f.properties ?? {} })), undefined, getLang());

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
  const anchor = anchorBesidePanel(e.point);
  const taken = building && buildingTaker?.(building);
  // The taker brings the building to the middle of the view: the popup stands above it there.
  popup = new Popup({ maxWidth: `${POPUP_WIDTH_PX}px`, ...(taken ? { anchor: 'bottom', offset: 56 } : anchor && { anchor }) }).setLngLat(taken || e.lngLat).setDOMContent(content).addTo(map);
}
