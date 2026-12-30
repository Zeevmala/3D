/** The two small pictures the labels stand on, drawn here so that no image file is fetched. */
import type { Map as MlMap } from 'maplibre-gl';
import { LEADER_ICON, LEADER_PX, PLATE_ICON } from './style';

const SCALE = 2;
type Picture = { width: number; height: number; data: Uint8ClampedArray };

/** Pixels from a rule: [red, green, blue, opacity 0 to 1] for each one. */
function draw(width: number, height: number, at: (x: number, y: number) => [number, number, number, number]): Picture {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const [r, g, b, a] = at(i % width, Math.floor(i / width));
    data.set([r, g, b, a * 255], i * 4);
  }
  return { width, height, data };
}

/** A dark line with a light edge, so it shows on snow and on rock alike. */
export const leader = (): Picture => draw(3 * SCALE, LEADER_PX * SCALE, (x) => (x === 2 || x === 3 ? [38, 45, 51, 0.9] : x === 1 || x === 4 ? [242, 240, 234, 0.8] : [0, 0, 0, 0]));

const PLATE = 10 * SCALE;
const CORNER = 3 * SCALE;
/** A white plate with round corners and a thin edge. Its middle stretches to the number. */
export const plate = (): Picture => draw(PLATE, PLATE, (x, y) => {
  const out = (v: number): number => Math.max(CORNER - v - 0.5, v + 0.5 - (PLATE - CORNER), 0);
  const depth = CORNER - Math.hypot(out(x), out(y));
  const edge = depth < 1.6 && (out(x) > 0 || out(y) > 0);
  return edge ? [122, 118, 108, Math.min(Math.max(depth, 0), 1)] : [255, 255, 255, 1];
});

/**
 * The style asks for a picture by name the first time a label needs it. A resolver and not the `styleimagemissing`
 * event: that one comes after the tile that asked has been laid out without its picture.
 */
export function provideIcons(map: MlMap): void {
  map.setMissingStyleImageResolver((id) => {
    if (map.hasImage(id)) return;
    if (id === LEADER_ICON) map.addImage(id, leader(), { pixelRatio: SCALE });
    if (id === PLATE_ICON) {
      const middle: [number, number][] = [[CORNER, PLATE - CORNER]];
      map.addImage(id, plate(), { pixelRatio: SCALE, stretchX: middle, stretchY: middle, content: [2, 2, PLATE - 2, PLATE - 2] });
    }
  });
}
