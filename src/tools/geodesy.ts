/**
 * Lengths and areas on the WGS84 ellipsoid, for the measure tool.
 *
 * CRS note: every coordinate here is geographic WGS84 (EPSG:4326), longitude first, in degrees, as MapLibre
 * hands them out. Nothing is measured in Web Mercator: at Israel's latitude a Mercator metre is 15 to 20% long.
 */
export type LngLat = [number, number];

/** WGS84 semi-major axis and flattening. */
const A = 6378137;
const F = 1 / 298.257223563;
const B = A * (1 - F);
const E2 = F * (2 - F);
const RAD = Math.PI / 180;

/**
 * Geodesic distance in metres between two points (Vincenty's inverse formula).
 *
 * Accurate to well under a millimetre on WGS84. The iteration does not converge for nearly antipodal
 * points; the map covers one small region, so that case returns NaN rather than a wrong number.
 */
export function distance(a: LngLat, b: LngLat): number {
  if (a[0] === b[0] && a[1] === b[1]) return 0;
  const L = (b[0] - a[0]) * RAD;
  const U1 = Math.atan((1 - F) * Math.tan(a[1] * RAD));
  const U2 = Math.atan((1 - F) * Math.tan(b[1] * RAD));
  const sinU1 = Math.sin(U1), cosU1 = Math.cos(U1), sinU2 = Math.sin(U2), cosU2 = Math.cos(U2);
  let lambda = L;
  for (let i = 0; i < 200; i++) {
    const sinLambda = Math.sin(lambda), cosLambda = Math.cos(lambda);
    const sinSigma = Math.hypot(cosU2 * sinLambda, cosU1 * sinU2 - sinU1 * cosU2 * cosLambda);
    if (sinSigma === 0) return 0;
    const cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    const sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    const cos2Alpha = 1 - sinAlpha * sinAlpha;
    // On the equator cos2Alpha is 0 and the term vanishes.
    const cos2SigmaM = cos2Alpha === 0 ? 0 : cosSigma - (2 * sinU1 * sinU2) / cos2Alpha;
    const C = (F / 16) * cos2Alpha * (4 + F * (4 - 3 * cos2Alpha));
    const next = L + (1 - C) * F * sinAlpha * (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
    const done = Math.abs(next - lambda) < 1e-12;
    lambda = next;
    if (!done) continue;
    const u2 = (cos2Alpha * (A * A - B * B)) / (B * B);
    const bigA = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
    const bigB = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
    const deltaSigma =
      bigB * sinSigma * (cos2SigmaM + (bigB / 4) * (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)
        - (bigB / 6) * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) * (-3 + 4 * cos2SigmaM * cos2SigmaM)));
    return B * bigA * (sigma - deltaSigma);
  }
  return NaN;
}

/** Length of a line in metres: the sum of its geodesic segments. */
export function lineLength(line: LngLat[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += distance(line[i - 1], line[i]);
  return total;
}

/** Distance from the start of the line to each vertex, metres. */
export function cumulativeLengths(line: LngLat[]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1] + distance(line[i - 1], line[i]));
  return out;
}

/**
 * Authalic latitude in radians: the latitude on a sphere with the ellipsoid's surface area at which a
 * parallel encloses the same area as on the ellipsoid. Series in e^2 (Snyder, Map Projections, eq. 3-18).
 */
function authalicLatitude(latDeg: number): number {
  const phi = latDeg * RAD;
  const e4 = E2 * E2, e6 = e4 * E2;
  return phi
    - (E2 / 3 + (31 * e4) / 180 + (59 * e6) / 560) * Math.sin(2 * phi)
    + ((17 * e4) / 360 + (61 * e6) / 1260) * Math.sin(4 * phi)
    - ((383 * e6) / 45360) * Math.sin(6 * phi);
}

/** Radius of the sphere with the same surface area as WGS84, metres. */
const AUTHALIC_RADIUS = 6371007.181;

/**
 * Area of a polygon ring in square metres. The ring may be open or closed, in either winding.
 *
 * Vertices are moved to the authalic sphere, which keeps areas exact, and the ring's area is taken there with
 * its edges as great circles. An edge of the real polygon is a geodesic of the ellipsoid; for edges up to tens
 * of kilometres the two differ by far less than the click accuracy of the tool.
 */
export function ringArea(ring: LngLat[]): number {
  const n = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.length - 1 : ring.length;
  if (n < 3) return 0;
  // Sum of signed areas between each edge and the equator: the area under a great-circle arc.
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    const dLambda = (q[0] - p[0]) * RAD;
    const t1 = Math.tan(authalicLatitude(p[1]) / 2), t2 = Math.tan(authalicLatitude(q[1]) / 2);
    const tanHalf = Math.tan(dLambda / 2);
    sum += 2 * Math.atan2(tanHalf * (t1 + t2), 1 + t1 * t2);
  }
  return Math.abs(sum) * AUTHALIC_RADIUS * AUTHALIC_RADIUS;
}

/**
 * Points spaced evenly along a line, with their distance from its start.
 *
 * Positions inside a segment are interpolated linearly in longitude and latitude. Segments of a drawn or
 * recorded line are short, so the point stays within centimetres of the geodesic.
 *
 * @param line     at least two vertices
 * @param count    how many points to return, first and last vertex included (minimum 2)
 */
export function sampleLine(line: LngLat[], count: number): { point: LngLat; along: number }[] {
  const cumulative = cumulativeLengths(line);
  const total = cumulative[cumulative.length - 1];
  const n = Math.max(2, Math.floor(count));
  const out: { point: LngLat; along: number }[] = [];
  let segment = 1;
  for (let i = 0; i < n; i++) {
    const along = (total * i) / (n - 1);
    while (segment < line.length - 1 && cumulative[segment] < along) segment++;
    const from = cumulative[segment - 1], to = cumulative[segment];
    const f = to > from ? Math.min(1, Math.max(0, (along - from) / (to - from))) : 0;
    const p = line[segment - 1], q = line[segment];
    out.push({ point: [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f], along });
  }
  return out;
}

/** "842 m", "12.4 km", "128 km". */
/** The units' own names; strings.ts has them in both languages. */
export interface Units { m: string; km: string; m2: string; km2: string; dunam: string }
const ENGLISH: Units = { m: 'm', km: 'km', m2: 'm²', km2: 'km²', dunam: 'dunam' };

export function formatDistance(metres: number, units = ENGLISH): string {
  if (!Number.isFinite(metres)) return '';
  if (metres < 1000) return `${Math.round(metres)} ${units.m}`;
  const km = metres / 1000;
  return `${km < 100 ? km.toFixed(km < 10 ? 2 : 1) : Math.round(km)} ${units.km}`;
}

/** Square metres below a hectare, then dunams (1,000 m², the unit Israeli planning uses) with km² from 1 km². */
export function formatArea(m2: number, units = ENGLISH): string {
  if (!Number.isFinite(m2)) return '';
  if (m2 < 10000) return `${Math.round(m2).toLocaleString('en')} ${units.m2}`;
  const dunam = m2 / 1000;
  const dunamText = `${dunam < 100 ? dunam.toFixed(1) : Math.round(dunam).toLocaleString('en')} ${units.dunam}`;
  return m2 < 1e6 ? dunamText : `${dunamText} (${(m2 / 1e6).toFixed(2)} ${units.km2})`;
}
