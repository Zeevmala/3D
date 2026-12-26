/** Loads, builds, keeps and drops the tiles the camera wants. Knows nothing of drawing beyond "make" and "drop". */
import type { CellMesh, MeshOptions } from './mesh';
import { DETAIL_ZOOM, tileArea, type TileId, tileKey } from './cover';
import type { BuildAnswer, BuildRequest } from './worker';

export type LoadTile = (tile: TileId, abort: AbortController) => Promise<Uint8Array | null>;

interface Held<T> {
  tile: TileId;
  drawn: T[] | null;
  abort: AbortController;
  failed: boolean;
  /** Last pass that wanted or showed it. */
  used: number;
}

/** Tiles kept after they leave the view, so turning back is instant. Beyond this the oldest goes first. */
const SPARE_TILES = 6;
const PARALLEL_LOADS = 6;

export class TileStore<T> {
  private readonly held = new Map<string, Held<T>>();
  private readonly worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private readonly waiting = new Map<number, (answer: BuildAnswer) => void>();
  private nextId = 1;
  private pass = 0;
  private loading = 0;

  constructor(
    private readonly load: LoadTile,
    private readonly options: Omit<MeshOptions, 'tile' | 'cells' | 'unitMetres'>,
    private readonly make: (mesh: CellMesh, tile: TileId) => T,
    private readonly drop: (drawn: T) => void,
    private readonly changed: () => void,
  ) {
    this.worker.onmessage = ({ data }: MessageEvent<BuildAnswer>) => {
      this.waiting.get(data.id)?.(data);
      this.waiting.delete(data.id);
    };
  }

  /**
   * Say what the camera wants now, nearest first. Returns what to draw: each wanted tile that is ready, or what is
   * held for the same ground at the other level until it is.
   */
  want(tiles: TileId[]): { show: Held<T>[]; complete: boolean } {
    this.pass++;
    const show = new Map<string, Held<T>>();
    let complete = true;
    for (const tile of tiles) {
      const key = tileKey(tile);
      let entry = this.held.get(key);
      if (!entry && this.loading < PARALLEL_LOADS) entry = this.start(tile);
      if (entry) entry.used = this.pass;
      if (entry?.drawn) show.set(key, entry);
      else if (!entry?.failed) {
        complete = false;
        for (const other of this.standIns(tile)) {
          other.used = this.pass;
          show.set(tileKey(other.tile), other);
        }
      }
    }
    // A coarse stand-in covers all four children, so the ones that are ready must wait or both would be drawn.
    for (const { tile } of [...show.values()]) {
      if (tile.z === DETAIL_ZOOM && show.has(tileKey({ z: tile.z - 1, x: tile.x >> 1, y: tile.y >> 1 }))) show.delete(tileKey(tile));
    }
    this.prune();
    return { show: [...show.values()], complete };
  }

  /** Whether any of a coarse square's four fine tiles is held. */
  isDetailed = (parent: TileId): boolean =>
    [[0, 0], [1, 0], [0, 1], [1, 1]].some(([dx, dy]) => this.held.has(tileKey({ z: parent.z + 1, x: parent.x * 2 + dx, y: parent.y * 2 + dy })));

  get counts(): { held: number; loading: number } {
    return { held: this.held.size, loading: this.loading };
  }

  clear(): void {
    for (const key of [...this.held.keys()]) this.release(key);
  }
  destroy(): void {
    this.clear();
    this.worker.terminate();
  }

  private standIns(tile: TileId): Held<T>[] {
    const parent = this.held.get(tileKey({ z: tile.z - 1, x: tile.x >> 1, y: tile.y >> 1 }));
    if (parent?.drawn) return [parent];
    const children = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]) => this.held.get(tileKey({ z: tile.z + 1, x: tile.x * 2 + dx, y: tile.y * 2 + dy })));
    return children.filter((c): c is Held<T> => !!c?.drawn);
  }

  private start(tile: TileId): Held<T> {
    const key = tileKey(tile);
    const entry: Held<T> = { tile, drawn: null, abort: new AbortController(), failed: false, used: this.pass };
    this.held.set(key, entry);
    this.loading++;
    this.build(tile, entry.abort)
      .then((cells) => {
        // It may have been dropped while it loaded.
        if (this.held.get(key) === entry) entry.drawn = cells.map((cell) => this.make(cell, tile));
      })
      .catch((error) => {
        if (entry.abort.signal.aborted) return;
        entry.failed = true;
        console.error(`close-up tile ${key}:`, error);
      })
      .finally(() => {
        this.loading--;
        this.changed();
      });
    return entry;
  }

  private async build(tile: TileId, abort: AbortController): Promise<CellMesh[]> {
    const bytes = await this.load(tile, abort);
    if (!bytes?.byteLength) return [];
    const id = this.nextId++;
    const answer = await new Promise<BuildAnswer>((done) => {
      this.waiting.set(id, done);
      const request: BuildRequest = { id, bytes, options: { ...this.options, tile, unitMetres: Math.sqrt(tileArea(tile)) / 4096, cells: tile.z === DETAIL_ZOOM ? 3 : 2 } };
      this.worker.postMessage(request, [bytes.buffer]);
    });
    if ('error' in answer) throw new Error(answer.error);
    return answer.cells;
  }

  private prune(): void {
    const idle = [...this.held].filter(([, e]) => e.used !== this.pass).sort((a, b) => a[1].used - b[1].used);
    for (const [key, entry] of idle) if (!entry.drawn) this.release(key);
    const spare = idle.filter(([, e]) => e.drawn);
    for (const [key] of spare.slice(0, Math.max(0, spare.length - SPARE_TILES))) this.release(key);
  }

  private release(key: string): void {
    const entry = this.held.get(key);
    if (!entry) return;
    this.held.delete(key);
    if (!entry.drawn) entry.abort.abort();
    entry.drawn?.forEach(this.drop);
  }
}
