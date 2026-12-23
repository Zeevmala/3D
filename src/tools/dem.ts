/**
 * Elevations read straight from the map's terrain tiles, for the elevation profile and the click readout.
 *
 * Why not `map.queryTerrainElevation`: it answers from whatever tiles the current view has loaded, at the
 * current zoom, and only for places on screen. A profile along a 40 km track would mix resolutions and miss
 * its far end. Here the tiles are fetched by address; the ones the map already showed come from the browser's
 * HTTP cache, so along a line that is on screen this downloads nothing new.
 *
 * CRS note: tiles are Web Mercator (EPSG:3857) XYZ, 512 px, Terrarium-encoded. Elevations are whatever the
 * tiles hold: the Survey of Israel's heights inside the survey area and EGM96 SRTM outside it, rounded to 1 m
 * (see the README on vertical references).
 */
import type { LngLat } from './geodesy';

export interface DemTile {
  width: number;
  height: number;
  /** RGBA bytes, row by row. */
  data: Uint8ClampedArray | Uint8Array;
}
/** Fetch and decode one tile; null when the tile does not exist (outside the coverage of that zoom). */
export type DemTileLoader = (z: number, x: number, y: number) => Promise<DemTile | null>;

/** Terrarium encoding: elevation = R * 256 + G + B / 256 - 32768, metres. */
export const terrariumMetres = (r: number, g: number, b: number): number => r * 256 + g + b / 256 - 32768;

const MAX_MERCATOR_LAT = 85.0511287798066;

/** Tile column and row holding a point, and the point's fractional position inside the tile (0 to 1). */
export function tileAt(lng: number, lat: number, z: number): { x: number; y: number; u: number; v: number } {
  const n = 2 ** z;
  const clamped = Math.min(MAX_MERCATOR_LAT, Math.max(-MAX_MERCATOR_LAT, lat));
  const fx = ((lng + 180) / 360) * n;
  const sin = Math.sin((clamped * Math.PI) / 180);
  const fy = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * n;
  const x = Math.min(n - 1, Math.max(0, Math.floor(fx)));
  const y = Math.min(n - 1, Math.max(0, Math.floor(fy)));
  return { x, y, u: fx - x, v: fy - y };
}

/** Ground size of one pixel of a tile, metres, at a latitude. */
export function pixelSizeMetres(lat: number, z: number, tileSize: number): number {
  return (2 * Math.PI * 6378137 * Math.cos((lat * Math.PI) / 180)) / (tileSize * 2 ** z);
}

/**
 * Elevation at a fractional position inside a tile, bilinear between the four nearest pixel centres.
 * At the tile's edge the outermost pixel is repeated instead of reading the neighbour tile: half a pixel
 * (8 m on the ground at zoom 12) of nearest-neighbour there, which is below the terrain's own resolution.
 */
export function sampleTile(tile: DemTile, u: number, v: number): number {
  const px = Math.min(tile.width - 1, Math.max(0, u * tile.width - 0.5));
  const py = Math.min(tile.height - 1, Math.max(0, v * tile.height - 0.5));
  const x0 = Math.floor(px), y0 = Math.floor(py);
  const x1 = Math.min(tile.width - 1, x0 + 1), y1 = Math.min(tile.height - 1, y0 + 1);
  const fx = px - x0, fy = py - y0;
  const at = (x: number, y: number): number => {
    const i = (y * tile.width + x) * 4;
    return terrariumMetres(tile.data[i], tile.data[i + 1], tile.data[i + 2]);
  };
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
}

/**
 * The deepest zoom at which the points fall in at most `maxTiles` tiles, so a long line reads coarser tiles
 * instead of downloading hundreds of fine ones.
 */
export function pickZoom(points: LngLat[], minZoom: number, maxZoom: number, maxTiles: number): number {
  for (let z = maxZoom; z > minZoom; z--) {
    const tiles = new Set<number>();
    for (const [lng, lat] of points) {
      const t = tileAt(lng, lat, z);
      tiles.add(t.x * 2 ** z + t.y);
      if (tiles.size > maxTiles) break;
    }
    if (tiles.size <= maxTiles) return z;
  }
  return minZoom;
}

export class DemSampler {
  private readonly load: DemTileLoader;
  private readonly minZoom: number;
  private readonly capacity: number;
  /** Decoded tiles by "z/x/y"; a missing tile is remembered as null so it is asked for once. */
  private readonly tiles = new Map<string, Promise<DemTile | null>>();

  /**
   * @param load      fetches and decodes one tile
   * @param minZoom   the shallowest zoom the terrain has; the search for a parent tile stops there
   * @param capacity  how many decoded tiles to keep (a 512 px tile is 1 MB of pixels)
   */
  constructor(load: DemTileLoader, minZoom: number, capacity = 24) {
    this.load = load;
    this.minZoom = minZoom;
    this.capacity = capacity;
  }

  private tile(z: number, x: number, y: number): Promise<DemTile | null> {
    const key = `${z}/${x}/${y}`;
    let tile = this.tiles.get(key);
    if (tile) {
      this.tiles.delete(key);
    } else {
      // A failed download is not remembered: the next profile tries again.
      tile = this.load(z, x, y).catch((error) => {
        this.tiles.delete(key);
        throw error;
      });
    }
    this.tiles.set(key, tile);
    for (const oldest of this.tiles.keys()) {
      if (this.tiles.size <= this.capacity) break;
      this.tiles.delete(oldest);
    }
    return tile;
  }

  /** Elevation at one point, from the tile at `z` or, where that zoom has no tile, from the nearest parent that exists. */
  async elevation(lng: number, lat: number, z: number): Promise<number | null> {
    for (let zoom = z; zoom >= this.minZoom; zoom--) {
      const t = tileAt(lng, lat, zoom);
      const tile = await this.tile(zoom, t.x, t.y);
      if (tile) return sampleTile(tile, t.u, t.v);
    }
    return null;
  }

  /** Elevations for many points at one zoom. Each tile is fetched once, however many points fall in it. */
  elevations(points: LngLat[], z: number): Promise<(number | null)[]> {
    return Promise.all(points.map(([lng, lat]) => this.elevation(lng, lat, z)));
  }
}
