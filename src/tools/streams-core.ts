/**
 * Where rain goes: the stream network, the lookup grid that joins any point to it, and the walk from one to the sea.
 * Brought over from Zeevmala/3D-hydrology (web/src/data), whose design document describes the two files. No map here.
 */
export interface StreamName { he: string | null; en: string | null }

export interface Network {
  /** Segment `i` owns vertices `start[i]` to `start[i + 1] - 1`, upstream to downstream. */
  start: Uint32Array;
  /** The segment downstream, -1 at an outlet. */
  next: Int32Array;
  /** Index into `names`, -1 for none. */
  name: Int32Array;
  lengthKm: Float32Array;
  /** From a segment's lower end to the outlet. */
  outletKm: Float32Array;
  /** 1 Mediterranean, 2 Dead Sea, 3 Red Sea, 4 Mediterranean through Sinai, 5 beyond the data. */
  dest: Uint8Array;
  /** WGS84, longitude and latitude in turn, times 100,000. */
  vertices: Int32Array;
  names: StreamName[];
}

export interface Lookup {
  width: number;
  height: number;
  west: number;
  north: number;
  cell: number;
  /** The segment a cell's rain joins; -1 no data, -2 reaches the sea without joining one. */
  seg: Int32Array;
  /** The vertex of that segment where it joins. */
  join: Uint16Array;
  /** Flow distance to the outlet, tenths of a kilometre. */
  dist: Uint16Array;
  dest: Uint8Array;
}

const pad4 = (n: number): number => (n + 3) & ~3;

function header(buffer: ArrayBuffer, magic: string): DataView {
  const found = buffer.byteLength < 40 ? '' : String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  if (found !== magic) throw new Error(`expected a ${magic} file, found "${found}"`);
  return new DataView(buffer);
}

/** Unpack `.gz` bytes. A server may have done it already; no file here starts with gzip's own mark. */
export async function gunzip(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const [a, b] = new Uint8Array(bytes, 0, 2);
  if (a !== 0x1f || b !== 0x8b) return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

export function decodeNetwork(buffer: ArrayBuffer): Network {
  const view = header(buffer, 'HYN1');
  const [segments, vertices, namesBytes] = [4, 8, 12].map((at) => view.getUint32(at, true));
  let at = 16;
  const take = (bytes: number): number => { const here = at; at += pad4(bytes); return here; };
  const end = 16 + 4 * (segments + 1) + 20 * segments + 2 * pad4(segments) + 8 * vertices + namesBytes;
  if (buffer.byteLength !== end && buffer.byteLength !== pad4(end)) throw new Error(`the stream network has ${buffer.byteLength} bytes, not ${end}`);
  const start = new Uint32Array(buffer, take(4 * (segments + 1)), segments + 1);
  const next = new Int32Array(buffer, take(4 * segments), segments);
  const name = new Int32Array(buffer, take(4 * segments), segments);
  take(4 * segments); // upstream area
  const lengthKm = new Float32Array(buffer, take(4 * segments), segments);
  const outletKm = new Float32Array(buffer, take(4 * segments), segments);
  const dest = new Uint8Array(buffer, take(segments), segments);
  take(segments); // Strahler order
  const points = new Int32Array(buffer, take(8 * vertices), 2 * vertices);
  const names = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, at, namesBytes))) as StreamName[];
  return { start, next, name, lengthKm, outletKm, dest, vertices: points, names };
}

export function decodeLookup(buffer: ArrayBuffer): Lookup {
  const view = header(buffer, 'HYL1');
  const width = view.getUint32(4, true), height = view.getUint32(8, true), cells = width * height;
  const joinAt = 40 + 4 * cells, distAt = joinAt + pad4(2 * cells), destAt = distAt + pad4(2 * cells);
  if (pad4(buffer.byteLength) !== pad4(destAt + cells)) throw new Error(`the stream lookup has ${buffer.byteLength} bytes, not ${destAt + cells}`);
  return {
    width, height, west: view.getFloat64(16, true), north: view.getFloat64(24, true), cell: view.getFloat64(32, true),
    seg: new Int32Array(buffer, 40, cells), join: new Uint16Array(buffer, joinAt, cells), dist: new Uint16Array(buffer, distAt, cells), dest: new Uint8Array(buffer, destAt, cells),
  };
}

type Position = [lng: number, lat: number];
export interface Trace {
  dest: number;
  distKm: number;
  /** From the point to the stream it joins, over open ground. Null when it reaches the sea without one. */
  overland: Position[] | null;
  /** The way down the streams, cut where it goes on or off the valley floor of this map's terrain. */
  parts: { fits: boolean; line: Position[] }[];
  /** Streams followed for VIA_MIN_KM or more, in flow order. */
  via: StreamName[];
}

/** A stream is named when the way follows it for at least this far. */
export const VIA_MIN_KM = 2;

/**
 * Follow the rain from a point to its outlet; null where there is nothing to follow (the sea, or off the grid).
 *
 * @param fit  one byte per vertex: 1 when the line from it to the next vertex lies on the valley floor
 */
