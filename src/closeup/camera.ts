/**
 * From MapLibre's camera to one in metres.
 *
 * MapLibre hands a custom layer one matrix, from Mercator units (0 to 1 across the world, y down) to the screen.
 * Multiplied by "metres around an origin -> Mercator", computed here in 64-bit numbers, it takes small metres
 * straight to the screen, and the large numbers cancel before the card sees them.
 */
import { Box3, Frustum, Matrix4, Vector3, Vector4 } from 'three';
import type { View } from './cover';

const EARTH_CIRCUMFERENCE = 2 * Math.PI * 6378137;
export const mercatorX = (lng: number): number => (lng + 180) / 360;
export const mercatorY = (lat: number): number => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;

export class MetreCamera implements View {
  readonly origin = { x: 0, y: 0 };
  metres = 1;
  /** Metres around the origin -> screen. */
  readonly projection = new Matrix4();
  readonly eye: [number, number, number] = [0, 0, 0];
  readonly frustum = new Frustum();
  private readonly box = new Box3();
  private groundLow = 0;

  /** @param margin  metres added round a box in `sees`, so tiles just off screen load before they are needed */
  constructor(private readonly margin = 300) {}

  update(mainMatrix: ArrayLike<number>, centre: { lng: number; lat: number }, ground: number): void {
    this.origin.x = mercatorX(centre.lng);
    this.origin.y = mercatorY(centre.lat);
    this.metres = EARTH_CIRCUMFERENCE * Math.cos((centre.lat * Math.PI) / 180);
    const s = 1 / this.metres;
    this.projection.fromArray(Array.from(mainMatrix)).multiply(new Matrix4().set(s, 0, 0, this.origin.x, 0, -s, 0, this.origin.y, 0, 0, s, 0, 0, 0, 0, 1));
    // The eye is the one point every line of sight runs through: it projects to x = y = w = 0.
    const e = new Vector4(0, 0, 1, 0).applyMatrix4(this.projection.clone().invert());
    this.eye[0] = e.x / e.w;
    this.eye[1] = e.y / e.w;
    this.eye[2] = e.z / e.w;
    this.frustum.setFromProjectionMatrix(this.projection);
    this.groundLow = ground;
  }

  sees(west: number, south: number, east: number, north: number, top = 250, margin = this.margin): boolean {
    this.box.min.set(west - margin, south - margin, this.groundLow - 200);
    this.box.max.set(east + margin, north + margin, this.groundLow + 200 + top);
    return this.frustum.intersectsBox(this.box);
  }

  eyeVector(out: Vector3): Vector3 {
    return out.set(...this.eye);
  }
}
