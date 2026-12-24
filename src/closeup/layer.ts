/**
 * The close-up buildings: a MapLibre custom layer drawn by three.js into the map's own canvas.
 *
 * MapLibre calls `prerender` before it draws a frame and `render` at this layer's place among the others. Both
 * libraries use one WebGL context, so there is one colour buffer and one depth buffer: a pixel of ours is kept only
 * where it is nearer than the hill or the block MapLibre has drawn there, and the other way round. A WebGL context
 * is one long list of settings, and each library believes it knows them; so three.js is told to forget its copy
 * before it draws, and MapLibre does the same after we return.
 */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl';
import {
  BufferAttribute, BufferGeometry, Camera, DoubleSide, ExternalTexture, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry, type IUniform,
  Matrix4, Mesh, RawShaderMaterial, Scene, Vector2, Vector3, Vector4, WebGLRenderer,
} from 'three';
import { MetreCamera } from './camera';
import { coverTiles, DETAIL_ZOOM, tileArea, tileBox, type TileId } from './cover';
import type { CellMesh } from './mesh';
import { ROOF_FRAGMENT, ROOF_VERTEX, WALL_FRAGMENT, WALL_VERTEX } from './shaders';
import { type LoadTile, TileStore } from './tiles';

export interface CloseupOptions {
  load: LoadTile;
  ramp: [number, string][];
  unknownColour: string;
  defaultHeight: number;
  metresPerFloor: number;
  /** Called when the tier starts or stops standing in for the plain extrusions. */
  onReady(ready: boolean): void;
}

export const REACH = { detail: 3000, backdrop: 11000 };
const HAZE = { start: 4500, end: 10500 };
const PARAPET_M = 0.9;
const GROUND_TEXELS = 1024;
const TILE_UNITS = 4096;
/** The elevation source the map's terrain is made of (style.ts). */
const TERRAIN_SOURCE = 'dem-terrain';

interface Cell { tile: TileId; mesh: CellMesh; walls: Mesh; roofs: Mesh }

/** `#rrggbb` as linear light, which is what adding and multiplying light needs; sRGB values are not proportional to it. */
export function linear(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
}

export class CloseupLayer implements CustomLayerInterface {
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;
  /** Off while the camera is too high or the buildings are switched off: nothing is drawn or kept. */
  active = false;

