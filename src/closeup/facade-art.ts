/**
 * The facades themselves, drawn here with rectangles. No photograph and no downloaded texture is used; the drawings
 * are original and, like the textures this map allows itself, free of any claim: CC0 1.0.
 *
 * Every layer is a square of 4 bays by 4 floors. Two things are painted at once: a colour, and how much of the
 * place is glass. Where there is no glass the colour is a shade that multiplies the building's plaster, so white
 * means "plain plaster" and one drawing serves every wall colour. Where there is glass it is the colour itself.
 */
import { FACADE, FACADE_LAYERS, PATTERN } from './facades';

export const ART_SIZE = 512;
const CELL = ART_SIZE / PATTERN;

const GLASS = '#33424e';
const FRAME = '#e9e9e4';

class Painter {
  readonly colour = context();
  readonly glass = context();

  /** A rectangle in shares of a bay (x) and a floor (y, from its floor up), on bay `i` and floor `j`. */
  box(i: number, j: number, x: number, y: number, w: number, h: number, colour: string, glass = 0): void {
    const at = [Math.round((i + x) * CELL), Math.round(ART_SIZE - (j + y + h) * CELL), Math.max(1, Math.round(w * CELL)), Math.max(1, Math.round(h * CELL))] as const;
    this.colour.fillStyle = colour;
    this.colour.fillRect(...at);
    this.glass.fillStyle = `rgb(${glass * 255} 0 0)`;
    this.glass.fillRect(...at);
  }
  each(draw: (i: number, j: number) => void): void {
    for (let j = 0; j < PATTERN; j++) for (let i = 0; i < PATTERN; i++) draw(i, j);
  }
  /** A framed window with a sill and the shade of its recess along the top. */
  window(i: number, j: number, x: number, y: number, w: number, h: number, panes = 2): void {
    this.box(i, j, x - 0.03, y - 0.03, w + 0.06, h + 0.06, FRAME);
    this.box(i, j, x, y, w, h, GLASS, 1);
    for (let k = 1; k < panes; k++) this.box(i, j, x + (w * k) / panes - 0.008, y, 0.016, h, FRAME);
    this.box(i, j, x, y + h - 0.05, w, 0.05, '#1c252c', 0.6);
    this.box(i, j, x - 0.05, y - 0.06, w + 0.1, 0.03, '#ffffff');
    this.box(i, j, x - 0.05, y - 0.09, w + 0.1, 0.03, '#b9b6ae');
  }
  bytes(): Uint8ClampedArray {
    const rgba = this.colour.getImageData(0, 0, ART_SIZE, ART_SIZE).data;
    const mask = this.glass.getImageData(0, 0, ART_SIZE, ART_SIZE).data;
    for (let k = 0; k < rgba.length; k += 4) rgba[k + 3] = mask[k];
    return rgba;
  }
}

function context(): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ART_SIZE;
  return canvas.getContext('2d', { willReadFrequently: true })!;
}

