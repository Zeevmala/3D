import type { Map as MlMap } from 'maplibre-gl';
import { buildingColor, buildingLayers, buildingsSource, CLOSEUP_MINZOOM, FIRST_LABEL_LAYER, QUERYABLE_BUILDING_LAYERS } from './style';
import { onSettings, settings } from './settings';
import type { TileLoader } from './tiles';

export const BUILDINGS_SOURCE_ID = 'buildings';
/** One level before the flat footprints appear (z13), so the archive header is in hand on arrival. */
const ADD_AT_ZOOM = 12;

/**
 * Add the buildings source and layers the first time the camera reaches ADD_AT_ZOOM.
 *
 * Every source in the style fetches its PMTiles header at startup, whether or not its layers are visible
 * at the current zoom. Buildings start at z13, so at the national view that fetch only delays the first frame.
 * `onAdded` runs once, after the layers exist, so the caller can apply the panel's toggles to them.
 */
export function addBuildingsWhenNeeded(map: MlMap, onAdded: () => void): void {
  const check = (): void => {
    if (map.getZoom() < ADD_AT_ZOOM || map.getSource(BUILDINGS_SOURCE_ID)) return;
    map.off('zoom', check);
    map.addSource(BUILDINGS_SOURCE_ID, buildingsSource());
    for (const layer of buildingLayers(settings.facades)) map.addLayer(layer, FIRST_LABEL_LAYER);
    let drawn = settings.facades;
    onSettings(() => {
      if (settings.facades === drawn) return;
      drawn = settings.facades;
      for (const id of QUERYABLE_BUILDING_LAYERS) map.setPaintProperty(id, 'fill-extrusion-color', buildingColor(drawn));
    });
    onAdded();
  };
  map.on('zoom', check);
  check();
}

/** Fetch and start the close-up tier (closeup/) the first time the camera comes near enough. It is a separate download. */
export function addCloseupWhenNeeded(map: MlMap, loader: TileLoader): void {
  let started = false;
  const check = (): void => {
    if (started || settings.quality === 'off' || map.getZoom() < CLOSEUP_MINZOOM || !map.getSource(BUILDINGS_SOURCE_ID)) return;
    started = true;
    map.off('zoom', check);
    import('./closeup').then(({ startCloseup }) => startCloseup(map, loader)).catch((e) => console.error('close-up:', e));
  };
  map.on('zoom', check);
  onSettings(check);
  check();
}
