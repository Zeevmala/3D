// Arithmetic of the benchmark, kept apart from the browser so it can be tested in Node.

const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

/** The value below which a share `q` of the sorted list lies (nearest rank). */
export function percentile(sorted, q) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}

/**
 * Summarise the times between consecutive frames, in milliseconds.
 *
 * `fps` is frames divided by elapsed time, so stalls count against it; an average of per-frame rates would hide them.
 * `longFrameShare` is the share of the elapsed time spent inside frames longer than 50 ms. The share of the frame
 * count would flatter a map that shows many quick frames and then freezes for a second.
 */
export function frameStats(deltas) {
  const total = deltas.reduce((s, d) => s + d, 0);
  if (!deltas.length || total <= 0) return null;
  const sorted = [...deltas].sort((a, b) => a - b);
  return {
    frames: deltas.length,
    seconds: round(total / 1000, 2),
    fps: round((deltas.length * 1000) / total),
    medianMs: round(percentile(sorted, 0.5)),
    p95Ms: round(percentile(sorted, 0.95)),
    worstMs: round(sorted[sorted.length - 1]),
    longFrameShare: round(deltas.filter((d) => d > 50).reduce((s, d) => s + d, 0) / total, 3),
  };
}

/**
 * What a picture looks like, from RGBA bytes: enough to tell a drawn map from a blank or one-colour canvas.
 * Colours are grouped to 4 bits a channel first, so noise does not pass for content.
 */
export function pictureStats(rgba) {
  const counts = new Map();
  let opaque = 0;
  const pixels = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] > 250) opaque++;
    const key = ((rgba[i] >> 4) << 8) | ((rgba[i + 1] >> 4) << 4) | (rgba[i + 2] >> 4);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return {
    opaqueShare: round(opaque / pixels, 3),
    // Only colours that cover at least 1 pixel in 5,000 count.
    colours: [...counts.values()].filter((n) => n >= pixels / 5000).length,
    dominantShare: round(Math.max(...counts.values()) / pixels, 3),
  };
}

/** Share of pixels that differ visibly between two pictures of the same size. */
export function changedShare(a, b) {
  let changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) changed++;
  }
  return round(changed / (a.length / 4), 3);
}

/** A channel may be off by this much and still be the same colour: rounding, not design. */
const ROUNDING = 3;
/** A view may differ in this share of its pixels and still count as the same picture: a glyph drawn elsewhere, not a tint. */
export const SAME_PICTURE = 0.002;

/**
 * How far two pictures of one view are apart. `changedShare` above asks what an eye would notice; this asks whether
 * anything moved at all, because a land tint that shifts by 5 is invisible in one pixel and plain over a whole map.
 */
export function pictureDifference(a, b) {
  if (a.length !== b.length) return { movedShare: 1, worst: 255 };
  let moved = 0;
  let worst = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    if (d > ROUNDING) moved++;
    if (d > worst) worst = d;
  }
  return { movedShare: round(moved / (a.length / 4), 4), worst };
}

/**
 * What is wrong with the pictures, as sentences. `moved` holds each view's movedShare, null for a view that never finished.
 * `reasons` is bench/picture-changes.json, `before` the same file where the branch left: only a reason that this change
 * added or reworded speaks for it.
 */
export function pictureProblems(moved, reasons, before) {
  const meant = Object.keys(reasons).filter((name) => reasons[name] !== before[name]);
  const out = [];
  for (const [name, share] of Object.entries(moved)) {
    if (share === null) out.push(`${name} never finished loading, so it was not compared`);
    else if (share > SAME_PICTURE && !meant.includes(name)) out.push(`${name} changed in ${round(share * 100, 2)}% of its pixels, and bench/picture-changes.json gives no new reason`);
    else if (share <= SAME_PICTURE && meant.includes(name)) out.push(`${name} did not change, though bench/picture-changes.json says that it does`);
  }
  for (const name of meant) if (!(name in moved)) out.push(`${name} is in bench/picture-changes.json and is not a check view`);
  return out;
}

/**
 * How light the buildings are: `a` is the picture with them, `b` the same without. Of the pixels that differ (walls,
 * roofs and cast shadows), the middle brightness, 0 to 255, and the share that is nearly black.
 */
export function buildingTone(a, b) {
  const light = [];
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) light.push(0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2]);
  }
  if (!light.length) return {};
  light.sort((x, y) => x - y);
  return { buildingLight: Math.round(light[light.length >> 1]), nearBlackShare: round(light.filter((v) => v < 64).length / light.length, 3) };
}

/** Every limit in `limits` that `values` breaks, as sentences. A value that is missing counts as broken. */
export function breaches(values, limits) {
  const out = [];
  for (const [name, limit] of Object.entries(limits)) {
    const v = values[name];
    if (typeof v !== 'number' || Number.isNaN(v)) out.push(`${name} was not measured`);
    else if (limit.max !== undefined && v > limit.max) out.push(`${name} is ${v}, over the limit of ${limit.max}`);
    else if (limit.min !== undefined && v < limit.min) out.push(`${name} is ${v}, under the minimum of ${limit.min}`);
  }
  return out;
}

/** An sRGB colour (0 to 255 a channel) in CIE Lab, D65: distances in it are roughly what an eye sees. */
export function labOf(r, g, b) {
  const [R, G, B] = [r, g, b].map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const x = f((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047);
  const y = f(0.2126729 * R + 0.7151522 * G + 0.072175 * B);
  const z = f((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
/** Difference between two Lab colours (CIE76): about 2 is just visible side by side. */
export const deltaE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Names that are written in Latin letters in Hebrew too: formats, a coordinate system, the data's sources. */
const LATIN_NAMES = new Set(['GPX', 'GeoJSON', 'WGS84', 'OpenStreetMap', 'PNG', 'SRTM']);
/** The words of a text that are in Latin letters and need not be. Addresses do not count. */
export const latinWords = (text) => (text.replace(/https?:\S+/g, '').match(/[A-Za-z][A-Za-z0-9²'-]*/g) ?? []).filter((w) => !LATIN_NAMES.has(w));
