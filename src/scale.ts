import type { ControlPosition, IControl, Map as MlMap } from 'maplibre-gl';

/** WGS84 semi-major axis; MapLibre's Web Mercator world is this sphere. */
const EARTH_RADIUS_M = 6378137;
/** MapLibre's zoom levels are defined for 512 px tiles. */
const WORLD_TILE_PX = 512;

/**
 * Metres per CSS pixel at the map centre, computed from zoom and latitude alone.
 *
 * Web Mercator stretches distances by 1/cos(lat), so ground resolution shrinks with cos(lat).
 * In a pitched view this is the horizontal scale at the screen centre; scale elsewhere on screen differs.
 */
export function metresPerPixel(zoom: number, latitude: number): number {
  const latRad = (latitude * Math.PI) / 180;
  return (2 * Math.PI * EARTH_RADIUS_M * Math.cos(latRad)) / (WORLD_TILE_PX * 2 ** zoom);
}

/** Largest 1, 2, 3 or 5 x 10^n that does not exceed `value`. */
export function roundDistance(value: number): number {
  const exp = Math.floor(Math.log10(value));
  const d = value / 10 ** exp;
  const step = d >= 10 ? 10 : d >= 5 ? 5 : d >= 3 ? 3 : d >= 2 ? 2 : 1;
  // Divide for negative powers so 0.3 stays 0.3 rather than 0.30000000000000004.
  return exp >= 0 ? step * 10 ** exp : step / 10 ** -exp;
}

export interface ScaleBar {
  /** Bar width in CSS pixels. */
  width: number;
  label: string;
}

/** The bar for a given resolution: a round distance whose bar fits in `maxWidthPx`. */
export function scaleBar(mPerPx: number, maxWidthPx: number, [m, km] = ['m', 'km']): ScaleBar {
  const maxMetres = mPerPx * maxWidthPx;
  const inKm = maxMetres >= 1000;
  const distance = roundDistance(inKm ? maxMetres / 1000 : maxMetres);
  const metres = inKm ? distance * 1000 : distance;
  return { width: Math.round(metres / mPerPx), label: `${distance} ${inKm ? km : m}` };
}

/**
 * A metric scale bar that never touches the GPU.
 *
 * MapLibre's ScaleControl unprojects two screen points on every move; with terrain on, each unproject
 * reads the depth buffer back from the GPU, which stalls the render loop (topo-il's audit measured 21%
 * of main-thread time in 3D). This one only reads the camera's zoom and centre.
 */
export class LightScaleControl implements IControl {
  private map?: MlMap;
  private readonly container = document.createElement('div');
  private frame = 0;
  private readonly maxWidthPx: number;

  private readonly units?: [string, string];

  /** @param units  the words for metres and kilometres */
  constructor(maxWidthPx = 100, units?: [string, string]) {
    this.units = units;
    this.maxWidthPx = maxWidthPx;
    // Reuse MapLibre's own classes so the bar looks like the control it replaces.
    this.container.className = 'maplibregl-ctrl maplibregl-ctrl-scale';
    // The number comes first, on the side its language starts from.
    this.container.dir = 'auto';
  }

  onAdd(map: MlMap): HTMLElement {
    this.map = map;
    map.on('move', this.schedule);
    this.update();
    return this.container;
  }

  onRemove(): void {
    this.map?.off('move', this.schedule);
    cancelAnimationFrame(this.frame);
    this.container.remove();
    this.map = undefined;
  }

  getDefaultPosition(): ControlPosition {
    return 'bottom-left';
  }

  private readonly schedule = (): void => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.update();
    });
  };

  private update(): void {
    if (!this.map) return;
    const bar = scaleBar(metresPerPixel(this.map.getZoom(), this.map.getCenter().lat), this.maxWidthPx, this.units);
    this.container.style.width = `${bar.width}px`;
    this.container.textContent = bar.label;
  }
}
