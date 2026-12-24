/**
 * Which drawn facade a building gets, from what the data says about it. Pure rules, so Node can test them.
 *
 * Without a year the choice between two styles of the same kind of building is a guess, made from the building's
 * own number so that it never changes. A building whose height is unknown always gets the plain one, in grey: the
 * map must not dress up what it does not know.
 */
import { type Building, USE } from './attributes';

/** Layers of the texture array, in order (facade-art.ts draws them). */
export const FACADE = {
  plain: 0,
  /** 1930s to 50s: smooth walls, long balconies in deep shade. */
  international: 1,
  /** 1950s to 70s: rows of windows and slatted service balconies. */
  slab: 2,
  /** 1980s on: stone cladding, glazed balconies. */
  cladding: 3,
  curtain: 4,
  ribbon: 5,
  civic: 6,
  shed: 7,
  /** Ground floors: the lowest row of a wall uses one of these. */
  groundHome: 8,
  groundShop: 9,
  roof: 10,
} as const;
export const FACADE_LAYERS = 11;

/** One layer shows this many bays across and floors up; a facade repeats after that. */
export const PATTERN = 4;
/** Nominal width of a bay, metres. A wall gets a whole number of them, stretched to fit. */
export const BAY_M = 3.4;

/** Wall colours, sRGB: Tel Aviv's whites, creams and sands. The building's number picks one of a use's run. */
export const PLASTER = ['#f4f0e6', '#ece2cd', '#f1e6d2', '#e4d3b8', '#e9d9c4', '#dccbb4', '#d8d6d0', '#c9ccce'] as const;

export function facadeOf(b: Building, seed: number): { layer: number; plaster: number } {
  if (!b.heightKnown) return { layer: FACADE.plain, plaster: 0 };
  const either = seed & 16 ? 1 : 0;
  const light = seed % 6;
  switch (b.use) {
    case USE.office: return { layer: b.floors > 7 || (b.yearBuilt >= 1985) ? FACADE.curtain : FACADE.ribbon, plaster: 6 + either };
    case USE.shop: return { layer: FACADE.ribbon, plaster: light };
    case USE.civic: return { layer: FACADE.civic, plaster: light };
    case USE.industry: return { layer: FACADE.shed, plaster: 6 + either };
    case USE.shelter: return { layer: FACADE.plain, plaster: 6 };
  }
  if (b.yearBuilt) return { layer: b.yearBuilt < 1955 ? FACADE.international : b.yearBuilt < 1982 ? FACADE.slab : FACADE.cladding, plaster: light };
  if (b.floors > 20) return { layer: either ? FACADE.curtain : FACADE.cladding, plaster: light };
  if (b.floors > 7) return { layer: FACADE.cladding, plaster: light };
  return { layer: either ? FACADE.slab : FACADE.international, plaster: light };
}
