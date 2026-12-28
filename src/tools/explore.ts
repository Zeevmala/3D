/**
 * Explore mode: the camera circles a ring on the ground at the middle of the view, and the ring glides.
 *
 * The camera itself is in explore-core.ts. Here it is joined to the map, to the mouse, fingers and keys, and drawn.
 *
 * How it drives the map. A camera moved with one `jumpTo` a frame fires `moveend` every frame, and MapLibre writes the
 * address and refreshes the shadows' ground on that event. So a glide is one MapLibre animation without an end of its own,
 * whose camera we replace on every frame through `setTransformCameraUpdate`: `moveend` fires once, when it is stopped.
 * The same hook takes the ground height, so the camera rides our smoothed ground and not the raw terrain.
 *
 * MapLibre's own mouse, finger and key handlers are off meanwhile. Two sets would interrupt each other's movements.
 */
import './explore.css';
import { LngLat, type MapGeoJSONFeature, type MapLibreEvent } from 'maplibre-gl';
import { getLang } from '../i18n';
import { foldCredits } from './card';
import type { ToolContext } from './context';
import { NOTHING_HELD, Rig, TILT_MAX, toLngLat, toMercator, type Held, type Pose } from './explore-core';

/** Degrees a pixel of drag turns and tilts, as the map's own right drag does. */
const TURN_PER_PX = 0.4;
const TILT_PER_PX = 0.3;
/** Movement below this many pixels is still a click. */
const CLICK_PX = 3;
/** A tap on a building brings the camera at least this close. */
const BUILDING_ZOOM = 16.8;
const OWN_MOVE = { explore: true };
/** An animation that ends when we stop it. */
const ENDLESS_MS = 1e9;
const HANDLERS = ['dragPan', 'dragRotate', 'scrollZoom', 'touchZoomRotate', 'touchPitch', 'keyboard', 'doubleClickZoom', 'boxZoom'] as const;

/** By place on the keyboard: a Hebrew layout has other letters there. */
const KEYS: Record<string, Partial<Held>> = {
  KeyW: { ahead: 1 }, KeyS: { ahead: -1 }, KeyA: { right: -1 }, KeyD: { right: 1 },
  ArrowLeft: { turn: -1 }, ArrowRight: { turn: 1 }, ArrowUp: { tilt: 1 }, ArrowDown: { tilt: -1 },
};
const WORDS = {
  move: { en: 'Move the ring', he: 'הזזת הטבעת' },
  turn: { en: 'Zoom and turn', he: 'התקרבות וסיבוב' },
};

let leave: (() => void) | null = null;
export const isExploring = (): boolean => leave !== null;

/** Middle of a feature's outline, which is where the ring lands. */
export function middleOf(feature: Pick<MapGeoJSONFeature, 'geometry'>): [number, number] | null {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c: unknown): void => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] !== 'number') { c.forEach(walk); return; }
    box[0] = Math.min(box[0], c[0]); box[1] = Math.min(box[1], c[1]); box[2] = Math.max(box[2], c[0]); box[3] = Math.max(box[3], c[1]);
  };
  if ('coordinates' in feature.geometry) walk(feature.geometry.coordinates);
  return Number.isFinite(box[0]) ? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] : null;
}

/** Turn the mode on or off. Returns whether it is now on. */
export function toggle(ctx: ToolContext): boolean {
  if (leave) leave();
  else leave = enter(ctx);
  ctx.viewChanged();
  return isExploring();
}

