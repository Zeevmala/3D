/**
 * Footprints in, numbers for the graphics card out. No three.js and no browser here, so Node can test it.
 *
 * Walls are not stored as triangles. Every wall is the same rectangle, placed differently, so what is stored is one
 * short record a wall (two ends, bottom, top, style), and the card stretches one shared rectangle to each record.
 * That is instancing: 24 bytes a wall against about 100 for its own corners and indices.
 * Roofs have no common shape, so they are real triangles.
 */
import earcut from 'earcut';
import { type HeightRules, type Properties, readBuilding } from './attributes';
import { facadeOf } from './facades';

export interface Point2 { x: number; y: number }
/** A tile feature: its polygons, each an outer ring and holes, closed (first point repeated), in tile units, y down. */
export interface Footprint {
  properties: Properties;
  polygons: Point2[][][];
}

/** Everything the card needs for one cell of a tile. Tile units for x and y, decimetres for heights. */
export interface CellMesh {
  /** x0, y0, x1, y1 per wall. Walking from the first end to the second, the outside is on the left as seen on a north-up map. */
  wallEnds: Int16Array;
  /** Bottom and top, decimetres above the ground at the building's centre. */
  wallSpan: Uint16Array;
  /** The building's centre: all of a building stands on the ground height found there, so it stays level. */
  wallCentre: Int16Array;
  /** See STYLE_BYTES. */
  wallStyle: Uint8Array;
  /**
   * Where the wall lies on its face, and how long the face is, decimetres. A face is a run of walls that turn only
   * a little from one to the next, so windows are spaced along a curved front as a whole and not on each short piece.
   */
  wallFace: Uint16Array;
  roofPos: Int16Array;
  roofSpan: Uint16Array;
  roofCentre: Int16Array;
  roofStyle: Uint8Array;
  roofIndex: Uint32Array;
  /** Bounds in tile units and decimetres, to skip the cell when it is out of view. */
  bounds: [minX: number, minY: number, maxX: number, maxY: number];
  maxTop: number;
  buildings: number;
}

/**
 * The four style bytes of a building:
 *   0  plaster colour (facades.ts), plus 128 when the height is known
 *   1  facade layer (facades.ts)
 *   2  a number drawn from the building's position: the same building looks the same in every tile and session
 *   3  floors, at most 255
 */
export const STYLE_BYTES = 4;

const EXTENT = 4096;

/** Cut a ring to the tile's square (Sutherland-Hodgman). Takes and returns an open ring. */
export function clipRing(ring: Point2[], size = EXTENT): Point2[] {
  let out = ring;
  const edges: [axis: 'x' | 'y', limit: number, keepBelow: boolean][] = [['x', 0, false], ['x', size, true], ['y', 0, false], ['y', size, true]];
  for (const [axis, limit, keepBelow] of edges) {
    const inside = (p: Point2): boolean => (keepBelow ? p[axis] <= limit : p[axis] >= limit);
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const a = input[(i + input.length - 1) % input.length];
      const b = input[i];
      if (inside(a) !== inside(b)) {
        const u = (limit - a[axis]) / (b[axis] - a[axis]);
        out.push({ x: Math.round(a.x + (b.x - a.x) * u), y: Math.round(a.y + (b.y - a.y) * u), [axis]: limit } as unknown as Point2);
      }
      if (inside(b)) out.push(b);
    }
  }
  return out;
}

const open = (ring: Point2[]): Point2[] => {
  const last = ring[ring.length - 1];
  return ring.length > 1 && ring[0].x === last.x && ring[0].y === last.y ? ring.slice(0, -1) : ring;
};
/** Both ends on the same side of the tile's square: a cut, not a wall. The other half is drawn by the next tile. */
const isCut = (a: Point2, b: Point2, size: number): boolean =>
  (a.x === b.x && (a.x === 0 || a.x === size)) || (a.y === b.y && (a.y === 0 || a.y === size));

function hash(x: number, y: number): number {
  let h = Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
  return (h ^ (h >>> 13)) >>> 0;
}

/** Two walls belong to one face when they turn less than this. */
const FACE_TURN = Math.cos((30 * Math.PI) / 180);

/** For each side of a closed ring, in the order it is walked: how far along its face it starts, and the face's length. */
export function facesOf(ring: Point2[]): [start: number, length: number][] {
  const n = ring.length;
  const side = ring.map((p, i) => {
    const q = ring[(i + 1) % n];
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    return { length, x: length ? (q.x - p.x) / length : 0, y: length ? (q.y - p.y) / length : 0 };
  });
  const turnsAt = (i: number): boolean => {
    const [a, b] = [side[(i + n - 1) % n], side[i]];
    return a.length > 0 && b.length > 0 && a.x * b.x + a.y * b.y < FACE_TURN;
  };
  // Start at a corner. A ring without one (a round tower) is a single face all the way round.
  let first = 0;
  while (first < n && !turnsAt(first)) first++;
  first %= n;
  const out: [number, number][] = new Array(n);
  for (let k = 0; k < n;) {
    let end = k + 1;
    while (end < n && !turnsAt((first + end) % n)) end++;
    let total = 0;
    const starts: number[] = [];
    for (let m = k; m < end; m++) {
      starts.push(total);
      total += side[(first + m) % n].length;
    }
    for (let m = k; m < end; m++) out[(first + m) % n] = [starts[m - k], total];
    k = end;
  }
  return out;
}

class CellBuilder {
  ends: number[] = [];
  wSpan: number[] = [];
  wCentre: number[] = [];
  wStyle: number[] = [];
  wFace: number[] = [];
  pos: number[] = [];
  rSpan: number[] = [];
  rCentre: number[] = [];
  rStyle: number[] = [];
  index: number[] = [];
  bounds: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  maxTop = 0;
  buildings = 0;

