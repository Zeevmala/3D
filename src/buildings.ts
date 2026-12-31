import type { Map as MlMap } from 'maplibre-gl';
import { buildingColor, buildingLayers, BUILDINGS_3D_MINZOOM, buildingsSource, CLOSEUP_MINZOOM, FIRST_LABEL_LAYER, QUERYABLE_BUILDING_LAYERS } from './style';
import { onSettings, settings } from './settings';
import type { TileLoader } from './tiles';

export const BUILDINGS_SOURCE_ID = 'buildings';
/** One level before the flat footprints appear (z13), so the archive header is in hand on arrival. */
const ADD_AT_ZOOM = 12;

/**
 * How deep a tile MapLibre is to take at some distance from the camera; its own rule goes coarser with distance. This
 * archive has nothing coarser than z13, and blocks need z14, so by that rule the city ended on a straight line. Here the
 * tiles stay as deep as in the middle of the view up to a reach, and stop there. Blocks reach 11 km, as far as the close-up
 * city goes, and 5 km where that city stands in for them and they only answer clicks. Footprints reach 19 km past the middle seen from above, and less the more the view is tilted, down to the middle
 * itself from 73 degrees on: far away they are a haze that would cost many small downloads. Lengths are Mercator units, 0 to 1 around the world.
 */
export function buildingTileZoom(centreZoom: number, across: number, down: number, toCentre: number): number {
  const blocks = centreZoom >= CLOSEUP_MINZOOM && settings.quality !== 'off' ? 5 : 11;
  const reach = centreZoom < BUILDINGS_3D_MINZOOM ? Math.sqrt(Math.max(0, toCentre ** 2 - down ** 2)) + 27 * KM * Math.max(0, down / toCentre - 0.3) : blocks * KM;
  return across <= reach ? centreZoom : 0;
}
const KM = 1000 / (40075016 * Math.cos((31.5 * Math.PI) / 180));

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
    map.getSource(BUILDINGS_SOURCE_ID)!.calculateTileZoom = buildingTileZoom;
    // Under the moving water and the names of the streams layer, where that came first (overlays.ts says why).
    const above = ['streams-flow', 'streams-names', FIRST_LABEL_LAYER].find((id) => map.getLayer(id));
    for (const layer of buildingLayers(settings.facades)) map.addLayer(layer, above);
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