export function trace(lookup: Lookup, network: Network, fit: Uint8Array, lng: number, lat: number): Trace | null {
  // The nudge puts a point on a cell's edge into the cell east and south of it, whatever binary fractions make of it.
  const col = Math.floor((lng - lookup.west) / lookup.cell + 1e-9), row = Math.floor((lookup.north - lat) / lookup.cell + 1e-9);
  if (!(col >= 0 && col < lookup.width && row >= 0 && row < lookup.height)) return null;
  const cell = row * lookup.width + col;
  const first = lookup.seg[cell], dest = lookup.dest[cell], distKm = lookup.dist[cell] / 10;
  if (first === -1 || dest === 0) return null;
  if (first < 0) return { dest, distKm, overland: null, parts: [], via: [] };

  const { start, next, name, lengthKm, outletKm } = network;
  const at = (v: number): Position => [network.vertices[2 * v] / 1e5, network.vertices[2 * v + 1] / 1e5];
  const entry = start[first] + lookup.join[cell];
  if (!(first < next.length && entry < start[first + 1])) throw new Error(`the lookup sends cell ${cell} to a stream that is not there`);
  const parts: Trace['parts'] = [];
  const followed = new Map<number, number>();
  let steps = 0;
  for (let s = first; s !== -1; s = next[s]) {
    if (++steps > next.length || network.dest[s] !== dest) throw new Error(`the way down from cell ${cell} breaks at segment ${s}`);
    const from = s === first ? entry : start[s], last = start[s + 1] - 1;
    for (let v = from; v < last; v++) {
      const fits = fit[v] === 1;
      if (parts.at(-1)?.fits !== fits) parts.push({ fits, line: [at(v)] });
      parts.at(-1)!.line.push(at(v + 1));
    }
    // Of the first stream only what lies below the joining point counts. Two estimates, and the smaller is taken: its share
    // by vertices, and the whole distance less what is below the segment (which also holds the way over land).
    const km = s === first
      ? Math.min((lengthKm[s] * (last - from)) / (last - start[s]), Math.max(0, distKm - outletKm[s]))
      : lengthKm[s];
    if (name[s] >= 0 && followed.has(name[s])) {
      // Back on a stream it was on before: water does not leave a stream and return, so the names between are a slip of the
      // name matching (Nahal Gamliel, on 3 km in the middle of Nahal Sorek).
      for (const other of [...followed.keys()].reverse()) { if (other === name[s]) break; followed.delete(other); }
    }
    if (name[s] >= 0) followed.set(name[s], (followed.get(name[s]) ?? 0) + km);
  }
  const via = [...followed].filter(([, km]) => km >= VIA_MIN_KM).map(([i]) => network.names[i]);
  return { dest, distKm, overland: [[lng, lat], at(entry)], parts, via };
}

/** Names to show, each once: in the reader's language, or in the other where that is all there is. */
export function viaNames(via: StreamName[], lang: 'he' | 'en'): string[] {
  return [...new Set(via.map((n) => (lang === 'he' ? n.he || n.en : n.en || n.he)).filter((n): n is string => !!n))];
}

// --- The moving water (flow-layer.ts draws it) ------------------------------------------------------------------

/** Mercator coordinates, 0 to 1 across the world; `along` in metres from the upstream end. */
export interface FlowPoint { x: number; y: number; lng: number; lat: number; along: number }
const EARTH_M = 40_075_016.686;

/** A line, upstream to downstream, as points at least `gap` metres apart and no more than about twice that. */
export function flowPoints(line: Position[], gap: number, from = 0): FlowPoint[] {
  const out: FlowPoint[] = [];
  let along = from, since = Infinity, px = 0, py = 0;
  line.forEach(([lng, lat], i) => {
    const x = (lng + 180) / 360, y = 0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI);
    if (!i) { [px, py] = [x, y]; }
    const metres = Math.hypot(x - px, y - py) * EARTH_M * Math.cos((lat * Math.PI) / 180);
    const [lng0, lat0] = line[Math.max(0, i - 1)];
    const cuts = Math.max(1, Math.floor(metres / (2 * gap)));
    for (let c = 1; c <= cuts; c++) {
      const u = c / cuts;
      since += metres / cuts;
      if (since < gap && !(i === line.length - 1 && c === cuts)) continue;
      since = 0;
      out.push({ x: px + (x - px) * u, y: py + (y - py) * u, lng: lng0 + (lng - lng0) * u, lat: lat0 + (lat - lat0) * u, along: along + metres * u });
    }
    along += metres;
    [px, py] = [x, y];
  });
  return out;
}

/** The stretches of a line that come within a box, each with a point to spare at its ends. */
export function clipTo(points: FlowPoint[], [w, s, e, n]: [number, number, number, number]): FlowPoint[][] {
  const out: FlowPoint[][] = [];
  let open: FlowPoint[] | null = null;
  points.forEach((p, i) => {
    if (p.lng >= w && p.lng <= e && p.lat >= s && p.lat <= n) {
      if (!open) out.push((open = i ? [points[i - 1]] : []));
      open.push(p);
    } else if (open) {
      open.push(p);
      open = null;
    }
  });
  return out.filter((part) => part.length > 1);
}
