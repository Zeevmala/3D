/**
 * What a shared link carries besides the camera.
 *
 * The camera stays where MapLibre keeps it, in the address's fragment (`#zoom/lat/lng/bearing/pitch`), so links
 * shared before this existed still open. Everything else goes in the query, next to `lang`:
 *
 *   ?layers=buildings,labels,bike   the layers that are on; left out while they are the defaults
 *   &sun=2026-06-21T14:30           the sun slider's date and time, Israel wall time; left out while it is off
 *   &year=2024                      the aerial photo year; carried for the year slider, which is not built yet
 *   &embed=1                        hide the panels, for an iframe
 *   &mode=explore                   Explore mode is on; left out for the grab hand
 *   &ui=0                           the map alone, with a handle that brings the interface back
 */
export const LAYER_IDS = ['buildings', 'labels', 'imagery', 'trails', 'bike', 'forest', 'basins', 'streams'] as const;
export type LayerId = (typeof LAYER_IDS)[number];
export const DEFAULT_LAYERS: readonly LayerId[] = ['buildings', 'labels'];

export interface ViewState {
  /** Layers that are on, or null to leave the layers as they are. */
  layers: LayerId[] | null;
  /** `YYYY-MM-DDTHH:MM`, or null while the sun slider is off. */
  sun: string | null;
  year: number | null;
  embed: boolean;
  /** The interface is hidden. */
  bare: boolean;
  /** Explore mode is on. */
  explore: boolean;
}

const OWN_PARAMS = ['layers', 'sun', 'year', 'embed', 'mode', 'ui'];
const SUN_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
/** True when the address asks for more than a camera. Cheap enough to run before the map starts. */
export const hasViewState = (search: string): boolean => /[?&](layers|sun|year|embed|mode|ui)=/.test(search);

const isLayerId = (id: string): id is LayerId => (LAYER_IDS as readonly string[]).includes(id);

/** Read a query string. Anything that is not exactly what this module writes is dropped, not guessed at. */
export function parseViewState(search: string): ViewState {
  const params = new URLSearchParams(search);
  const layersText = params.get('layers');
  const sun = params.get('sun');
  const year = Number(params.get('year'));
  return {
    layers: layersText === null ? null : [...new Set(layersText.split(',').filter(isLayerId))],
    sun: sun !== null && SUN_TIME.test(sun) ? sun : null,
    year: params.has('year') && Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null,
    embed: params.get('embed') === '1',
    bare: params.get('ui') === '0',
    explore: params.get('mode') === 'explore',
  };
}

/**
 * The query string for a view: `search` with this module's parameters replaced and every other one kept.
 * Returns '' or a string starting with '?'.
 */
export function writeViewState(search: string, state: ViewState): string {
  const params = new URLSearchParams(search);
  for (const name of OWN_PARAMS) params.delete(name);
  const parts = params.toString() ? [params.toString()] : [];
  if (state.layers) {
    // Written in the fixed order, so the same view always gives the same link.
    const on = LAYER_IDS.filter((id) => state.layers!.includes(id));
    const isDefault = on.length === DEFAULT_LAYERS.length && DEFAULT_LAYERS.every((id) => on.includes(id));
    // The values are from fixed sets of letters, digits, ',', '-' and ':', all legal in a query as they are.
    if (!isDefault) parts.push(`layers=${on.join(',')}`);
  }
  if (state.sun && SUN_TIME.test(state.sun)) parts.push(`sun=${state.sun}`);
  if (state.year !== null && Number.isInteger(state.year)) parts.push(`year=${state.year}`);
  if (state.embed) parts.push('embed=1');
  if (state.explore) parts.push('mode=explore');
  if (state.bare) parts.push('ui=0');
  return parts.length ? `?${parts.join('&')}` : '';
}

/** An iframe snippet for the view at `url` (a full address). The address is attribute-escaped. */
export function embedSnippet(url: string, title: string): string {
  const attr = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<iframe src="${attr(url)}" title="${attr(title)}" width="100%" height="480" style="border:0" loading="lazy" allowfullscreen></iframe>`;
}
