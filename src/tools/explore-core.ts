/**
 * Explore mode's camera, without the map: a point on the ground (the ring) that is always the view's centre, and a
 * camera that turns, tilts and zooms around it. Pure arithmetic, stepped once per frame, so it is tested on its own.
 *
 * Positions are Web Mercator world units, 0 to 1 across the earth, y southwards. A CSS pixel at the view's centre is
 * 1 / (512 * 2^zoom) of them, so a speed in pixels a second looks the same at every zoom.
 */

/** The steepest tilt here, degrees. Over central Tel Aviv 72 draws twice the triangles of 60; the map's 80 draws 2.6 times. */
export const TILT_MAX = 72;
/** Full speed of the ring, CSS pixels a second at the view's centre. */
export const GLIDE_PX = 340;
/** Seconds from rest to full speed, and from full speed to rest. */
export const START_S = 0.7;
export const STOP_S = 1;
/** Full speeds of the turn keys and pads, a second: degrees, degrees, zoom levels. */
const TURN = 70;
const TILT = 32;
const ZOOM = 1.3;
/** Turning reaches full speed faster than the ring: a camera that keeps turning after the key is up feels loose. */
const TURN_START_S = 0.25;
const TURN_STOP_S = 0.35;
/** A drag or a wheel notch is followed with this lag, seconds: enough to take the steps out of it. */
const FOLLOW_S = 0.07;
/** The ground height follows the terrain with this lag, seconds. */
const GROUND_S = 0.35;
/** After a stall (a hidden tab, a slow frame) the camera takes one step of this many seconds, not a leap. */
const MAX_STEP_S = 0.1;

export interface Pose {
  x: number;
  y: number;
  zoom: number;
  bearing: number;
  pitch: number;
  /** Height the camera takes for the ground at the ring, metres as drawn (exaggerated). */
  ground: number;
}
/** What is held down, each from -1 to 1. */
export interface Held {
  /** Ring: to the right of the screen, and away from the viewer. */
  right: number;
  ahead: number;
  /** Clockwise, steeper, closer. */
  turn: number;
  tilt: number;
  zoom: number;
}
export const NOTHING_HELD: Readonly<Held> = { right: 0, ahead: 0, turn: 0, tilt: 0, zoom: 0 };
export interface Limits { minZoom: number; maxZoom: number }

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const RAD = Math.PI / 180;
/** Move `from` towards `to` by at most `by`. */
const towards = (from: number, to: number, by: number): number => (Math.abs(to - from) <= by ? to : from + Math.sign(to - from) * by);

export const toMercator = (lng: number, lat: number): { x: number; y: number } => ({
  x: (lng + 180) / 360,
  y: (1 - Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)) / Math.PI) / 2,
});
export const toLngLat = (x: number, y: number): [lng: number, lat: number] => [x * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD];

export class Rig {
  pose: Pose;
  /** Share of full speed, right and ahead on the screen. */
  private glide = { right: 0, ahead: 0 };
  private spin = { turn: 0, tilt: 0, zoom: 0 };
  /** What drags, wheel and pinch have asked for and the camera has not reached yet. */
  private owed = { x: 0, y: 0, bearing: 0, pitch: 0, zoom: 0 };
  private climb = 0;
  private limits: Limits;

  constructor(pose: Pose, limits: Limits) {
    this.pose = { ...pose };
    this.limits = limits;
  }

  /** Start again from a camera something else has moved, at rest. */
  reset(pose: Pose): void {
    this.pose = { ...pose };
    this.glide = { right: 0, ahead: 0 };
    this.spin = { turn: 0, tilt: 0, zoom: 0 };
    this.owed = { x: 0, y: 0, bearing: 0, pitch: 0, zoom: 0 };
    this.climb = 0;
  }

  /** A drag that turns: degrees. */
  turnBy(bearing: number, pitch: number): void {
    this.owed.bearing += bearing;
    this.owed.pitch = clamp(this.pose.pitch + this.owed.pitch + pitch, 0, TILT_MAX) - this.pose.pitch;
  }

  zoomBy(levels: number): void {
    this.owed.zoom = clamp(this.pose.zoom + this.owed.zoom + levels, this.limits.minZoom, this.limits.maxZoom) - this.pose.zoom;
  }

