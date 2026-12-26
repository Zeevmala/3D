/**
 * How much the map draws. Rules only: main.ts and the close-up tier (closeup/index.ts) carry them out.
 *
 * `auto` starts high and steps down when frames come too slowly (closeup/governor.ts). `off` keeps the plain blocks.
 */
export const QUALITIES = ['auto', 'high', 'low', 'off'] as const;
export type Quality = (typeof QUALITIES)[number];

export interface Drawing {
  /** Most pixels drawn per CSS pixel, along one side. */
  ratio: number;
  /** Side of one shadow picture, texels. */
  shadows: number;
  /** How far from the camera buildings are drawn in detail and at all, metres. */
  detail: number;
  backdrop: number;
}

/** From the best down. Pixels go first: they cost the most, and on a dense screen they are missed the least. */
export const STEPS: readonly Drawing[] = [
  { ratio: 2, shadows: 2048, detail: 3000, backdrop: 11000 },
  { ratio: 1.5, shadows: 2048, detail: 3000, backdrop: 11000 },
  { ratio: 1, shadows: 1024, detail: 2200, backdrop: 8000 },
  { ratio: 0.75, shadows: 1024, detail: 1500, backdrop: 5000 },
];
const LOW = 2;

/** `step` counts only in `auto`: how often it has stepped down. */
export function drawingFor(quality: Quality, step = 0): Drawing {
  if (quality === 'high') return { ...STEPS[0], ratio: Infinity };
  if (quality === 'auto') return STEPS[Math.min(step, STEPS.length - 1)];
  // Without the close-up tier the map is cheap, so `off` draws every pixel the screen has.
  return quality === 'off' ? { ...STEPS[LOW], ratio: Infinity } : STEPS[LOW];
}

/**
 * Whether to ask for four edge samples a pixel. The browser takes the answer once, when the map's canvas is made.
 * On a dense screen the pixels are small enough to hide a jagged edge, and there the samples cost the most.
 */
export const smoothEdges = (quality: Quality, devicePixelRatio: number): boolean =>
  quality === 'high' || (quality === 'auto' && devicePixelRatio < 2);
