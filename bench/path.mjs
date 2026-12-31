// The fixed camera path over central Tel Aviv, and the fixed still views. Pure functions: the page, the runner
// and the tests all read the same path, so two runs a month apart fly the same route.
//
// The path is a function of time, not of frames: a slow machine shows fewer frames of the same flight, it does
// not fly a shorter one. That is what makes frame rates comparable between devices.

/** Seconds, then lng, lat (WGS84), MapLibre zoom, bearing (degrees clockwise from north), pitch (0 = straight down). */
export const KEYFRAMES = [
  { t: 0, lng: 34.7741, lat: 32.0779, zoom: 16.4, bearing: -20, pitch: 60 }, // Dizengoff Square
  { t: 4, lng: 34.7745, lat: 32.081, zoom: 17.2, bearing: 5, pitch: 72 }, // low, north along Dizengoff Street
  { t: 8, lng: 34.775, lat: 32.0862, zoom: 17.2, bearing: 60, pitch: 74 }, // turning east over the Old North
  { t: 12, lng: 34.7806, lat: 32.0809, zoom: 16.6, bearing: 150, pitch: 66 }, // Rabin Square, looking south-east
  { t: 16, lng: 34.7895, lat: 32.0745, zoom: 15.8, bearing: 215, pitch: 62 }, // Sarona and the Azrieli towers
  { t: 20, lng: 34.7741, lat: 32.0779, zoom: 15.2, bearing: 340, pitch: 70 }, // back out, city to the horizon
];
export const PATH_SECONDS = KEYFRAMES[KEYFRAMES.length - 1].t;

const smooth = (u) => u * u * (3 - 2 * u);
const NUMBERS = ['lng', 'lat', 'zoom', 'pitch'];

/** The camera at `t` seconds, eased between keyframes; clamped at both ends. Bearing turns the short way round. */
export function poseAt(t) {
  const clamped = Math.min(PATH_SECONDS, Math.max(0, t));
  let i = 0;
  while (i < KEYFRAMES.length - 2 && KEYFRAMES[i + 1].t <= clamped) i++;
  const a = KEYFRAMES[i];
  const b = KEYFRAMES[i + 1];
  const u = smooth((clamped - a.t) / (b.t - a.t));
  const pose = {};
  for (const k of NUMBERS) pose[k] = a[k] + (b[k] - a[k]) * u;
  const turn = ((((b.bearing - a.bearing) % 360) + 540) % 360) - 180;
  pose.bearing = a.bearing + turn * u;
  return pose;
}

/** The still views the render check draws. `city`: buildings must be a visible part of the picture. */
export const VIEWS = {
  country: { hash: '', city: false },
  telaviv: { hash: '#15.8/32.0779/34.7741/-20/60', city: true },
  masada: { hash: '#13.2/31.3156/35.3536/70/72', city: false },
  // Where the Jordan's three sources meet: rivers with moving water, and streams that stand still.
  streams: { query: '&layers=buildings,labels,streams', hash: '#13/33.18/35.62/0/55', city: false, water: true },
};
/** The view both the startup numbers and the in-view shares are taken at. */
export const CITY_HASH = VIEWS.telaviv.hash;
