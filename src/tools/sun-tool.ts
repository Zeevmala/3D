/**
 * Sun slider: pick a date and an hour, and the hillshade, the sky and the light on the buildings turn to where the
 * sun stands then. From zoom 15 the buildings cast their shadows at that hour (closeup/), which reads the map's light.
 */
import { DEFAULT_LIGHT, DEFAULT_SKY, HILLSHADE_DIRECTION, HILLSHADE_EXAGGERATION } from '../style';
import { el, openCard } from './card';
import type { ToolContext } from './context';
import { tt } from './strings';
import { dateToLocalTime, localTimeToDate, sunLighting, sunPosition, sunSky } from './sun';

/** The sun time in force, `YYYY-MM-DDTHH:MM` Israel wall time, or null while the default light is on. */
let current: string | null = null;
export const getSunTime = (): string | null => current;

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/**
 * Light the map for a sun time, or restore the default light with null. Text that is not a time is ignored.
 * The sun is computed for the centre of the view as it is now; across the whole country that is within
 * a few degrees.
 *
 * @returns the sun's position, or null when the default light is on
 */
export function setSunTime(ctx: ToolContext, text: string | null): { azimuth: number; altitude: number } | null {
  const { map } = ctx;
  const date = text === null ? null : localTimeToDate(text);
  if (!date) {
    current = null;
    map.setPaintProperty('hillshade', 'hillshade-illumination-direction', HILLSHADE_DIRECTION);
    map.setPaintProperty('hillshade', 'hillshade-exaggeration', HILLSHADE_EXAGGERATION);
    map.setLight(DEFAULT_LIGHT);
    map.setSky(DEFAULT_SKY);
    return null;
  }
  current = text;
  const centre = map.getCenter();
  const sun = sunPosition(date, centre.lng, centre.lat);
  const lighting = sunLighting(sun);
  map.setPaintProperty('hillshade', 'hillshade-illumination-direction', lighting.hillshadeDirection);
  map.setPaintProperty('hillshade', 'hillshade-exaggeration', lighting.hillshadeExaggeration);
  map.setLight({ anchor: 'map', position: lighting.lightPosition, intensity: lighting.lightIntensity });
  const { sky, horizon, fog } = sunSky(sun);
  map.setSky({ ...DEFAULT_SKY, 'sky-color': sky, 'horizon-color': horizon, 'fog-color': fog });
  return sun;
}

export function open(ctx: ToolContext): void {
  const card = openCard(tt('sunTitle'));
  const start = current ?? dateToLocalTime(new Date());
  const dateInput = el('input', { type: 'date', value: start.slice(0, 10) });
  // The slider moves in ten-minute steps.
  const toSlider = (time: string): string => String(Math.floor((Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))) / 10) * 10);
  const timeInput = el('input', { type: 'range', min: '0', max: '1430', step: '10', value: toSlider(start.slice(11)) });
  const timeText = el('output');
  const readout = el('p');

  const apply = (): void => {
    const minutes = Number(timeInput.value);
    const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    timeText.textContent = time;
    const sun = setSunTime(ctx, `${dateInput.value}T${time}`);
    if (!sun) readout.textContent = '';
    else if (sun.altitude < 0) readout.textContent = tt('sunDown');
    else readout.textContent = `${tt('sunUp')} ${Math.round(sun.altitude)}°, ${tt('sunFrom')} ${Math.round(sun.azimuth)}° (${COMPASS[Math.round(sun.azimuth / 45) % 8]})`;
    ctx.viewChanged();
  };
  // One lighting change per frame while the slider is dragged.
  let frame = 0;
  const schedule = (): void => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      apply();
    });
  };
  dateInput.addEventListener('input', schedule);
  timeInput.addEventListener('input', schedule);

  const now = el('button', { type: 'button', textContent: tt('sunNow') });
  now.addEventListener('click', () => {
    const local = dateToLocalTime(new Date());
    dateInput.value = local.slice(0, 10);
    timeInput.value = toSlider(local.slice(11));
    apply();
  });
  const off = el('button', { type: 'button', textContent: tt('sunOff') });
  off.addEventListener('click', () => {
    setSunTime(ctx, null);
    readout.textContent = '';
    ctx.viewChanged();
  });

  const timeLabel = el('label', { class: 'tool-field' }, el('span', {}, `${tt('sunTime')} `, timeText), timeInput);
  card.body.append(
    el('label', { class: 'tool-field' }, el('span', { textContent: tt('sunDate') }), dateInput),
    timeLabel,
    readout,
    el('div', { class: 'tool-actions' }, now, off),
    el('p', { class: 'tool-note', textContent: tt('sunNote') }),
  );
  apply();
}
