/**
 * Moving water: light streaks that run down given lines, drawn over the terrain.
 *
 * Not a line layer with stepped dashes. MapLibre lays a line's tiles out again for every new dash pattern and then
 * redraws every layer that lies on the terrain; this only repaints. Each vertex takes the ground's height from the
 * terrain MapLibre holds, read again when the camera has moved on or finer terrain has arrived.
 */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl';
import { clipTo, flowPoints } from './streams-core';

type Position = [number, number];
const VERTEX = `#version 300 es
uniform mat4 u_matrix; uniform vec2 u_pixel; uniform float u_width; uniform float u_lift;
in vec3 a_at; in vec2 a_ahead; in vec2 a_along; out float v_along; out float v_side;
void main() {
  vec4 here = u_matrix * vec4(a_at, 1.0);
  vec4 there = u_matrix * vec4(a_at.xy + a_ahead, a_at.z, 1.0);
  vec2 way = (there.xy / max(there.w, 1e-6) - here.xy / max(here.w, 1e-6)) / u_pixel;
  vec2 across = length(way) > 0.0 ? normalize(vec2(-way.y, way.x)) : vec2(0.0);
  // Its depth is that of a point a little above the ground, or the terrain's own facets would cut it up.
  vec4 above = u_matrix * vec4(a_at.xy, a_at.z + u_lift, 1.0);
  gl_Position = vec4(here.xy + across * a_along.y * u_width * u_pixel * here.w, above.z / above.w * here.w, here.w);
  v_along = a_along.x; v_side = a_along.y;
}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform float u_time; in float v_along; in float v_side; out vec4 colour;
void main() {
  // Along the way 0 to 1 per streak: a tail that brightens to its head, then a gap. The head is the downstream end.
  float p = fract(v_along - u_time);
  float a = smoothstep(0.0, 0.6, p) * (1.0 - smoothstep(0.6, 0.8, p)) * (1.0 - smoothstep(0.4, 1.0, abs(v_side))) * 0.8;
  colour = vec4(a);
}`;

