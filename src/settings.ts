/** What the visitor has chosen about how the map is drawn. Kept in this browser; part of the start, so kept tiny. */
export interface Settings {
  /** Close-up buildings with drawn facades, or in the height colours of the legend. */
  facades: boolean;
}

const KEY = 'israel-3d';
const listeners = new Set<() => void>();
export const settings: Settings = { facades: true };
try {
  Object.assign(settings, JSON.parse(localStorage.getItem(KEY) ?? '{}'));
} catch { /* storage is blocked or holds something else: the defaults stand */ }

export function setSettings(change: Partial<Settings>): void {
  Object.assign(settings, change);
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch { /* the choice then lasts for this visit */ }
  for (const listener of listeners) listener();
}
export function onSettings(listener: () => void): void {
  listeners.add(listener);
}