  /** A drag that slides the ground by this many CSS pixels, as if held at the ring. */
  slideBy(dx: number, dy: number): void {
    const px = 1 / (512 * 2 ** this.pose.zoom);
    // Ground seen at a slant is squeezed on the screen, so the same pixels are more of it.
    this.move(this.owed, -dx * px, (dy * px) / Math.cos(this.pose.pitch * RAD));
  }

  /** Add a step in screen directions to a position. */
  private move(to: { x: number; y: number }, right: number, ahead: number): void {
    const [sin, cos] = [Math.sin(this.pose.bearing * RAD), Math.cos(this.pose.bearing * RAD)];
    to.x += right * cos + ahead * sin;
    to.y += right * sin - ahead * cos;
  }

  /**
   * One frame.
   * @param groundAt  terrain height as drawn at a position, or null while it is not known
   * @returns whether the camera is still moving
   */
  step(seconds: number, held: Held, groundAt: (x: number, y: number) => number | null): boolean {
    const dt = clamp(seconds, 0, MAX_STEP_S);
    const { pose, glide, spin, owed } = this;

    // The ring's speed changes by a fixed amount a second. Diagonals are no faster than straight ahead.
    const reach = Math.max(1, Math.hypot(held.right, held.ahead));
    const [wantRight, wantAhead] = [held.right / reach, held.ahead / reach];
    const [dr, da] = [wantRight - glide.right, wantAhead - glide.ahead];
    const gap = Math.hypot(dr, da);
    const change = dt / (wantRight || wantAhead ? START_S : STOP_S);
    const share = gap <= change ? 1 : change / gap;
    const before = { ...glide };
    glide.right += dr * share;
    glide.ahead += da * share;

    for (const axis of ['turn', 'tilt', 'zoom'] as const) spin[axis] = towards(spin[axis], held[axis], dt / (held[axis] ? TURN_START_S : TURN_STOP_S));

    const follow = 1 - Math.exp(-dt / FOLLOW_S);
    const take = (key: keyof typeof owed): number => {
      const part = owed[key] * follow;
      owed[key] -= part;
      return part;
    };
    pose.bearing += spin.turn * TURN * dt + take('bearing');
    pose.pitch = clamp(pose.pitch + spin.tilt * TILT * dt + take('pitch'), 0, TILT_MAX);
    pose.zoom = clamp(pose.zoom + spin.zoom * ZOOM * dt + take('zoom'), this.limits.minZoom, this.limits.maxZoom);
    const speed = GLIDE_PX / (512 * 2 ** pose.zoom);
    this.move(pose, ((before.right + glide.right) / 2) * speed * dt, ((before.ahead + glide.ahead) / 2) * speed * dt);
    pose.x += take('x');
    pose.y += take('y');

    // The ground: a spring that never swings past, so its speed has no steps even where the terrain does. It aims at
    // where the ring will be by the time the spring catches up, which cancels its lag on an even slope.
    const ahead = { x: pose.x, y: pose.y };
    this.move(ahead, glide.right * speed * 2 * GROUND_S, glide.ahead * speed * 2 * GROUND_S);
    const aim = groundAt(ahead.x, ahead.y);
    if (aim !== null) {
      const off = pose.ground - aim;
      const pull = (this.climb + off / GROUND_S) * dt;
      const fade = Math.exp(-dt / GROUND_S);
      this.climb = (this.climb - pull / GROUND_S) * fade;
      pose.ground = aim + (off + pull) * fade;
    }

    const pixel = 1 / (512 * 2 ** pose.zoom);
    const settled = !Object.values(held).some(Boolean) && !glide.right && !glide.ahead && !spin.turn && !spin.tilt && !spin.zoom
      && Math.hypot(owed.x, owed.y) < pixel / 4 && Math.abs(owed.bearing) < 0.02 && Math.abs(owed.pitch) < 0.02 && Math.abs(owed.zoom) < 0.001
      && (aim === null || (Math.abs(pose.ground - aim) < 0.2 && Math.abs(this.climb) < 0.5));
    return !settled;
  }
}
