/**
 * Where the shadow pictures are taken from: the arithmetic of cascaded shadow maps, without a graphics card.
 *
 * A shadow map is a picture of depth taken from the sun. A point is in shadow when something stands nearer to the
 * sun than it does in that picture. One picture over 3 km would have texels of 1.5 m or more, too coarse beside the
 * camera; so the view is cut by distance into slices, and each slice gets a picture of its own: small and sharp near
 * the camera, wide and coarse far away, where a pixel on screen covers more ground anyway.
 */
import { Matrix4, Vector3 } from 'three';

export interface CascadeView {
  eye: readonly [number, number, number];
  /** Metres around the origin -> screen. */
  projection: Matrix4;
  /** The frame origin's place on a fixed grid, metres; see `fitCascades` on why it is needed. */
  anchor: readonly [number, number];
}

export interface Cascade {
  /** Metres around the origin -> the picture, -1 to 1 on each axis. */
  matrix: Matrix4;
  /** Ground metres covered by one texel. */
  texel: number;
}

export interface CascadeOptions {
  count: number;
  /** Texels along one side of each picture. */
  size: number;
  /** No shadows further than this from the camera, metres. */
  far: number;
  /** The heights shadows can fall on or come from. */
  low: number;
  high: number;
}

/** The four rays through the corners of the screen, and the direction the camera looks. */
function cornerRays(view: CascadeView): { rays: Vector3[]; forward: Vector3 } {
  const inverse = view.projection.clone().invert();
  const eye = new Vector3(...view.eye);
  const through = (x: number, y: number): Vector3 => new Vector3(x, y, 0.5).applyMatrix4(inverse).sub(eye).normalize();
  const rays = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => through(x, y));
  const forward = through(0, 0);
  // Depth is measured along `forward`, so scale each ray to advance one metre of depth per unit.
  for (const ray of rays) ray.divideScalar(ray.dot(forward));
  return { rays, forward };
}

/**
 * The stretch of depth that can hold anything: from where the view first meets the layer of air the city stands in,
 * to where every line of sight has reached the ground. A camera 900 m up would otherwise spend its sharpest picture on air.
 */
export function depthRange(view: CascadeView, options: CascadeOptions): [near: number, far: number] {
  const { rays } = cornerRays(view);
  let near = Infinity;
  let far = 0;
  for (const ray of rays) {
    const down = -ray.z;
    near = Math.min(near, view.eye[2] <= options.high ? 1 : down > 0 ? (view.eye[2] - options.high) / down : Infinity);
    far = Math.max(far, down > 1e-4 ? (view.eye[2] - options.low) / down : Infinity);
  }
  far = Math.min(options.far, far);
  return near < far ? [Math.max(1, near), far] : [1, options.far];
}

/** Ends of the slices. Halfway between equal steps, which waste the near slices, and equal ratios, which starve the far ones. */
export function splitDepths(near: number, far: number, count: number, blend = 0.6): number[] {
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count;
    return blend * near * (far / near) ** t + (1 - blend) * (near + (far - near) * t);
  });
}

/**
 * One picture for each slice of the view.
 *
 * Two things keep shadow edges from crawling while the camera moves. Each picture covers the sphere round its slice,
 * so its size does not change as the camera turns. And its position moves in whole texels on a grid that is fixed to
 * the ground: `anchor` says where on that grid this frame's origin lies, because the origin itself moves with the map.
 *
 * @param sun  unit vector towards the sun
 */
export function fitCascades(view: CascadeView, sun: Vector3, options: CascadeOptions): Cascade[] {
  const { rays } = cornerRays(view);
  const eye = new Vector3(...view.eye);
  const splits = splitDepths(...depthRange(view, options), options.count);

  // The sun's own axes: `right` and `up` across the picture, `sun` out of it.
  const right = new Vector3(0, 0, 1).cross(sun);
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
  right.normalize();
  const up = new Vector3().crossVectors(sun, right);
  const anchor = new Vector3(view.anchor[0], view.anchor[1], 0);

  return Array.from({ length: options.count }, (_, i) => {
    const corners = [splits[i], splits[i + 1]].flatMap((d) => rays.map((ray) => eye.clone().addScaledVector(ray, d)));
    const centre = corners.reduce((s, c) => s.add(c), new Vector3()).divideScalar(corners.length);
    // Rounded up to a step, so a small change of the slice does not change every texel's size.
    const reach = Math.max(...corners.map((c) => c.distanceTo(centre)));
    const step = 2 ** Math.floor(Math.log2(reach)) / 8;
    const radius = Math.ceil(reach / step) * step;
    const texel = (2 * radius) / options.size;
    const snap = (axis: Vector3): number => Math.round((centre.dot(axis) + anchor.dot(axis)) / texel) * texel - anchor.dot(axis);
    const cx = snap(right);
    const cy = snap(up);
    const cz = centre.dot(sun);
    // Depth runs from -1 on the sun's side to 1 on the far side. Whatever stands even nearer to the sun is pressed
    // flat onto the near side by the vertex shader: it still casts its shadow, and the range stays small and precise.
    const depth = radius + 300;
    const matrix = new Matrix4().set(
      right.x / radius, right.y / radius, right.z / radius, -cx / radius,
      up.x / radius, up.y / radius, up.z / radius, -cy / radius,
      -sun.x / depth, -sun.y / depth, -sun.z / depth, cz / depth,
      0, 0, 0, 1,
    );
    return { matrix, texel };
  });
}

const point = new Vector3();
/** Whether a box can throw a shadow into a picture: it overlaps it as seen from the sun, and is not all behind it. */
export function castsInto(matrix: Matrix4, min: readonly number[], max: readonly number[]): boolean {
  let [left, bottom, right, top, nearest] = [Infinity, Infinity, -Infinity, -Infinity, Infinity];
  for (let i = 0; i < 8; i++) {
    point.set(i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]).applyMatrix4(matrix);
    left = Math.min(left, point.x); right = Math.max(right, point.x);
    bottom = Math.min(bottom, point.y); top = Math.max(top, point.y);
    nearest = Math.min(nearest, point.z);
  }
  return left <= 1 && right >= -1 && bottom <= 1 && top >= -1 && nearest <= 1;
}
