/**
 * What the close-up tier knows about a building, read from a footprint's tile properties.
 *
 * This is the one place that knows the property names. The data on the `data` branch today carries `height`,
 * `num_floors`, `min_height`, `class` and `has_parts`. `year_built` is read already and is absent for now: when a
 * build publishes it, or fills `height` from a measured source, the picture changes with no change to this code.
 */
export type Properties = Record<string, string | number | boolean | undefined>;

export interface Building {
  /** Metres above the ground at the building's centre. */
  top: number;
  base: number;
  /** False while the height is only the default. The map says so in its colours, here as in the plain layer. */
  heightKnown: boolean;
  floors: number;
  yearBuilt: number;
  use: number;
}

/** Same rules as the plain layer's paint expressions (style.ts); config.ts holds the values. */
export interface HeightRules {
  defaultHeight: number;
  metresPerFloor: number;
}

/** Building uses the facades tell apart. The values go into the vertex data. */
export const USE = { unknown: 0, home: 1, office: 2, shop: 3, civic: 4, industry: 5, shelter: 6 } as const;
const USE_BY_CLASS: Record<string, number> = {
  apartments: USE.home, residential: USE.home, house: USE.home, detached: USE.home, semidetached_house: USE.home, terrace: USE.home, dormitory: USE.home, hotel: USE.home,
  office: USE.office, commercial: USE.office,
  retail: USE.shop, supermarket: USE.shop, kiosk: USE.shop,
  school: USE.civic, kindergarten: USE.civic, university: USE.civic, college: USE.civic, hospital: USE.civic, government: USE.civic, public: USE.civic, civic: USE.civic, library: USE.civic,
  synagogue: USE.civic, mosque: USE.civic, church: USE.civic, train_station: USE.civic, transportation: USE.civic,
  industrial: USE.industry, warehouse: USE.industry, garage: USE.industry, garages: USE.industry, parking: USE.industry, shed: USE.industry, hut: USE.industry, service: USE.industry,
  roof: USE.shelter, carport: USE.shelter,
};

const positive = (value: unknown): number | null => {
  const n = value === undefined || value === null || typeof value === 'boolean' ? NaN : Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function readBuilding(p: Properties, rules: HeightRules): Building {
  const height = positive(p.height);
  const floorsGiven = positive(p.num_floors);
  const top = height ?? (floorsGiven !== null ? floorsGiven * rules.metresPerFloor : rules.defaultHeight);
  const base = Math.min(positive(p.min_height) ?? 0, top);
  return {
    top,
    base,
    heightKnown: height !== null || floorsGiven !== null,
    floors: Math.max(1, Math.round(floorsGiven ?? top / rules.metresPerFloor)),
    yearBuilt: positive(p.year_built) ?? 0,
    use: USE_BY_CLASS[String(p.class)] ?? USE.unknown,
  };
}
