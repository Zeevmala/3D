/** Guided tour: the camera flies through the preset views, one after the other, until it is stopped or touched. */
import { PRESETS } from '../config';
import { getLang } from '../i18n';
import { el, openCard } from './card';
import type { ToolContext } from './context';
import { tt } from './strings';

/** Time at each stop once its tiles have arrived, milliseconds. */
const DWELL_MS = 4500;
/** Never wait longer than this for a stop's tiles (a slow connection must not stall the tour). */
const MAX_LOAD_WAIT_MS = 8000;
/** Touching the map ends the tour, even without moving it. */
const TOUCH = ['mousedown', 'touchstart', 'wheel'] as const;
/** Carried on every camera move the tour makes, so a move that is not the tour's can be told apart. */
const OWN_MOVE = { tour: true };

export function open(ctx: ToolContext): void {
  const { map } = ctx;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let index = -1;
  let running = true;
  let timer = 0;

  const caption = el('p');
  const next = el('button', { type: 'button', textContent: tt('tourNext') });
  const stopButton = el('button', { type: 'button', textContent: tt('tourStop') });

  /** @param haltCamera  false when something else has taken the camera: its movement must be left to run */
  const end = (haltCamera: boolean): void => {
    if (!running) return;
    running = false;
    clearTimeout(timer);
    for (const type of TOUCH) map.off(type, stop);
    map.off('movestart', onMoveStart);
    if (haltCamera) map.stop();
    card.close();
  };
  const stop = (): void => end(true);
  // A preset chip, a search result, the zoom buttons, the keyboard: any camera move the tour did not start
  // means the visitor wants the map, and the tour gives way to it.
  const onMoveStart = (e: object): void => {
    if (!('tour' in e)) end(false);
  };
  const card = openCard(tt('tourTitle'), stop, true);

  const dwell = (): void => {
    if (!running) return;
    const preset = PRESETS[index];
    // A slow turn around the stop. Skipped for visitors who asked their system for less motion.
    if (!calm) map.easeTo({ bearing: preset.bearing + 30, duration: DWELL_MS, easing: (t) => t }, OWN_MOVE);
    timer = window.setTimeout(go, DWELL_MS);
  };
  function go(): void {
    if (!running) return;
    clearTimeout(timer);
    // Step first, then end the movement under way: the `moveend` that ending it fires belongs to the leg
    // just left, and the handlers below ignore any leg but the current one.
    index += 1;
    map.stop();
    if (index >= PRESETS.length) {
      stop();
      return;
    }
    const preset = PRESETS[index];
    const leg = index;
    caption.textContent = `${index + 1} / ${PRESETS.length} · ${preset[getLang()]}`;
    // Dwell starts when the flight has ended and the stop's tiles are drawn, or after the wait limit.
    let settled = false;
    const settle = (): void => {
      if (settled || !running || leg !== index) return;
      settled = true;
      clearTimeout(timer);
      dwell();
    };
    // Registered before the camera moves: a jump ends, and fires `moveend`, inside the call itself.
    map.once('moveend', () => {
      if (!running || leg !== index) return;
      // Not inside the event: when another camera move cut this flight short, its `movestart` comes right
      // after this `moveend` and ends the tour, and nothing more must be started in between.
      timer = window.setTimeout(() => {
        if (!running || leg !== index) return;
        // After a jump no frame has been drawn yet, so "tiles loaded" would still describe the view just left.
        if (!calm && map.areTilesLoaded()) settle();
        else {
          map.once('idle', settle);
          timer = window.setTimeout(settle, MAX_LOAD_WAIT_MS);
        }
      }, 0);
    });
    const camera = { center: preset.center, zoom: preset.zoom, pitch: preset.pitch, bearing: preset.bearing };
    if (calm) map.jumpTo(camera, OWN_MOVE);
    else map.flyTo({ ...camera, duration: 7000, essential: true }, OWN_MOVE);
  }

  next.addEventListener('click', go);
  stopButton.addEventListener('click', stop);
  card.body.append(caption, el('div', { class: 'tool-actions' }, next, stopButton));
  for (const type of TOUCH) map.on(type, stop);
  map.on('movestart', onMoveStart);
  ctx.showMap();
  go();
}
