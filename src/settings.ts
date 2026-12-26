/** What the visitor has chosen about how the map is drawn. Kept in this browser; part of the start, so kept tiny. */
import { type Drawing, drawingFor, QUALITIES, type Quality } from './quality';

export interface Settings {
  quality: Quality;
  /** Close-up buildings with drawn facades, or in the height colours of the legend. */
  facades: boolean;
}

const KEY = 'israel-3d';
const listeners = new Set<() => void>();
const known = (v: unknown): v is Quality => QUALITIES.includes(v as Quality);

/** Stored text and the address, both of which anyone can edit, to settings that are valid. `?quality=` wins. */
export function readSettings(stored: string | null, search: string): Settings {
  let kept: Partial<Settings> | null = null;
  try {
    kept = JSON.parse(stored ?? 'null');
  } catch { /* not ours */ }
  const asked = new URLSearchParams(search).get('quality');
  return { quality: known(asked) ? asked : known(kept?.quality) ? kept.quality : 'auto', facades: kept?.facades !== false };
}

let stored: string | null = null;
try {
  stored = localStorage.getItem(KEY);
} catch { /* storage is blocked: the defaults stand */ }
export const settings: Settings = readSettings(stored, location.search);

/** How often `auto` has stepped down in this visit (closeup/governor.ts). Choosing a quality starts afresh. */
export const governed = { step: 0 };
/** What to draw now. */
export const drawing = (): Drawing => drawingFor(settings.quality, governed.step);
export const pixelRatio = (): number => Math.min(devicePixelRatio, drawing().ratio);

export function setSettings(change: Partial<Settings>): void {
  if (change.quality) governed.step = 0;
  Object.assign(settings, change);
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch { /* the choice then lasts for this visit */ }
  for (const listener of listeners) listener();
}
export function onSettings(listener: () => void): void {
  listeners.add(listener);
}