/** Blotches of age, the same ones every time. */
function weather(p: Painter, strength: number): void {
  let state = 7;
  const next = (): number => ((state = (state * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 90; k++) {
    p.colour.fillStyle = `rgb(90 84 74 / ${strength * next()})`;
    const w = 20 + next() * 90;
    p.colour.fillRect(next() * ART_SIZE - 20, next() * ART_SIZE, w, 4 + next() * 40);
  }
}

const DRAW: Record<number, (p: Painter) => void> = {
  [FACADE.plain]: (p) => p.each((i, j) => p.window(i, j, 0.3, 0.32, 0.4, 0.4)),
  [FACADE.international]: (p) => p.each((i, j) => {
    if (i < 3) {
      // A balcony that runs over three bays: shade at the back, a solid white rail, and its slab's shadow below.
      p.box(i, j, 0, 0.34, 1, 0.52, '#8f8b82');
      p.box(i, j, 0.12, 0.34, 0.5, 0.44, GLASS, 1);
      p.box(i, j, 0.36, 0.34, 0.02, 0.44, FRAME);
      p.box(i, j, 0, 0.8, 1, 0.06, '#5f5c56');
      p.box(i, j, 0, 0.04, 1, 0.3, '#ffffff');
      p.box(i, j, 0, 0.33, 1, 0.02, '#cfccc4');
      p.box(i, j, 0, 0, 1, 0.04, '#a19d94');
    } else p.window(i, j, 0.3, 0.36, 0.36, 0.36, 1);
  }),
  [FACADE.slab]: (p) => p.each((i, j) => {
    p.box(i, j, 0, 0, 1, 0.035, '#c4c0b7');
    if (i % 2 === 0) p.window(i, j, 0.18, 0.3, 0.62, 0.44, 3);
    else {
      p.box(i, j, 0.12, 0.12, 0.76, 0.72, '#a9a59b');
      for (let k = 0; k < 11; k++) p.box(i, j, 0.14, 0.15 + k * 0.062, 0.72, 0.034, k % 2 ? '#f2efe8' : '#dedad0');
    }
  }),
  [FACADE.cladding]: (p) => {
    p.each((i, j) => {
      for (let k = 0; k < 3; k++) p.box(i, j, 0, k / 3, 1, 0.012, '#cfcac0');
      for (let k = 0; k < 2; k++) p.box(i, j, k / 2, 0, 0.01, 1, '#cfcac0');
      if (i % 2 === 0) {
        p.box(i, j, 0.05, 0.1, 0.95, 0.78, '#77746d');
        p.box(i, j, 0.12, 0.1, 0.8, 0.68, GLASS, 1);
        p.box(i, j, 0.5, 0.1, 0.02, 0.68, FRAME);
        p.box(i, j, 0.03, 0.08, 0.97, 0.3, '#8fa3a8', 0.55);
        p.box(i, j, 0.03, 0.37, 0.97, 0.02, '#f4f4f0');
        p.box(i, j, 0, 0.02, 1, 0.07, '#ffffff');
      } else p.window(i, j, 0.28, 0.28, 0.44, 0.5);
    });
  },
  [FACADE.curtain]: (p) => p.each((i, j) => {
    p.box(i, j, 0, 0, 1, 1, (i * 5 + j * 3) % 7 < 2 ? '#40576a' : '#364a5b', 1);
    p.box(i, j, 0, 0, 1, 0.2, '#28343e', 0.7);
    for (let k = 0; k < 2; k++) p.box(i, j, k / 2, 0, 0.022, 1, '#9aa3a8');
    p.box(i, j, 0, 0.2, 1, 0.018, '#8a949a');
  }),
  [FACADE.ribbon]: (p) => p.each((i, j) => {
    p.box(i, j, 0, 0.36, 1, 0.46, GLASS, 1);
    p.box(i, j, 0, 0.77, 1, 0.05, '#1c252c', 0.6);
    for (let k = 0; k < 2; k++) p.box(i, j, k / 2, 0.36, 0.025, 0.46, '#b7bcbd');
    p.box(i, j, 0, 0.33, 1, 0.03, '#ffffff');
    p.box(i, j, 0, 0.3, 1, 0.03, '#b9b6ae');
  }),
  [FACADE.civic]: (p) => p.each((i, j) => {
    p.box(i, j, 0.2, 0.12, 0.6, 0.76, GLASS, 1);
    p.box(i, j, 0.2, 0.48, 0.6, 0.03, FRAME);
    // Upright sun-breakers, lit on one side.
    for (const x of [0.12, 0.36, 0.6, 0.84]) {
      p.box(i, j, x, 0.06, 0.05, 0.88, '#ffffff');
      p.box(i, j, x + 0.05, 0.06, 0.03, 0.88, '#8d8980');
    }
  }),
  [FACADE.shed]: (p) => p.each((i, j) => {
    for (let k = 0; k < 10; k++) p.box(i, j, k / 10, 0, 0.05, 1, k % 2 ? '#d2d4d3' : '#c2c5c4');
    if (j % 2) p.box(i, j, 0.05, 0.5, 0.9, 0.26, '#5b6a72', 0.7);
  }),
  // Ground floors: only the lowest row is ever shown, whichever that is, so every row is the same.
  [FACADE.groundHome]: (p) => p.each((i, j) => {
    if (i === 1) {
      p.box(i, j, 0.16, 0, 0.68, 0.8, '#6d675c');
      p.box(i, j, 0.3, 0, 0.4, 0.68, GLASS, 0.9);
      p.box(i, j, 0.49, 0, 0.02, 0.68, FRAME);
      p.box(i, j, 0.08, 0.8, 0.84, 0.06, '#ffffff');
    } else p.window(i, j, 0.28, 0.38, 0.44, 0.34);
    p.box(i, j, 0, 0, i === 1 ? 0.16 : 1, 0.1, '#b0aca2');
  }),
  [FACADE.groundShop]: (p) => p.each((i, j) => {
    p.box(i, j, 0.05, 0.04, 0.9, 0.62, GLASS, 1);
    p.box(i, j, 0.62, 0.04, 0.02, 0.62, '#c9c9c4');
    p.box(i, j, 0, 0.72, 1, 0.16, ['#4c6f73', '#8a4d3f', '#5b5f74', '#77693f'][i]);
    p.box(i, j, 0, 0.66, 1, 0.06, '#7f7b73');
  }),
  [FACADE.roof]: (p) => {
    // Rolled roofing: overlapping strips under whitewash.
    for (let k = 0; k < 13; k++) p.box(0, 0, (k * PATTERN) / 13, 0, 0.018, PATTERN, '#c9c6be');
    for (let k = 0; k < 3; k++) p.box(0, (k * PATTERN) / 3, 0, 0, PATTERN, 0.014, '#cfccc4');
  },
};

/** All layers one after the other, bottom row first, as the card takes a texture array. */
export function drawFacades(): Uint8Array {
  const bytes = ART_SIZE * ART_SIZE * 4;
  const out = new Uint8Array(bytes * FACADE_LAYERS);
  for (let layer = 0; layer < FACADE_LAYERS; layer++) {
    const p = new Painter();
    p.box(0, 0, 0, 0, PATTERN, PATTERN, '#f6f5f2');
    weather(p, layer === FACADE.roof ? 0.09 : 0.06);
    DRAW[layer](p);
    const drawn = p.bytes();
    // A canvas counts rows from the top, a texture from the bottom.
    const row = ART_SIZE * 4;
    for (let y = 0; y < ART_SIZE; y++) out.set(drawn.subarray((ART_SIZE - 1 - y) * row, (ART_SIZE - y) * row), layer * bytes + y * row);
  }
  return out;
}