function enter(ctx: ToolContext): () => void {
  const { map } = ctx;
  const page = new AbortController();
  const { signal } = page;
  const canvasBox = map.getCanvasContainer();

  // --- the camera -------------------------------------------------------------------------------------------------
  const poseNow = (): Pose => {
    const { lng, lat } = map.getCenter();
    return { ...toMercator(lng, lat), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), ground: map.getCenterElevation() };
  };
  const rig = new Rig(poseNow(), { minZoom: map.getMinZoom(), maxZoom: map.getMaxZoom() });
  const groundAt = (x: number, y: number): number | null => map.queryTerrainElevation(toLngLat(x, y));
  const keys = new Map<string, Partial<Held>>();
  const pads: Partial<Held>[] = [];
  const held = (): Held => {
    const sum = { ...NOTHING_HELD };
    for (const part of [...keys.values(), ...pads]) for (const [axis, v] of Object.entries(part)) sum[axis as keyof Held] += v;
    return sum;
  };
  let gliding = false;
  let fingers = 0;
  let moving = false;
  let last = 0;

  const start = (): void => {
    if (gliding) return;
    // Whatever else is moving the camera ends here, and we go on from where it is.
    map.stop();
    rig.reset(poseNow());
    gliding = true;
    foldCredits();
    last = performance.now();
    map.setTransformCameraUpdate(() => {
      const { x, y, zoom, bearing, pitch, ground } = rig.pose;
      return { center: new LngLat(...toLngLat(x, y)), zoom, bearing, pitch, elevation: ground };
    });
    map.easeTo({
      // Never reached; naming them makes the map tell the compass and the 2D / 3D button about turns and tilts.
      bearing: map.getBearing() + 1, pitch: map.getPitch() + (map.getPitch() > 10 ? -1 : 1), zoom: map.getZoom() + 0.01,
      duration: ENDLESS_MS, essential: true,
      // Asked once a frame, just before the frame's camera: the place to step ours.
      easing: () => {
        const now = performance.now();
        moving = rig.step((now - last) / 1000, held(), groundAt);
        last = now;
        return 0;
      },
    }, OWN_MOVE);
  };
  const onMove = (): void => {
    if (!gliding) return;
    // The edge of the map holds the centre back; the ring stays with it.
    const { x, y } = poseNow();
    if (Math.hypot(x - rig.pose.x, y - rig.pose.y) * 512 * 2 ** rig.pose.zoom > 2) Object.assign(rig.pose, { x, y });
    if (!moving && !fingers) map.stop();
  };
  // Our movement is over: we stopped it, or something else took the camera (a chosen place, the zoom buttons, Esc).
  const onMoveEnd = (e: MapLibreEvent & { explore?: boolean }): void => {
    if (!e.explore || !gliding) return;
    gliding = false;
    map.setTransformCameraUpdate(null);
  };
  map.on('move', onMove);
  map.on('moveend', onMoveEnd);

  // --- the map's own handlers rest ----------------------------------------------------------------------------------
  const rested = HANDLERS.filter((name) => map[name].isEnabled());
  for (const name of rested) map[name].disable();
  const steepest = map.getMaxPitch();
  let easing = 0;
  if (map.getPitch() > TILT_MAX) {
    // The map would cut a steeper view to its new limit in one frame.
    map.easeTo({ pitch: TILT_MAX, duration: 500 });
    easing = window.setTimeout(() => map.setMaxPitch(TILT_MAX), 600);
  } else map.setMaxPitch(TILT_MAX);
  // An edited address: MapLibre reads its bearing only while the handlers above are on, and has written its own
  // address over it by the time we hear of it. The event still has the one that was typed.
  window.addEventListener('hashchange', (e: HashChangeEvent) => {
    const bearing = Number(e.newURL.split('#')[1]?.split('/')[3] ?? 0);
    if (Number.isFinite(bearing)) map.setBearing(bearing);
  }, { signal });

  // --- mouse and fingers --------------------------------------------------------------------------------------------
  const down = new Map<number, { x: number; y: number }>();
  let button = 0;
  let from = { x: 0, y: 0 };
  let dragging = false;
  let dragged = false;
  // The browser ends a drag with a click. The map drops it by where the button went down, which it forgets when a glide
  // starts (`map.stop()` resets its handlers), so here the click is kept from it.
  addEventListener('click', (e) => {
    if (dragged && canvasBox.contains(e.target as Node)) e.stopPropagation();
    dragged = false;
  }, { signal, capture: true });
  const drop = (e: PointerEvent): void => {
    if (!down.delete(e.pointerId)) return;
    fingers = down.size;
    if (fingers) return;
    dragging = false;
    delete map.getContainer().dataset.held;
  };
  canvasBox.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    if (!down.size) {
      button = e.button === 2 || e.ctrlKey ? 2 : 0;
      from = { x: e.clientX, y: e.clientY };
      dragged = false;
    }
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }, { signal });
  canvasBox.addEventListener('pointermove', (e) => {
    const was = down.get(e.pointerId);
    if (!was) return;
    if (!dragging) {
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < CLICK_PX && down.size < 2) return;
      dragging = dragged = true;
      map.getContainer().dataset.held = '';
      canvasBox.setPointerCapture(e.pointerId);
    }
    fingers = down.size;
    const other = [...down].find(([id]) => id !== e.pointerId)?.[1];
    const [dx, dy] = [e.clientX - was.x, e.clientY - was.y];
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
    start();
    if (other) {
      // Two fingers: apart is closer, and the map turns with them.
      const [ax, ay, bx, by] = [was.x - other.x, was.y - other.y, e.clientX - other.x, e.clientY - other.y];
      const [a, b] = [Math.hypot(ax, ay), Math.hypot(bx, by)];
      if (a > 10 && b > 10) rig.zoomBy(Math.log2(b / a));
      rig.turnBy(-Math.atan2(ax * by - ay * bx, ax * bx + ay * by) * (180 / Math.PI), 0);
    } else if (button === 2) rig.slideBy(dx, dy);
    else rig.turnBy(dx * TURN_PER_PX, -dy * TILT_PER_PX);
  }, { signal });
  for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, drop, { signal });
  canvasBox.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
  canvasBox.addEventListener('wheel', (e) => {
    e.preventDefault();
    start();
    // A mouse wheel gives about 100 a notch, or 3 lines; a trackpad pinch comes as Ctrl with small numbers.
    const pixels = e.deltaY * (e.deltaMode === 1 ? 33 : 1);
    rig.zoomBy(-Math.max(-1, Math.min(1, pixels / (e.ctrlKey ? 60 : 300))));
  }, { signal, passive: false });

  // --- keys ---------------------------------------------------------------------------------------------------------
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    const target = e.target as HTMLElement | null;
    const field = target?.closest?.('input, select, textarea') as HTMLInputElement | null;
    // Arrows belong to a slider or a list that has the focus; letters only to a field that takes text.
    const arrow = e.code.startsWith('Arrow');
    if (field && (arrow || !['checkbox', 'range'].includes(field.type))) return;
    if (e.key === '+' || e.key === '=' || e.key === '-') {
      start();
      rig.zoomBy(e.key === '-' ? -1 : 1);
      return;
    }
    const axis = KEYS[e.code];
    if (!axis) return;
    e.preventDefault();
    if (e.repeat) return;
    keys.set(e.code, axis);
    start();
  }, { signal });
  document.addEventListener('keyup', (e) => keys.delete(e.code), { signal });
  // A key let go while another window has the focus is never heard.
  addEventListener('blur', () => { keys.clear(); down.clear(); fingers = 0; dragging = false; }, { signal });

  // --- thumb pads ---------------------------------------------------------------------------------------------------
  const padAt = (id: string, name: string, arrows: string, read: (x: number, y: number) => Partial<Held>): HTMLElement => {
    const pad = document.createElement('div');
    pad.id = id;
    pad.className = 'explore-pad';
    pad.setAttribute('role', 'group');
    pad.setAttribute('aria-label', name);
    pad.innerHTML = `<svg viewBox="0 0 112 112" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${arrows}"/></svg><i></i>`;
    const knob = pad.lastElementChild as HTMLElement;
    const slot = pads.push({}) - 1;
    let finger: number | null = null;
    const set = (e: PointerEvent): void => {
      const box = pad.getBoundingClientRect();
      const [px, py] = [e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2];
      const far = Math.hypot(px, py) || 1;
      const reach = Math.min(far, 34);
      knob.style.transform = `translate(${(px / far) * reach}px, ${(py / far) * reach}px)`;
      // A resting thumb is never quite still; past that, gentle near the middle.
      const strength = Math.max(0, (reach - 4) / 30) ** 1.5;
      pads[slot] = strength ? read((px / far) * strength, (-py / far) * strength) : {};
      start();
    };
    pad.addEventListener('pointerdown', (e) => { e.preventDefault(); finger = e.pointerId; pad.setPointerCapture(finger); set(e); });
    pad.addEventListener('pointermove', (e) => { if (e.pointerId === finger) set(e); });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      pad.addEventListener(type, (e) => {
        if (e.pointerId !== finger) return;
        finger = null;
        pads[slot] = {};
        knob.style.transform = '';
      });
    }
    document.body.append(pad);
    return pad;
  };
  const w = (word: keyof typeof WORDS): string => WORDS[word][getLang()];
  const chevrons = 'M48 20l8-8 8 8M48 92l8 8 8-8M20 48l-8 8 8 8M92 48l8 8-8 8';
  const plusMinus = 'M50 17h12M56 11v12M50 95h12M22 46a14 14 0 0 0-8 12l-4-4m4 4l5-3M90 46a14 14 0 0 1 8 12l4-4m-4 4l-5-3';
  const padMove = padAt('pad-move', w('move'), chevrons, (right, ahead) => ({ right, ahead }));
  const padTurn = padAt('pad-turn', w('turn'), plusMinus, (turn, zoom) => ({ turn, zoom }));

  // --- the ring -----------------------------------------------------------------------------------------------------
  const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  ring.id = 'explore-ring';
  ring.setAttribute('aria-hidden', 'true');
  const draw = (): void => {
    const pitch = (map.getPitch() * Math.PI) / 180;
    const box = map.getContainer();
    const [cx, cy] = [box.clientWidth / 2, box.clientHeight / 2];
    const top = cy - 38 * Math.sin(pitch);
    const shape = `M${cx - 24} ${cy}a24 ${24 * Math.cos(pitch)} 0 1 0 48 0a24 ${24 * Math.cos(pitch)} 0 1 0-48 0M${cx} ${cy}V${top}`;
    ring.innerHTML = `<path class="halo" d="${shape}"/><path class="line" d="${shape}"/><circle class="dot" cx="${cx}" cy="${top}" r="4"/>`;
  };
  map.getContainer().append(ring);
  map.on('pitch', draw);
  map.on('pitchend', draw);
  map.on('resize', draw);
  draw();

  // --- buildings ----------------------------------------------------------------------------------------------------
  let left = false;
  void ctx.tool('info').then((info) => {
    if (left) return;
    info.takeBuildings((building) => {
      const middle = middleOf(building) ?? map.getCenter().toArray();
      map.easeTo({ center: middle, zoom: Math.max(map.getZoom(), BUILDING_ZOOM), duration: 1200 });
      return middle;
    });
  });
  document.documentElement.classList.toggle('exploring', true);

  return () => {
    leave = null;
    left = true;
    map.stop();
    page.abort();
    clearTimeout(easing);
    map.off('move', onMove);
    map.off('moveend', onMoveEnd);
    for (const type of ['pitch', 'pitchend', 'resize'] as const) map.off(type, draw);
    for (const name of rested) map[name].enable();
    map.setMaxPitch(steepest);
    for (const node of [ring, padMove, padTurn]) node.remove();
    delete map.getContainer().dataset.held;
    if (ctx.isLoaded('info')) void ctx.tool('info').then((info) => { if (!leave) info.takeBuildings(null); });
    document.documentElement.classList.toggle('exploring', false);
  };
}