  private map!: MlMap;
  private renderer: WebGLRenderer | null = null;
  private store: TileStore<Cell> | null = null;
  private readonly scene = new Scene();
  private readonly view = new MetreCamera();
  private readonly camera = new Camera();
  private groundTexture: WebGLTexture | null = null;
  private groundBounds: [number, number, number, number] = [0, 0, 0, 0];
  private groundStale = true;
  private groundAge = 0;
  private shown: Cell[] = [];
  private shownTiles: TileId[] = [];
  private ready = false;
  private complete = false;
  private readonly uniforms: Record<string, IUniform>;
  private readonly wallMaterials: Record<'detail' | 'backdrop', RawShaderMaterial>;
  private readonly roofMaterials: Record<'detail' | 'backdrop', RawShaderMaterial>;
  /** The one rectangle every wall is an instance of. */
  private readonly corner = new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2);
  private readonly quad = new BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1);

  constructor(readonly id: string, private readonly options: CloseupOptions) {
    this.scene.matrixWorldAutoUpdate = false;
    this.uniforms = {
      uGround: { value: null }, uGroundBox: { value: new Vector4() }, uGroundDefault: { value: 0 },
      uRamp: { value: options.ramp.map(([h, c]) => new Vector4(h, ...linear(c))) }, uUnknown: { value: new Vector3(...linear(options.unknownColour)) },
      uEye: { value: new Vector3() }, uSun: { value: new Vector3(0, 0, 1) }, uSunColour: { value: new Vector3(1.1, 1.02, 0.88) },
      uSkyColour: { value: new Vector3(0.3, 0.35, 0.43) }, uBounce: { value: new Vector3(0.2, 0.18, 0.15) },
      uHaze: { value: new Vector3(...linear('#efeae0')) }, uHazeRange: { value: new Vector2(HAZE.start, HAZE.end) },
      uFloorHeight: { value: options.metresPerFloor },
    };
    const material = (vertexShader: string, fragmentShader: string, parapet: number): RawShaderMaterial => new RawShaderMaterial({
      glslVersion: GLSL3, vertexShader, fragmentShader, side: DoubleSide,
      defines: { RAMP_STOPS: options.ramp.length },
      // The uniform objects themselves are shared, so a value set once reaches every program.
      uniforms: { ...this.uniforms, uParapet: { value: parapet } },
    });
    this.wallMaterials = { detail: material(WALL_VERTEX, WALL_FRAGMENT, PARAPET_M), backdrop: material(WALL_VERTEX, WALL_FRAGMENT, 0) };
    this.roofMaterials = { detail: material(ROOF_VERTEX, ROOF_FRAGMENT, PARAPET_M), backdrop: material(ROOF_VERTEX, ROOF_FRAGMENT, 0) };
  }

  onAdd(map: MlMap, gl: WebGL2RenderingContext): void {
    this.map = map;
    // Heights are drawn into a texture of 32-bit floats, which a few old phones cannot do. They keep the plain layer.
    if (!gl.getExtension('EXT_color_buffer_float')) return;
    this.renderer = new WebGLRenderer({ canvas: map.getCanvas(), context: gl });
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;
    this.groundTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.groundTexture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, GROUND_TEXELS, GROUND_TEXELS);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    this.uniforms.uGround.value = new ExternalTexture(this.groundTexture);
    map.on('terrain', this.staleGround);
    map.on('sourcedata', this.staleGroundData);
    map.on('moveend', this.onMoveEnd);
    const { defaultHeight, metresPerFloor } = this.options;
    this.store = new TileStore<Cell>(this.options.load, { defaultHeight, metresPerFloor }, (m, t) => this.makeCell(m, t), (c) => this.dropCell(c), () => map.triggerRepaint());
  }

  onRemove(map: MlMap, gl: WebGL2RenderingContext): void {
    map.off('terrain', this.staleGround);
    map.off('sourcedata', this.staleGroundData);
    map.off('moveend', this.onMoveEnd);
    this.store?.destroy();
    gl.deleteTexture(this.groundTexture);
    for (const m of [...Object.values(this.wallMaterials), ...Object.values(this.roofMaterials)]) m.dispose();
    // Not renderer.dispose alone: the context belongs to the map and must stay alive.
    this.renderer?.dispose();
    this.renderer = null;
  }

  /** Works out what to draw, and has MapLibre draw the ground heights our buildings stand on. */
  prerender(gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    if (!this.renderer || !this.store) return;
    if (!this.active) {
      if (this.store.counts.held) this.store.clear();
      this.shown = [];
      this.shownTiles = [];
      this.setReady(false);
      return;
    }
    const centre = this.map.getCenter();
    const ground = this.map.queryTerrainElevation(centre) ?? 0;
    this.view.update(args.defaultProjectionData.mainMatrix as ArrayLike<number>, centre, ground);

    const wanted = coverTiles(this.view, REACH, this.store.isDetailed);
    const { show, complete } = this.store.want(wanted);
    this.complete = complete;
    this.shownTiles = show.map((e) => e.tile);
    this.shown = show.flatMap((e) => e.drawn ?? []);
    if (complete) this.setReady(true);

    this.drawGround(gl, args);
    this.uniforms.uGroundDefault.value = ground;
    this.view.eyeVector(this.uniforms.uEye.value as Vector3);
    this.readLight();
    this.place();
  }

  /**
   * Refresh the picture of ground heights. It redraws every terrain tile in view, so not each frame: when terrain
   * has loaded or changed, when the camera has gone some way, now and then on the move (MapLibre swaps coarse
   * terrain for fine as the camera comes closer), and once when it stops.
   */
  private drawGround(gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    const { origin, metres, eye } = this.view;
    const half = REACH.backdrop / metres;
    // The square is centred half way between the camera and what it looks at.
    const [cx, cy] = [origin.x + eye[0] / 2 / metres, origin.y - eye[1] / 2 / metres];
    const [minX, minY, maxX, maxY] = this.groundBounds;
    const drift = Math.hypot((minX + maxX) / 2 - cx, (minY + maxY) / 2 - cy) * metres;
    if (this.groundStale || drift > 800 || ++this.groundAge > 15) {
      this.groundStale = false;
      this.groundAge = 0;
      this.groundBounds = [cx - half, cy - half, cx + half, cy + half];
      if (args.renderTerrainHeightMap && this.groundTexture) {
        args.renderTerrainHeightMap({ texture: this.groundTexture, width: GROUND_TEXELS, height: GROUND_TEXELS, bounds: this.groundBounds });
      }
    }
    const [west, north, east, south] = this.groundBounds;
    (this.uniforms.uGroundBox.value as Vector4).set(
      (west - origin.x) * metres, (origin.y - south) * metres, 1 / ((east - west) * metres), 1 / ((south - north) * metres),
    );
  }

  /** The ground may have changed: draw its heights again on the next frame. */
  private readonly staleGround = (): void => { this.groundStale = true; };
  private readonly staleGroundData = (e: { sourceId?: string }): void => { if (e.sourceId === TERRAIN_SOURCE) this.groundStale = true; };
  private readonly onMoveEnd = (): void => {
    if (!this.active) return;
    this.groundStale = true;
    this.map.triggerRepaint();
  };

  render(gl: WebGL2RenderingContext): void {
    if (!this.renderer || !this.active || !this.ready) return;
    const renderer = this.renderer;
    renderer.resetState();
    renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    this.camera.projectionMatrix.copy(this.view.projection);
    this.camera.projectionMatrixInverse.copy(this.view.projection).invert();
    renderer.info.reset();
    renderer.render(this.scene, this.camera);
    // Leave no vertex array bound: MapLibre would write its index buffers into ours.
    renderer.resetState();
  }

  /** True once the view is drawn with everything it wants, or there is nothing for this layer to do. */
  settled = (): boolean => !this.renderer || !this.active || (this.ready && this.complete);

  stats = () => {
    const detailed = this.shownTiles.filter((t) => t.z === DETAIL_ZOOM);
    return {
      active: this.active, ready: this.ready, complete: this.complete,
      detailedTiles: detailed.length, detailedKm2: Math.round(detailed.reduce((s, t) => s + tileArea(t), 0) / 1e5) / 10,
      backdropTiles: this.shownTiles.length - detailed.length, tilesHeld: this.store?.counts.held ?? 0,
      buildings: this.shown.reduce((s, c) => s + c.mesh.buildings, 0),
      drawCalls: this.renderer?.info.render.calls ?? 0, triangles: this.renderer?.info.render.triangles ?? 0,
    };
  };

  private setReady(ready: boolean): void {
    if (ready === this.ready) return;
    this.ready = ready;
    this.options.onReady(ready);
  }

  /** The sun is wherever the map's light is, so the sun slider moves both (tools/sun-tool.ts). */
  private readLight(): void {
    const position = (this.map.getLight()?.position ?? [1.3, 315, 45]) as [number, number, number];
    const azimuth = (position[1] * Math.PI) / 180;
    const fromZenith = (position[2] * Math.PI) / 180;
    (this.uniforms.uSun.value as Vector3).set(Math.sin(azimuth) * Math.sin(fromZenith), Math.cos(azimuth) * Math.sin(fromZenith), Math.cos(fromZenith));
  }

  /** Put every shown cell where it belongs around this frame's origin, and hide those out of view. */
  private place(): void {
    this.scene.clear();
    for (const cell of this.shown) {
      const [west, south, east, north] = tileBox(cell.tile, this.view);
      const unit = (east - west) / TILE_UNITS;
      const [minX, minY, maxX, maxY] = cell.mesh.bounds;
      if (!this.view.sees(west + minX * unit, north - maxY * unit, west + maxX * unit, north - minY * unit, cell.mesh.maxTop / 10, 0)) continue;
      // Tile units run down (south), metres run up (north): hence the minus.
      const matrix = new Matrix4().set(unit, 0, 0, west, 0, -unit, 0, north, 0, 0, 1, 0, 0, 0, 0, 1);
      for (const mesh of [cell.walls, cell.roofs]) {
        mesh.matrixWorld.copy(matrix);
        this.scene.add(mesh);
      }
    }
  }

  private makeCell(mesh: CellMesh, tile: TileId): Cell {
    const level = tile.z === DETAIL_ZOOM ? 'detail' : 'backdrop';
    const walls = new InstancedBufferGeometry();
    walls.setAttribute('corner', this.corner);
    walls.setIndex(this.quad);
    walls.setAttribute('aEnds', new InstancedBufferAttribute(mesh.wallEnds, 4));
    walls.setAttribute('aSpan', new InstancedBufferAttribute(mesh.wallSpan, 2));
    walls.setAttribute('aCentre', new InstancedBufferAttribute(mesh.wallCentre, 2));
    walls.setAttribute('aStyle', new InstancedBufferAttribute(mesh.wallStyle, 4));
    walls.instanceCount = mesh.wallEnds.length / 4;
    const roofs = new BufferGeometry();
    roofs.setAttribute('aPos', new BufferAttribute(mesh.roofPos, 2));
    roofs.setAttribute('aSpan', new BufferAttribute(mesh.roofSpan, 2));
    roofs.setAttribute('aCentre', new BufferAttribute(mesh.roofCentre, 2));
    roofs.setAttribute('aStyle', new BufferAttribute(mesh.roofStyle, 4));
    roofs.setIndex(new BufferAttribute(mesh.roofIndex, 1));
    // Once the card has the numbers, the page's copy is only weight. Bounds and counts stay.
    for (const geometry of [walls, roofs]) {
      for (const [name, attribute] of Object.entries(geometry.attributes)) if (name !== 'corner') (attribute as BufferAttribute).onUpload(release);
    }
    roofs.index!.onUpload(release);
    const make = (geometry: BufferGeometry, material: RawShaderMaterial): Mesh => {
      const m = new Mesh(geometry, material);
      m.frustumCulled = false; // done per cell in place(), with the ground height known
      m.matrixAutoUpdate = false;
      return m;
    };
    return { tile, mesh: { ...mesh, ...EMPTY }, walls: make(walls, this.wallMaterials[level]), roofs: make(roofs, this.roofMaterials[level]) };
  }

  private dropCell(cell: Cell): void {
    // The shared rectangle must outlive the cell, or every other cell would upload it again.
    cell.walls.geometry.deleteAttribute('corner');
    cell.walls.geometry.setIndex(null);
    cell.walls.geometry.dispose();
    cell.roofs.geometry.dispose();
  }
}

const NONE16 = new Int16Array(0);
const EMPTY = {
  wallEnds: NONE16, wallSpan: new Uint16Array(0), wallCentre: NONE16, wallStyle: new Uint8Array(0),
  roofPos: NONE16, roofSpan: new Uint16Array(0), roofCentre: NONE16, roofStyle: new Uint8Array(0), roofIndex: new Uint32Array(0),
};
function release(this: BufferAttribute): void {
  this.array = new (this.array.constructor as new (n: number) => typeof this.array)(0);
}
