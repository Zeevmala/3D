import type { Map as MlMap, MapMouseEvent } from 'maplibre-gl';

/** The tool modules, by the name used in `data-tool` and in `ToolContext.tool`. Each is its own download. */
export interface ToolModules {
  info: typeof import('./info');
  search: typeof import('./search');
  measure: typeof import('./measure');
  track: typeof import('./import');
  sun: typeof import('./sun-tool');
  tour: typeof import('./tour');
  share: typeof import('./share');
  image: typeof import('./snapshot');
  explore: typeof import('./explore');
}

/** What the page gives a tool. Tools reach the map and each other only through this. */
export interface ToolContext {
  map: MlMap;
  /** Load another tool (or get it, if it is already loaded). */
  tool<K extends keyof ToolModules>(name: K): Promise<ToolModules[K]>;
  /** Whether a tool has been asked for yet. Lets one tool read another's state without causing its download. */
  isLoaded(name: keyof ToolModules): boolean;
  /**
   * Route the map's clicks to a tool (the measure line), or give them back with null. While a tool holds
   * them, click-for-info and the building pointer stand down.
   */
  takeClicks(handler: ((e: MapMouseEvent) => void) | null): void;
  /** Tell the page that something a shared link carries has changed, so the address is rewritten. */
  viewChanged(): void;
  /** On a phone the panel covers the map; call this when a tool is about to show something on the map. */
  showMap(): void;
}
