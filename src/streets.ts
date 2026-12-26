/** Which street a point is on: reads public/streets-tlv.json (scripts/build-streets.py). Plain arithmetic, so Node can test it. */
export interface StreetFile {
  bounds: [west: number, south: number, east: number, north: number];
  scale: number;
  streets: [hebrew: string, english: string, ...lines: number[][]][];
}
export interface Street { hebrew: string; english: string }

/** Side of a square of the lookup grid, metres. */
const SQUARE = 100;
const M_PER_DEGREE = 111_320;
/** Another street must be this much nearer before the sign changes, so it stays calm at a junction. */
const KEEP_M = 6;

export class Streets {
  private readonly names: Street[] = [];
  /** Four numbers a piece of street: its two ends in metres from the south-west corner. */
  private readonly pieces: number[] = [];
  private readonly owner: number[] = [];
  private readonly grid = new Map<number, number[]>();
  private readonly perX: number;
  private readonly file: StreetFile;

  constructor(file: StreetFile) {
    this.file = file;
    const [, south, , north] = file.bounds;
    this.perX = M_PER_DEGREE * Math.cos((((south + north) / 2) * Math.PI) / 180);
    for (const [hebrew, english, ...lines] of file.streets) {
      this.names.push({ hebrew, english });
      for (const line of lines) this.addLine(line, this.names.length - 1);
    }
  }

  private addLine(line: number[], street: number): void {
    const [kx, ky] = [this.perX / this.file.scale, M_PER_DEGREE / this.file.scale];
    let [x, y] = line;
    for (let i = 2; i < line.length; i += 2) {
      const [nx, ny] = [x + line[i], y + line[i + 1]];
      const piece = [x * kx, y * ky, nx * kx, ny * ky];
      const index = this.owner.push(street) - 1;
      this.pieces.push(...piece);
      const at = (v: number): number => Math.floor(v / SQUARE);
      for (let gx = at(Math.min(piece[0], piece[2])); gx <= at(Math.max(piece[0], piece[2])); gx++) {
        for (let gy = at(Math.min(piece[1], piece[3])); gy <= at(Math.max(piece[1], piece[3])); gy++) {
          const key = gx * 65536 + gy;
          const list = this.grid.get(key);
          if (list) list.push(index);
          else this.grid.set(key, [index]);
        }
      }
      [x, y] = [nx, ny];
    }
  }

  /** The nearest street within `reach` metres (at most 100), or `current` while it is about as near. */
  nearest(lng: number, lat: number, reach = 60, current: Street | null = null): Street | null {
    const [west, south] = this.file.bounds;
    const [x, y] = [(lng - west) * this.perX, (lat - south) * M_PER_DEGREE];
    const [gx, gy] = [Math.floor(x / SQUARE), Math.floor(y / SQUARE)];
    let best = Infinity;
    let found: Street | null = null;
    let kept = Infinity;
    for (let i = gx - 1; i <= gx + 1; i++) {
      for (let j = gy - 1; j <= gy + 1; j++) {
        for (const index of this.grid.get(i * 65536 + j) ?? []) {
          const [ax, ay, bx, by] = this.pieces.slice(index * 4, index * 4 + 4);
          const [dx, dy] = [bx - ax, by - ay];
          const along = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
          const d = Math.hypot(x - ax - along * dx, y - ay - along * dy);
          const street = this.names[this.owner[index]];
          if (street === current) kept = Math.min(kept, d);
          if (d < best) [best, found] = [d, street];
        }
      }
    }
    if (current && kept <= reach && kept - best < KEEP_M) return current;
    return best <= reach ? found : null;
  }
}
