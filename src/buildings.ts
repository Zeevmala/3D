import type { Map as MlMap } from 'maplibre-gl';
import { buildingLayers, buildingsSource, FIRST_LABEL_LAYER } from './style';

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
    for (const layer of buildingLayers()) map.addLayer(layer, FIRST_LABEL_LAYER);
    onAdded();
  };
  map.on('zoom', check);
  check();
}
