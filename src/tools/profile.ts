/** The numbers and the drawing of an elevation profile. No map and no DOM here, so it is all testable. */

export interface ProfileStats {
  min: number;
  max: number;
  /** Total climb and descent in metres, ignoring wiggles smaller than the threshold. */
  climb: number;
  descent: number;
}

/**
 * Lowest and highest point, and the climb and descent along the line.
 *
 * Summing every rise between samples counts the terrain's 1 m rounding as climbing, so a rise or fall only
 * counts once it passes `threshold` metres from the last counted level.
 */
export function profileStats(elevations: (number | null)[], threshold = 3): ProfileStats | null {
  const known = elevations.filter((e): e is number => e !== null && Number.isFinite(e));
  if (!known.length) return null;
  let min = known[0], max = known[0], climb = 0, descent = 0, level = known[0];
  for (const e of known) {
    if (e < min) min = e;
    if (e > max) max = e;
    const change = e - level;
    if (Math.abs(change) >= threshold) {
      if (change > 0) climb += change;
      else descent -= change;
      level = e;
    }
  }
  return { min, max, climb, descent };
}

export interface ProfileShape {
  /** SVG path of the profile line; broken where the elevation is unknown. */
  line: string;
  /** SVG path of the area under the line, closed along the bottom. */
  area: string;
  /** Pixel position of a sample, for the hover marker; null where the elevation is unknown. */
  position: (index: number) => { x: number; y: number } | null;
  /** Index of the sample nearest to a pixel x. */
  indexAt: (x: number) => number;
}

/**
 * Lay a profile out in a `width` by `height` pixel box.
 *
 * @param along       distance from the start for each sample, increasing
 * @param elevations  elevation of each sample, null where unknown
 */
export function profileShape(along: number[], elevations: (number | null)[], width: number, height: number): ProfileShape {
  const stats = profileStats(elevations, 0);
  const total = along[along.length - 1] || 1;
  const low = stats?.min ?? 0;
  // A flat line still needs a vertical extent; 10 m keeps a beach profile from looking like a mountain.
  const span = Math.max(10, (stats?.max ?? 0) - low);
  const x = (i: number): number => (along[i] / total) * width;
  const y = (e: number): number => height - ((e - low) / span) * height;
  const round = (n: number): string => (Math.round(n * 10) / 10).toString();

  let line = '', area = '', runStart = -1;
  const closeRun = (end: number): void => {
    if (runStart < 0) return;
    area += `L${round(x(end))} ${height}L${round(x(runStart))} ${height}Z`;
    runStart = -1;
  };
  elevations.forEach((e, i) => {
    if (e === null || !Number.isFinite(e)) {
      closeRun(i - 1);
      return;
    }
    const point = `${round(x(i))} ${round(y(e))}`;
    if (runStart < 0) {
      runStart = i;
      line += `M${point}`;
      area += `M${point}`;
    } else {
      line += `L${point}`;
      area += `L${point}`;
    }
  });
  closeRun(elevations.length - 1);

  return {
    line,
    area,
    position: (i) => {
      const e = elevations[i];
      return e === null || e === undefined || !Number.isFinite(e) ? null : { x: x(i), y: y(e) };
    },
    indexAt: (px) => {
      const target = (Math.min(width, Math.max(0, px)) / width) * total;
      let best = 0;
      for (let i = 1; i < along.length; i++) if (Math.abs(along[i] - target) < Math.abs(along[best] - target)) best = i;
      return best;
    },
  };
}