  finish(): CellMesh {
    return {
      wallEnds: Int16Array.from(this.ends), wallSpan: Uint16Array.from(this.wSpan), wallCentre: Int16Array.from(this.wCentre), wallStyle: Uint8Array.from(this.wStyle), wallFace: Uint16Array.from(this.wFace),
      roofPos: Int16Array.from(this.pos), roofSpan: Uint16Array.from(this.rSpan), roofCentre: Int16Array.from(this.rCentre), roofStyle: Uint8Array.from(this.rStyle), roofIndex: Uint32Array.from(this.index),
      bounds: this.bounds, maxTop: this.maxTop, buildings: this.buildings,
    };
  }
}

export interface MeshOptions extends HeightRules {
  /** The tile's address: positions in the world decide the per-building number, positions in the tile would not repeat. */
  tile: { z: number; x: number; y: number };
  /** Ground metres in one tile unit. */
  unitMetres: number;
  /** Cells along one side of the tile. A cell is what is drawn or skipped as a whole. */
  cells: number;
}

/** Build the cells of one tile. Cells with nothing in them are left out. */
export function buildTile(footprints: Footprint[], options: MeshOptions): CellMesh[] {
  const { cells, tile } = options;
  const builders = new Map<number, CellBuilder>();
  // The per-building number is taken on a 2 m grid at z14 (4 units), so rounding differences between tiles rarely show.
  const toZ14 = 2 ** (14 - tile.z);

  for (const { properties, polygons } of footprints) {
    const b = readBuilding(properties, options);
    for (const rings of polygons) {
      const outer = open(rings[0] ?? []);
      if (outer.length < 3) continue;
      let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const p of outer) {
        minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
      }
      if (maxX <= 0 || maxY <= 0 || minX >= EXTENT || minY >= EXTENT) continue; // drawn by a neighbour
      // From the footprint before it is cut, so both tiles that hold half of a building agree on where it stands.
      const cx = Math.round((minX + maxX) / 2);
      const cy = Math.round((minY + maxY) / 2);
      const crosses = minX < 0 || minY < 0 || maxX > EXTENT || maxY > EXTENT;
      const kept = rings.map((r) => (crosses ? clipRing(open(r)) : open(r))).filter((r) => r.length >= 3);
      if (!kept.length || (crosses && clipRing(outer).length < 3)) continue;

      const cell = (v: number): number => Math.min(cells - 1, Math.max(0, Math.floor((v / EXTENT) * cells)));
      const key = cell(cy) * cells + cell(cx);
      let out = builders.get(key);
      if (!out) builders.set(key, (out = new CellBuilder()));

      const span = [Math.min(65535, Math.round(b.base * 10)), Math.min(65535, Math.round(b.top * 10))];
      const seed = hash(Math.round(((tile.x * EXTENT + cx) * toZ14) / 4), Math.round(((tile.y * EXTENT + cy) * toZ14) / 4)) & 255;
      const facade = facadeOf(b, seed);
      const style = [facade.plaster | (b.heightKnown ? 128 : 0), facade.layer, seed, Math.min(255, b.floors)];
      out.buildings++;
      out.maxTop = Math.max(out.maxTop, span[1]);

      const flat: number[] = [];
      const holes: number[] = [];
      const first = out.pos.length / 2;
      kept.forEach((ring, r) => {
        if (r > 0) holes.push(flat.length / 2);
        // Positive with y down means clockwise on a north-up map. Outer rings are walked clockwise and holes the other
        // way, so the outside is always on the left hand.
        let area = 0;
        for (let i = 0; i < ring.length; i++) {
          const q = ring[(i + 1) % ring.length];
          area += ring[i].x * q.y - q.x * ring[i].y;
        }
        const forward = area > 0 === (r === 0);
        const faces = facesOf(ring);
        for (let i = 0; i < ring.length; i++) {
          const p = ring[i];
          const q = ring[(i + 1) % ring.length];
          flat.push(p.x, p.y);
          out.pos.push(p.x, p.y);
          out.rSpan.push(span[0], span[1]);
          out.rCentre.push(cx, cy);
          out.rStyle.push(...style);
          out.bounds[0] = Math.min(out.bounds[0], p.x); out.bounds[1] = Math.min(out.bounds[1], p.y);
          out.bounds[2] = Math.max(out.bounds[2], p.x); out.bounds[3] = Math.max(out.bounds[3], p.y);
          if ((p.x === q.x && p.y === q.y) || (crosses && isCut(p, q, EXTENT))) continue;
          const [a, z] = forward ? [p, q] : [q, p];
          out.ends.push(a.x, a.y, z.x, z.y);
          out.wSpan.push(span[0], span[1]);
          out.wCentre.push(cx, cy);
          out.wStyle.push(...style);
          const [start, length] = faces[i];
          // Along the direction the wall is walked, which for a turned ring is against the ring's own.
          const from = forward ? start : length - start - Math.hypot(q.x - p.x, q.y - p.y);
          out.wFace.push(...[from, length].map((v) => Math.min(65535, Math.round(v * options.unitMetres * 10))));
        }
      });
      for (const i of earcut(flat, holes)) out.index.push(first + i);
    }
  }
  return [...builders.values()].map((b) => b.finish());
}

/** The arrays' memory, to hand over between threads instead of copying. */
export const buffersOf = (mesh: CellMesh): ArrayBuffer[] =>
  Object.values(mesh).filter((v): v is Int16Array<ArrayBuffer> => ArrayBuffer.isView(v)).map((v) => v.buffer);
