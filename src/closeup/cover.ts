/**
 * Which tiles the close-up tier wants for a camera. Pure arithmetic, so Node can test it.
 *
 * The archive holds buildings at z13 and z14. Near the camera a z13 square is replaced by its four z14 children,
 * further out it stays whole. A square is therefore covered exactly once, by one level or the other.
 */
export interface TileId { z: number; x: number; y: number }
export const tileKey = (t: TileId): string => `${t.z}/${t.x}/${t.y}`;

export const BACKDROP_ZOOM = 13;
export const DETAIL_ZOOM = 14;

/** A camera in metres around an origin given in Mercator units (0 to 1, y down). East, north, up. */
export interface View {
  origin: { x: number; y: number };
  /** Ground metres in one Mercator unit at the origin's latitude. */
  metres: number;
  eye: [east: number, north: number, up: number];
  /** Whether a box on the ground (metres around the origin) can be on screen. */
  sees(west: number, south: number, east: number, north: number): boolean;
}

export interface Reach {
  /** Squares closer than this to the camera are drawn in detail, metres. */
  detail: number;
  /** Nothing is drawn further than this. */
  backdrop: number;
}

export function tileBox(t: TileId, view: Pick<View, 'origin' | 'metres'>): [west: number, south: number, east: number, north: number] {
  const n = 2 ** t.z;
  return [
    (t.x / n - view.origin.x) * view.metres, (view.origin.y - (t.y + 1) / n) * view.metres,
    ((t.x + 1) / n - view.origin.x) * view.metres, (view.origin.y - t.y / n) * view.metres,
  ];
}

function distance([west, south, east, north]: readonly number[], eye: View['eye']): number {
  const dx = Math.max(west - eye[0], 0, eye[0] - east);
  const dy = Math.max(south - eye[1], 0, eye[1] - north);
  return Math.hypot(dx, dy, eye[2]);
}

/** Wanted tiles, nearest first: that is the order to load them in. */
export function coverTiles(view: View, reach: Reach, isDetailed: (t: TileId) => boolean = () => false): TileId[] {
  const n = 2 ** BACKDROP_ZOOM;
  const r = reach.backdrop / view.metres;
  const ex = view.origin.x + view.eye[0] / view.metres;
  const ey = view.origin.y - view.eye[1] / view.metres;
  const wanted: { tile: TileId; d: number }[] = [];
  const add = (tile: TileId): void => {
    const box = tileBox(tile, view);
    const d = distance(box, view.eye);
    if (d <= reach.backdrop && view.sees(...box)) wanted.push({ tile, d });
  };
  for (let y = Math.max(0, Math.floor((ey - r) * n)); y <= Math.min(n - 1, Math.floor((ey + r) * n)); y++) {
    for (let x = Math.floor((ex - r) * n); x <= Math.floor((ex + r) * n); x++) {
      const tile = { z: BACKDROP_ZOOM, x, y };
      const box = tileBox(tile, view);
      if (!view.sees(...box)) continue;
      // A square already in detail keeps it a little longer, so a camera resting on the limit does not flip it.
      const limit = reach.detail * (isDetailed(tile) ? 1.2 : 1);
      if (distance(box, view.eye) > limit) add(tile);
      else for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) add({ z: DETAIL_ZOOM, x: x * 2 + dx, y: y * 2 + dy });
    }
  }
  return wanted.sort((a, b) => a.d - b.d).map((w) => w.tile);
}

/** Ground area of a tile, square metres, at its middle latitude. */
export function tileArea(t: TileId): number {
  const n = 2 ** t.z;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (t.y + 0.5)) / n)));
  return ((40075016.686 / n) * Math.cos(lat)) ** 2;
}