/** Metres of one screen pixel in the middle of the map. */
const metresPerPixel = (map: MlMap): number => (40_075_016.686 * Math.cos((map.getCenter().lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
/** Streaks a second pass a point. */
const PACE = 0.55;
/** Time between two repaints while the camera rests; when it moves, the map repaints anyway. */
const FRAME_MS = 33;
/** Under this zoom a river is a hair and its streaks would be noise. */
const MIN_ZOOM = 8.5;

export class FlowLayer implements CustomLayerInterface {
  readonly id = 'streams-flow';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;
  private map!: MlMap;
  private program: WebGLProgram | null = null;
  private buffer: WebGLBuffer | null = null;
  private array: WebGLVertexArrayObject | null = null;
  private runs: [first: number, count: number][] = [];
  private lines: { line: Position[]; from: number }[] = [];
  private origin: [number, number] = [0, 0];
  private stale = true;
  private builtAt = { time: -Infinity, zoom: 0, lng: 0, lat: 0, span: 0 };
  private time = 0;
  private last = 0;
  private timer = 0;
  private running = false;

  /** The lines water runs down, each upstream to downstream; `from`: metres before its start, so that parts of one way join up. */
  setLines(lines: { line: Position[]; from: number }[]): void {
    this.lines = lines;
    this.stale = true;
    this.map?.triggerRepaint();
  }

  setRunning(running: boolean): void {
    this.running = running;
    this.last = 0;
    this.map?.triggerRepaint();
  }

  /** Finer terrain arrives after the camera has stopped. */
  private readonly refresh = (e: { sourceId?: string; tile?: unknown }): void => {
    if (e.sourceId === 'dem-terrain' && e.tile) this.stale = true;
  };
  /** The relief slider stretches the ground. */
  private readonly stretch = (): void => { this.stale = true; };
  private readonly wake = (): void => { if (!document.hidden) this.map.triggerRepaint(); };

  onAdd(map: MlMap, gl: WebGL2RenderingContext): void {
    this.map = map;
    const shader = (type: number, source: string): WebGLShader => {
      const made = gl.createShader(type)!;
      gl.shaderSource(made, source);
      gl.compileShader(made);
      return made;
    };
    const program = gl.createProgram()!;
    for (const part of [shader(gl.VERTEX_SHADER, VERTEX), shader(gl.FRAGMENT_SHADER, FRAGMENT)]) {
      gl.attachShader(program, part);
      gl.deleteShader(part);
    }
    ['a_at', 'a_ahead', 'a_along'].forEach((name, i) => gl.bindAttribLocation(program, i, name));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`moving water: ${gl.getProgramInfoLog(program)}`);
    this.program = program;
    this.buffer = gl.createBuffer();
    this.array = gl.createVertexArray();
    gl.bindVertexArray(this.array);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    [3, 2, 2].forEach((size, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, 28, [0, 12, 20][i]);
    });
    gl.bindVertexArray(null);
    map.on('data', this.refresh as never);
    map.on('terrain', this.stretch);
    document.addEventListener('visibilitychange', this.wake);
  }

  onRemove(map: MlMap, gl: WebGL2RenderingContext): void {
    clearTimeout(this.timer);
    map.off('data', this.refresh as never);
    map.off('terrain', this.stretch);
    document.removeEventListener('visibilitychange', this.wake);
    gl.deleteProgram(this.program);
    gl.deleteBuffer(this.buffer);
    gl.deleteVertexArray(this.array);
  }

  /** Whether the vertices no longer serve the view. Looked at once a frame, and acted on at most three times a second. */
  private outOfDate(now: number): boolean {
    if (now - this.builtAt.time < 300) return false;
    const { lng, lat } = this.map.getCenter(), { builtAt } = this;
    return this.stale || Math.abs(this.map.getZoom() - builtAt.zoom) > 0.6 || Math.hypot(lng - builtAt.lng, lat - builtAt.lat) > builtAt.span / 3;
  }

  private build(gl: WebGL2RenderingContext, now: number): void {
    const { map } = this;
    const bounds = map.getBounds(), centre = map.getCenter();
    const west = bounds.getWest(), east = bounds.getEast(), south = bounds.getSouth(), north = bounds.getNorth();
    const span = Math.max(east - west, north - south);
    const box: [number, number, number, number] = [west - span / 2, south - span / 2, east + span / 2, north + span / 2];
    const px = metresPerPixel(map);
    // Streak length in metres, in steps of two, so that it holds still while the zoom changes a little.
    const period = 2 ** Math.round(Math.log2(px * 44));
    this.origin = [(centre.lng + 180) / 360, 0.5 - Math.asinh(Math.tan((centre.lat * Math.PI) / 180)) / (2 * Math.PI)];
    const out: number[] = [];
    this.runs = [];
    if (map.getZoom() >= MIN_ZOOM) {
      for (const { line, from } of this.lines) {
        for (const part of clipTo(flowPoints(line, px * 4, from), box)) {
          this.runs.push([out.length / 7, part.length * 2]);
          // Whole streaks are taken off the distance: 32-bit numbers would blur it far down a long river.
          const whole = Math.floor(part[0].along / period);
          part.forEach((p, i) => {
            const a = part[Math.max(0, i - 1)], b = part[Math.min(part.length - 1, i + 1)];
            const ground = map.queryTerrainElevation([p.lng, p.lat]) ?? 0;
            const z = ground / (40_075_016.686 * Math.cos((p.lat * Math.PI) / 180));
            for (const side of [-1, 1]) out.push(p.x - this.origin[0], p.y - this.origin[1], z, (b.x - a.x) / 2, (b.y - a.y) / 2, p.along / period - whole, side);
          });
        }
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.DYNAMIC_DRAW);
    this.stale = false;
    this.builtAt = { time: now, zoom: map.getZoom(), lng: centre.lng, lat: centre.lat, span };
  }

  render(context: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    const gl = context as WebGL2RenderingContext;
    const now = performance.now();
    if (this.running && this.last) this.time = (this.time + (Math.min(100, now - this.last) / 1000) * PACE) % 1;
    this.last = now;
    if (this.outOfDate(now)) this.build(gl, now);
    if (this.runs.length && this.program) {
      const m = args.defaultProjectionData.mainMatrix as ArrayLike<number>;
      const [x, y] = this.origin;
      const matrix = Float32Array.from({ length: 16 }, (_, i) => (i < 12 ? m[i] : m[i - 12] * x + m[i - 8] * y + m[i]));
      const at = (name: string): WebGLUniformLocation | null => gl.getUniformLocation(this.program!, name);
      const canvas = this.map.getCanvas();
      gl.useProgram(this.program);
      gl.uniformMatrix4fv(at('u_matrix'), false, matrix);
      gl.uniform2f(at('u_pixel'), 2 / canvas.clientWidth, 2 / canvas.clientHeight);
      gl.uniform1f(at('u_width'), Math.max(1.4, Math.min(4, (this.map.getZoom() - 6) * 0.42)));
      gl.uniform1f(at('u_lift'), (metresPerPixel(this.map) * 8) / 40_075_016.686);
      gl.uniform1f(at('u_time'), this.time);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(this.array);
      for (const [first, count] of this.runs) gl.drawArrays(gl.TRIANGLE_STRIP, first, count);
      gl.bindVertexArray(null);
      gl.depthMask(true);
    }
    // Nothing to move, nothing to redraw: a view with no river in it rests like any other.
    const more = this.stale || (this.running && this.runs.length > 0);
    clearTimeout(this.timer);
    if (more && !document.hidden) this.timer = window.setTimeout(() => this.map.triggerRepaint(), this.stale ? 300 : FRAME_MS);
  }
}
