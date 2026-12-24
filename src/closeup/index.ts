/**
 * The close-up tier, fetched with import() the first time the camera comes close (buildings.ts), so nothing of it,
 * three.js included, is in the startup budget.
 *
 * While it draws, the plain extrusions stay in the map at zero opacity: MapLibre then skips drawing them but still
 * answers "which building is this", which the pointer and click-for-info ask. They also come back at once if the
 * tier cannot run.
 */
import type { Map as MlMap } from 'maplibre-gl';
import { DATA_BASE, DEFAULT_BUILDING_HEIGHT_M, METRES_PER_FLOOR } from '../config';
import { CLOSEUP_LAYER, CLOSEUP_MINZOOM, DEFAULT_LIGHT, FIRST_LABEL_LAYER, HEIGHT_RAMP, QUERYABLE_BUILDING_LAYERS, UNKNOWN_HEIGHT_COLOR } from '../style';
import { STEPS } from '../quality';
import { drawing, governed, onSettings, pixelRatio, settings } from '../settings';
import type { TileLoader } from '../tiles';
import { Governor } from './governor';
import { CloseupLayer } from './layer';

export function startCloseup(map: MlMap, loader: TileLoader): CloseupLayer {
  const standIn = (ready: boolean): void => {
    for (const id of QUERYABLE_BUILDING_LAYERS) {
      if (!map.getLayer(id)) continue;
      map.setPaintProperty(id, 'fill-extrusion-opacity-transition', { duration: 0 });
      map.setPaintProperty(id, 'fill-extrusion-opacity', ready ? 0 : 1);
    }
  };
  const create = (): CloseupLayer => new CloseupLayer(CLOSEUP_LAYER, {
    load: async ({ z, x, y }, abort) => {
      const { data } = await loader({ url: `pmtiles://${DATA_BASE}buildings.pmtiles/${z}/${x}/${y}` }, abort);
      return data instanceof Uint8Array ? data : null;
    },
    minzoom: CLOSEUP_MINZOOM,
    restingLight: DEFAULT_LIGHT as { position: number[] },
    ramp: HEIGHT_RAMP,
    unknownColour: UNKNOWN_HEIGHT_COLOR,
    defaultHeight: DEFAULT_BUILDING_HEIGHT_M,
    metresPerFloor: METRES_PER_FLOOR,
    // Not inside the frame that finds out: MapLibre is half way through drawing the style then.
    onReady: (ready) => queueMicrotask(() => standIn(ready)),
  });

  let layer = create();
  const update = (): void => {
    const on = settings.quality !== 'off' && map.getLayoutProperty(QUERYABLE_BUILDING_LAYERS[0], 'visibility') !== 'none';
    // Leaves a little later than it comes, so a camera resting at the limit does not flicker between the two.
    const active = on && map.getZoom() >= CLOSEUP_MINZOOM - (layer.active ? 0.3 : 0);
    if (active === layer.active) return;
    layer.active = active;
    map.triggerRepaint();
  };
  const applySettings = (): void => {
    layer.facades = settings.facades;
    layer.drawing = drawing();
    update();
    map.triggerRepaint();
  };
  onSettings(applySettings);

  // Only frames that follow each other while the camera moves are timed: a still map draws when it likes.
  const governor = new Governor();
  let moved = false;
  let last = 0;
  map.on('move', () => { moved = true; });
  map.on('render', () => {
    const now = performance.now();
    const ms = last ? now - last : 0;
    last = moved ? now : 0;
    moved = false;
    if (!ms || !last || settings.quality !== 'auto' || !layer.active || !governor.frame(ms) || governed.step >= STEPS.length - 1) return;
    governed.step++;
    // Not inside the frame: a new ratio resizes the canvas being drawn on.
    queueMicrotask(() => {
      applySettings();
      map.setPixelRatio(pixelRatio());
    });
  });
  const add = (): void => {
    applySettings();
    map.addLayer(layer, FIRST_LABEL_LAYER);
    update();
  };
  add();
  map.on('zoom', update);
  // The buildings toggle changes the style, not the camera.
  map.on('styledata', update);
  // A lost context takes every texture and buffer with it. MapLibre restores its own layers, not custom ones.
  map.on('webglcontextrestored', () => {
    standIn(false);
    if (map.getLayer(CLOSEUP_LAYER)) map.removeLayer(CLOSEUP_LAYER);
    layer = create();
    add();
  });
  // For the benchmark and for debugging, like window.map.
  (window as unknown as { closeup: object }).closeup = { settled: () => layer.settled(), stats: () => ({ ...layer.stats(), quality: settings.quality, step: governed.step }) };
  return layer;
}
