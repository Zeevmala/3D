/**
 * Where the sun stands for a place and a moment, and what that means for the map's lighting.
 *
 * The map has no cast shadows. The sun slider turns the hillshade's light and the light on the 3D buildings
 * to the sun's direction, which shows which slopes and facades are lit at that hour.
 */
const RAD = Math.PI / 180;
const mod = (value: number, by: number): number => ((value % by) + by) % by;

export interface SunPosition {
  /** Degrees clockwise from true north. */
  azimuth: number;
  /** Degrees above the horizon, negative at night. Geometric: no atmospheric refraction. */
  altitude: number;
}

/**
 * Sun position by the NOAA solar calculator's equations (Meeus, Astronomical Algorithms, low-precision series).
 * Good to a few hundredths of a degree for dates within a century of 2000.
 *
 * @param date  the instant (a Date is always UTC inside)
 * @param lng   degrees east, WGS84
 * @param lat   degrees north, WGS84
 */
export function sunPosition(date: Date, lng: number, lat: number): SunPosition {
  const julianDay = date.getTime() / 86400000 + 2440587.5;
  const T = (julianDay - 2451545) / 36525;
  const meanLongitude = mod(280.46646 + T * (36000.76983 + 0.0003032 * T), 360);
  const meanAnomaly = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const eccentricity = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const centre =
    Math.sin(meanAnomaly * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T))
    + Math.sin(2 * meanAnomaly * RAD) * (0.019993 - 0.000101 * T)
    + Math.sin(3 * meanAnomaly * RAD) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const apparentLongitude = meanLongitude + centre - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  const meanObliquity = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const obliquity = meanObliquity + 0.00256 * Math.cos(omega * RAD);
  const declination = Math.asin(Math.sin(obliquity * RAD) * Math.sin(apparentLongitude * RAD));

  const y = Math.tan((obliquity * RAD) / 2) ** 2;
  const equationOfTimeMinutes =
    (4 / RAD) * (y * Math.sin(2 * meanLongitude * RAD)
      - 2 * eccentricity * Math.sin(meanAnomaly * RAD)
      + 4 * eccentricity * y * Math.sin(meanAnomaly * RAD) * Math.cos(2 * meanLongitude * RAD)
      - 0.5 * y * y * Math.sin(4 * meanLongitude * RAD)
      - 1.25 * eccentricity * eccentricity * Math.sin(2 * meanAnomaly * RAD));
  const minutesUtc = mod(date.getTime() / 60000, 1440);
  // Four minutes of time per degree of longitude.
  const trueSolarMinutes = mod(minutesUtc + equationOfTimeMinutes + 4 * lng, 1440);
  const hourAngle = (trueSolarMinutes / 4 - 180) * RAD;

  const phi = lat * RAD;
  const sinAltitude = Math.sin(phi) * Math.sin(declination) + Math.cos(phi) * Math.cos(declination) * Math.cos(hourAngle);
  const altitude = Math.asin(Math.min(1, Math.max(-1, sinAltitude))) / RAD;
  // Meeus measures azimuth from the south, westward; the map wants it from the north, clockwise.
  const fromSouth = Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(phi) - Math.tan(declination) * Math.cos(phi));
  return { azimuth: mod(fromSouth / RAD + 180, 360), altitude };
}

export const ISRAEL_TIME_ZONE = 'Asia/Jerusalem';

/** Wall-clock fields of an instant in a time zone. */
function wallClock(ms: number, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') };
}

/** `2026-06-21T14:30`: the form a sun time takes in the address and in the date and time inputs. */
const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/**
 * The instant at which clocks in the time zone show the given wall time, or null if the text is not a time.
 *
 * Summer time is taken from the browser's time zone data. A wall time skipped when clocks go forward maps to
 * the instant an hour later; one repeated when they go back maps to its second occurrence.
 */
export function localTimeToDate(text: string, timeZone = ISRAEL_TIME_ZONE): Date | null {
  const m = LOCAL_TIME.exec(text);
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = (ms: number): number => {
    const w = wallClock(ms, timeZone);
    return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) - ms;
  };
  // The offset depends on the instant, which depends on the offset. Take the offset at a first guess, then
  // the offset at the instant that guess gives; they differ only within hours of a clock change.
  const instant = asUtc - offsetAt(asUtc - offsetAt(asUtc));
  return new Date(instant);
}

/** The wall time in the zone at an instant, as `YYYY-MM-DDTHH:MM`. */
export function dateToLocalTime(date: Date, timeZone = ISRAEL_TIME_ZONE): string {
  const w = wallClock(date.getTime(), timeZone);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${String(w.year).padStart(4, '0')}-${two(w.month)}-${two(w.day)}T${two(w.hour)}:${two(w.minute)}`;
}

export interface SunLighting {
  /** `hillshade-illumination-direction`, degrees clockwise from north (the hillshade anchor is the map). */
  hillshadeDirection: number;
  /** MapLibre `light.position`: distance, azimuth clockwise from north, angle from straight above. */
  lightPosition: [number, number, number];
  lightIntensity: number;
  /** Strength of the hillshade, lower in twilight and at night. */
  hillshadeExaggeration: number;
}

/** Lowest sun the lighting follows. Below it the light direction stays and only the strength drops. */
const MIN_LIGHT_ALTITUDE = 4;

/** Map lighting for a sun position. With the sun below the horizon the relief is kept readable but flat and dim. */
export function sunLighting(sun: SunPosition): SunLighting {
  const altitude = Math.max(MIN_LIGHT_ALTITUDE, sun.altitude);
  // 1 in daylight, falling to 0 through civil twilight (sun 6 degrees below the horizon).
  const daylight = Math.min(1, Math.max(0, (sun.altitude + 6) / 6));
  return {
    hillshadeDirection: Math.round(mod(sun.azimuth, 360)) % 360,
    lightPosition: [1.5, Math.round(mod(sun.azimuth, 360) * 10) / 10, Math.round((90 - altitude) * 10) / 10],
    lightIntensity: Math.round((0.12 + 0.38 * daylight) * 100) / 100,
    hillshadeExaggeration: Math.round((0.15 + 0.35 * daylight) * 100) / 100,
  };
}
