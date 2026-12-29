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
  BufferAttribute, BufferGeometry, Camera, CustomBlending, DataArrayTexture, DepthTexture, DoubleSide, DstColorFactor, ExternalTexture, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry,
  type IUniform, LessEqualCompare, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, NearestFilter, OneFactor, OneMinusSrcAlphaFactor, RawShaderMaterial, RedFormat, RepeatWrapping, Scene, SRGBColorSpace,
  UnsignedIntType, Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget, ZeroFactor,
} from 'three';
import { type Drawing, STEPS } from '../quality';
import { readLighting } from '../tools/sun';
import { castsInto, type Cascade, fitCascades } from './cascades';
import { MetreCamera } from './camera';
import { coverTiles, DETAIL_ZOOM, tileArea, tileBox, type TileId } from './cover';
import { ART_SIZE, drawFacades } from './facade-art';
import { BAY_M, FACADE, FACADE_LAYERS, PATTERN, PLASTER } from './facades';
import type { CellMesh } from './mesh';
import { DUSK_FRAGMENT, DUSK_VERTEX, GROUND_FRAGMENT, GROUND_VERTEX, ROOF_FRAGMENT, ROOF_VERTEX, SHADOW_FRAGMENT, WALL_FRAGMENT, WALL_VERTEX } from './shaders';
import { type LoadTile, TileStore } from './tiles';

export interface CloseupOptions {
  load: LoadTile;
  minzoom: number;
  ramp: [number, string][];
  unknownColour: string;
  defaultHeight: number;
  metresPerFloor: number;
  /** The light the map has when no sun time is set: a mapmaker's light from the north-west, where the sun never stands. */
  restingLight: { position: readonly number[] };
  /** Called when the tier starts or stops standing in for the plain extrusions. */
  onReady(ready: boolean): void;
}

/** The ground heights we ask MapLibre for reach this far, whatever the quality. */
const GROUND_REACH = 11000;
/** Haze thickens between these shares of the reach, so buildings fade out before they stop. */
const HAZE = { start: 0.41, end: 0.955 };
const PARAPET_M = 0.9;
/** The share of light, red, green and blue, that a pale city returns when seen from above: roofs, walls, asphalt and trees taken together. */
const CITY_ALBEDO = new Vector3(0.36, 0.37, 0.37);
/** Three pictures, 2048 x 2048 each at best: about 0.2 to 0.4 m a texel beside a street-level camera, 1 to 3 m at the far end. */
const SHADOWS = { count: 3, far: 3500 };
/** Heights that can throw or catch a shadow, metres below and above the ground at the map's centre. */
const SHADOW_LAYER = { below: 40, above: 160 };
/** The sheet that carries the shadows on the ground: this many steps a side, 65,025 corners. */
const SHEET_STEPS = 254;
const GROUND_TEXELS = 1024;
const TILE_UNITS = 4096;
/** The elevation source the map's terrain is made of (style.ts). */
const TERRAIN_SOURCE = 'dem-terrain';

interface Cell { tile: TileId; mesh: CellMesh; walls: Mesh; roofs: Mesh; casters: Mesh[] }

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
  private readonly casters = new Scene();
  private readonly sunCamera = new Camera();
  private shadowTarget: WebGLRenderTarget | null = null;
  /** Side of one shadow picture as drawn: the wanted one, or less where the card has a limit. */
  private shadowSize = 0;
  /** How much to draw (quality.ts). Taken up at the next frame. */
  drawing: Drawing = STEPS[0];
  /** What the shadow pictures were last drawn from; the same again needs no new pictures. */
  private shadowKey = '';
  private changes = 0;
  private readonly sheet: Mesh;
  private readonly dusk: Mesh;
  /** A fixed point on the ground (Mercator units) that shadow texels are counted from. */
  private anchor = { x: 0, y: 0, metres: 1 };
  private readonly wallMaterials: Record<'detail' | 'backdrop', RawShaderMaterial>;
  private readonly roofMaterials: Record<'detail' | 'backdrop', RawShaderMaterial>;
  private readonly casterMaterials: Record<'walls' | 'roofs', RawShaderMaterial>;
  /** The one rectangle every wall is an instance of. */
  private readonly corner = new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2);
  private readonly quad = new BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1);

  constructor(readonly id: string, private readonly options: CloseupOptions) {
    // Places are set by hand each frame, and the camera's matrices with them.
    for (const scene of [this.scene, this.casters]) scene.matrixWorldAutoUpdate = false;
    this.uniforms = {
      uGround: { value: null }, uGroundBox: { value: new Vector4() }, uGroundDefault: { value: 0 },
      uRamp: { value: options.ramp.map(([h, c]) => new Vector4(h, ...linear(c))) }, uUnknown: { value: new Vector3(...linear(options.unknownColour)) },
      uEye: { value: new Vector3() }, uSun: { value: new Vector3(0, 0, 1) }, uSunColour: { value: new Vector3() },
      uSkyColour: { value: new Vector3() }, uBounce: { value: new Vector3() }, uSky: { value: new Vector3(...linear('#a9d0ec')) }, uStreet: { value: new Vector3() },
      uHaze: { value: new Vector3(...linear('#f2f0ea')) }, uHazeRange: { value: new Vector2() },
      uPlaster: { value: PLASTER.map((c) => new Vector3(...linear(c))) }, uFacades: { value: 1 }, uArt: { value: null }, uNight: { value: 0 },
      uShadow: { value: null }, uShadowMatrix: { value: Array.from({ length: SHADOWS.count }, () => new Matrix4()) },
      uShadowTexel: { value: new Array(SHADOWS.count).fill(1) }, uShadowOn: { value: 0 }, uShadowFar: { value: SHADOWS.far },
      uShade: { value: 1 }, uDusk: { value: new Vector4() },
    };
    // Numbers the shaders need as constants. GLSL tells 4 from 4.0, so each is written as what it is.
    const real = (v: number): string => v.toFixed(3);
    const defines = {
      RAMP_STOPS: options.ramp.length, CASCADES: SHADOWS.count, PLASTERS: PLASTER.length, PATTERN: real(PATTERN), BAY_M: real(BAY_M),
      SHED_LAYER: real(FACADE.shed), CURTAIN_LAYER: real(FACADE.curtain), RIBBON_LAYER: real(FACADE.ribbon), ROOF_LAYER: real(FACADE.roof),
      GROUND_SHOP_LAYER: real(FACADE.groundShop), GROUND_HOME_LAYER: real(FACADE.groundHome),
    };
    const material = (vertexShader: string, fragmentShader: string, parapet: number): RawShaderMaterial => new RawShaderMaterial({
      glslVersion: GLSL3, vertexShader, fragmentShader, side: DoubleSide,
      defines,
      // The uniform objects themselves are shared, so a value set once reaches every program.
      uniforms: { ...this.uniforms, uParapet: { value: parapet } },
    });
    this.wallMaterials = { detail: material(WALL_VERTEX, WALL_FRAGMENT, PARAPET_M), backdrop: material(WALL_VERTEX, WALL_FRAGMENT, 0) };
    this.roofMaterials = { detail: material(ROOF_VERTEX, ROOF_FRAGMENT, PARAPET_M), backdrop: material(ROOF_VERTEX, ROOF_FRAGMENT, 0) };
    const caster = (vertexShader: string): RawShaderMaterial => new RawShaderMaterial({
      glslVersion: GLSL3, vertexShader, fragmentShader: SHADOW_FRAGMENT, side: DoubleSide, colorWrite: false,
      defines: { ...defines, SHADOW_PICTURE: 1 },
      uniforms: { ...this.uniforms, uParapet: { value: PARAPET_M } },
      // Pushes the picture away from the sun by a little, more on surfaces the sun grazes: against self-shadowing.
      polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2,
    });
    this.casterMaterials = { walls: caster(WALL_VERTEX), roofs: caster(ROOF_VERTEX) };
    // Laid over what MapLibre has drawn. Dusk uses the blending MapLibre uses itself: colours already multiplied by their alpha.
    const overlay = (vertexShader: string, fragmentShader: string, depthTest: boolean, blending: object): RawShaderMaterial => new RawShaderMaterial({
      glslVersion: GLSL3, vertexShader, fragmentShader, side: DoubleSide, depthWrite: false, depthTest,
      defines, uniforms: this.uniforms,
      blending: CustomBlending, ...blending,
    });
    // Shade multiplies what is under it.
    this.sheet = this.fixed(sheetGeometry(), overlay(GROUND_VERTEX, GROUND_FRAGMENT, true, { blendSrc: DstColorFactor, blendDst: ZeroFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor }));
    const triangle = new BufferGeometry();
    triangle.setAttribute('aPos', new BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2));
    // three.js counts corners from an attribute called `position` unless there is an index, and draws none without either.
    triangle.setIndex([0, 1, 2]);
    this.dusk = this.fixed(triangle, overlay(DUSK_VERTEX, DUSK_FRAGMENT, false, { blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor }));
    // three.js draws see-through things last. These go first, so they are not declared see-through and are ordered by hand.
    this.dusk.renderOrder = -2;
    this.sheet.renderOrder = -1;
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
    this.makeShadowTarget(gl);
    this.uniforms.uArt.value = facadeTexture(this.renderer.capabilities.getMaxAnisotropy());
    map.on('terrain', this.staleGround);
    map.on('sourcedata', this.staleGroundData);
    map.on('moveend', this.onMoveEnd);
    const { defaultHeight, metresPerFloor } = this.options;
    this.store = new TileStore<Cell>(this.options.load, { defaultHeight, metresPerFloor }, (m, t) => this.makeCell(m, t), (c) => this.dropCell(c), () => map.triggerRepaint());
  }

  /** The texture the shadow pictures go into, made again when the quality asks for another size. */
  private makeShadowTarget(gl: WebGL2RenderingContext): void {
    // The pictures lie side by side, and many phones stop at 4,096 texels across: they get smaller ones.
    const { count } = SHADOWS;
    let size = this.drawing.shadows;
    while (size * count > (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number)) size /= 2;
    if (size === this.shadowSize) return;
    this.shadowSize = size;
    this.shadowKey = '';
    this.dropShadowTarget();
    const depthTexture = new DepthTexture(count * size, size, UnsignedIntType);
    // The card compares and averages by itself: a lookup answers "how much of this is nearer", not a depth.
    depthTexture.compareFunction = LessEqualCompare;
    depthTexture.minFilter = depthTexture.magFilter = LinearFilter;
    // Only the depth is used. A colour part must exist, so it is the smallest there is.
    this.shadowTarget = new WebGLRenderTarget(count * size, size, { depthTexture, format: RedFormat, minFilter: NearestFilter, magFilter: NearestFilter });
    this.uniforms.uShadow.value = depthTexture;
  }

  private dropShadowTarget(): void {
    this.shadowTarget?.depthTexture?.dispose();
    this.shadowTarget?.dispose();
  }

  onRemove(map: MlMap, gl: WebGL2RenderingContext): void {
    map.off('terrain', this.staleGround);
    map.off('sourcedata', this.staleGroundData);
    map.off('moveend', this.onMoveEnd);
    this.store?.destroy();
    gl.deleteTexture(this.groundTexture);
    (this.uniforms.uArt.value as DataArrayTexture | null)?.dispose();
    this.dropShadowTarget();
    for (const m of [this.wallMaterials, this.roofMaterials, this.casterMaterials].flatMap((set) => Object.values(set))) m.dispose();
    for (const { geometry, material } of [this.sheet, this.dusk]) {
      geometry.dispose();
      (material as RawShaderMaterial).dispose();
    }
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

    const reach = this.drawing;
    (this.uniforms.uHazeRange.value as Vector2).set(HAZE.start * reach.backdrop, HAZE.end * reach.backdrop);
    const wanted = coverTiles(this.view, reach, this.store.isDetailed);
    const { show, complete } = this.store.want(wanted);
    this.complete = complete;
    if (show.length !== this.shownTiles.length || show.some((e, i) => e.tile !== this.shownTiles[i])) this.changes++;
    this.shownTiles = show.map((e) => e.tile);
    this.shown = show.flatMap((e) => e.drawn ?? []);
    if (complete) this.setReady(true);

    this.drawGround(gl, args);
    this.makeShadowTarget(gl);
    this.uniforms.uGroundDefault.value = ground;
    this.view.eyeVector(this.uniforms.uEye.value as Vector3);
    this.readLight();
    this.place();
    if (this.ready) this.drawShadows();
  }

  /**
   * Refresh the picture of ground heights. It redraws every terrain tile in view, so not each frame: when terrain
   * has loaded or changed, when the camera has gone some way, now and then on the move (MapLibre swaps coarse
   * terrain for fine as the camera comes closer), and once when it stops.
   */
  private drawGround(gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    const { origin, metres, eye } = this.view;
    const half = GROUND_REACH / metres;
    // The square is centred half way between the camera and what it looks at.
    const [cx, cy] = [origin.x + eye[0] / 2 / metres, origin.y - eye[1] / 2 / metres];
    const [minX, minY, maxX, maxY] = this.groundBounds;
    const drift = Math.hypot((minX + maxX) / 2 - cx, (minY + maxY) / 2 - cy) * metres;
    if (this.groundStale || drift > 800 || ++this.groundAge > 15) {
      this.groundStale = false;
      this.groundAge = 0;
      this.changes++;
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

  /** Drawn facades, or the height colours of the legend. */
  set facades(on: boolean) {
    this.uniforms.uFacades.value = on ? 1 : 0;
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

  /**
   * The sun is wherever the map's light is, so the sun slider moves both (tools/sun-tool.ts). Its colour and that of
   * the sky follow from its height: low sun has crossed more air, which takes the blue out first.
   */
  private readLight(): void {
    const light = this.map.getLight();
    const position = light?.position as readonly number[] | undefined;
    const resting = !position || position.every((v, i) => v === this.options.restingLight.position[i]);
    // The map's own light has the sun's place (style.ts) but a softer strength, which is not to be read as dusk.
    const sunNow = readLighting(resting ? this.options.restingLight.position : position, Number(light.intensity));
    const { azimuth, altitude } = sunNow;
    const daylight = resting ? 1 : sunNow.daylight;
    const [a, h] = [(azimuth * Math.PI) / 180, (altitude * Math.PI) / 180];
    (this.uniforms.uSun.value as Vector3).set(Math.sin(a) * Math.cos(h), Math.cos(a) * Math.cos(h), Math.sin(h));
    const smooth = (from: number, to: number, v: number): number => {
      const u = Math.min(1, Math.max(0, (v - from) / (to - from)));
      return u * u * (3 - 2 * u);
    };
    const high = smooth(3, 32, altitude);
    // Below the horizon the light keeps its last direction (sun.ts) and only daylight falls, so the sun goes out first.
    const sun = smooth(0.6, 1, daylight);
    const set = (name: string, low: number[], day: number[], scale: number): void => {
      (this.uniforms[name].value as Vector3).set(...(low.map((v, i) => (v + (day[i] - v) * high) * scale) as [number, number, number]));
    };
    set('uSunColour', [1.15, 0.55, 0.22], [1.1, 1.05, 0.96], sun);
    set('uSkyColour', [0.26, 0.27, 0.36], [0.43, 0.46, 0.55], 0.3 + 0.7 * daylight);
    set('uBounce', [0.15, 0.13, 0.13], [0.43, 0.42, 0.42], 0.3 + 0.7 * daylight);
    this.uniforms.uNight.value = smooth(0.25, 0.9, 1 - daylight);
    // MapLibre drew the ground fully lit, so shade is the share of that light that came from the sun, full from a half up.
    const direct = this.uniforms.uSunColour.value.y * Math.sin(h);
    this.uniforms.uShade.value = Math.min(1, (2 * direct) / (direct + this.uniforms.uSkyColour.value.y));
    // Glass shows its surroundings. Streets and roofs together throw back about this much of the light they get.
    const { uSunColour, uSkyColour, uStreet } = this.uniforms as Record<string, IUniform<Vector3>>;
    uStreet.value.copy(uSunColour.value).multiplyScalar(Math.max(0, Math.sin(h))).add(uSkyColour.value).multiply(CITY_ALBEDO);
    const drawn = this.map.getSky();
    for (const [name, colour] of [['uHaze', drawn?.['fog-color']], ['uSky', drawn?.['sky-color']]] as const) {
      if (typeof colour === 'string' && /^#[0-9a-f]{6}$/i.test(colour)) (this.uniforms[name].value as Vector3).set(...linear(colour));
    }
    // Fades in above the zoom where this layer takes over, so passing it at night shows no step.
    (this.uniforms.uDusk.value as Vector4).set(0.02, 0.03, 0.08, 0.72 * (1 - daylight) * smooth(0, 0.8, this.map.getZoom() - this.options.minzoom));
  }

  /** Metres from the anchor to this frame's origin, east and north. The anchor stays put until the map is 2 km away. */
  private fromAnchor(): [number, number] {
    const { origin, metres } = this.view;
    let at: [number, number] = [(origin.x - this.anchor.x) * this.anchor.metres, (this.anchor.y - origin.y) * this.anchor.metres];
    if (Math.hypot(...at) > 2000) {
      this.anchor = { ...origin, metres };
      at = [0, 0];
    }
    return at;
  }

  /** Take the pictures from the sun that the shaders look shadows up in, one for each slice of the view. */
  private drawShadows(): void {
    const renderer = this.renderer!;
    const sun = this.uniforms.uSun.value as Vector3;
    const on = (this.uniforms.uSunColour.value as Vector3).x > 0.01;
    this.uniforms.uShadowOn.value = on ? 1 : 0;
    if (!on) {
      // The shaders name the shadow texture even when they do not read it, and WebGL refuses to draw with one that
      // was never set up. A map opened at night has no picture yet, so make an empty one.
      if (!this.shadowKey) this.intoShadowTarget(() => renderer.clear());
      this.shadowKey ||= 'empty';
      return;
    }
    const ground = this.uniforms.uGroundDefault.value as number;
    const anchor = this.fromAnchor();
    const cascades = fitCascades({ eye: this.view.eye, projection: this.view.projection, anchor }, sun, {
      ...SHADOWS, size: this.shadowSize, low: ground - SHADOW_LAYER.below, high: ground + SHADOW_LAYER.above,
    });
    this.placeSheet(anchor);
    const key = JSON.stringify([this.changes, this.view.projection.elements, sun.toArray()]);
    if (key === this.shadowKey) return;
    this.shadowKey = key;

    this.intoShadowTarget(() => {
      renderer.clear();
      cascades.forEach((cascade, i) => this.drawCascade(cascade, i, ground));
    });
  }

  private intoShadowTarget(draw: () => void): void {
    const renderer = this.renderer!;
    const target = this.shadowTarget!;
    renderer.resetState();
    target.viewport.set(0, 0, target.width, target.height);
    target.scissorTest = false;
    renderer.setRenderTarget(target);
    draw();
    renderer.setRenderTarget(null);
    renderer.resetState();
  }

  private drawCascade({ matrix, texel }: Cascade, i: number, ground: number): void {
    (this.uniforms.uShadowMatrix.value as Matrix4[])[i].copy(matrix);
    (this.uniforms.uShadowTexel.value as number[])[i] = texel;
    this.casters.clear();
    // Every loaded cell may count, not only those on screen: a tower behind the camera still throws its shadow ahead.
    for (const cell of this.shown) {
      const [west, south, east, north] = this.cellBox(cell);
      if (!castsInto(matrix, [west, south, ground - 200], [east, north, ground + 200 + cell.mesh.maxTop / 10])) continue;
      for (const [k, mesh] of [cell.walls, cell.roofs].entries()) {
        cell.casters[k].matrixWorld.copy(mesh.matrixWorld);
        this.casters.add(cell.casters[k]);
      }
    }
    const target = this.shadowTarget!;
    target.viewport.set(i * this.shadowSize, 0, this.shadowSize, this.shadowSize);
    target.scissor.copy(target.viewport);
    target.scissorTest = true;
    this.renderer!.setRenderTarget(target);
    this.sunCamera.projectionMatrix.copy(matrix);
    this.renderer!.render(this.casters, this.sunCamera);
  }

  /** The ground sheet goes along with the camera in whole steps, so its corners stay on the same spots of ground. */
  private placeSheet(anchor: readonly [number, number]): void {
    const step = (2 * SHADOWS.far) / SHEET_STEPS;
    const at = (eye: number, offset: number): number => Math.round((eye + offset) / step) * step - offset;
    this.sheet.matrixWorld.makeScale(step, step, 1).setPosition(at(this.view.eye[0], anchor[0]), at(this.view.eye[1], anchor[1]), 0);
  }

  /** A cell's ground box in metres around this frame's origin. */
  private cellBox({ tile, mesh }: Cell): [west: number, south: number, east: number, north: number] {
    const [west, , east, north] = tileBox(tile, this.view);
    const unit = (east - west) / TILE_UNITS;
    const [minX, minY, maxX, maxY] = mesh.bounds;
    return [west + minX * unit, north - maxY * unit, west + maxX * unit, north - minY * unit];
  }

  /** Put every shown cell where it belongs around this frame's origin, and leave out those out of view. */
  private place(): void {
    this.scene.clear();
    if ((this.uniforms.uDusk.value as Vector4).w > 0.004) this.scene.add(this.dusk);
    if ((this.uniforms.uSunColour.value as Vector3).x > 0.01) this.scene.add(this.sheet);
    for (const cell of this.shown) {
      const [west, , east, north] = tileBox(cell.tile, this.view);
      const unit = (east - west) / TILE_UNITS;
      // Tile units run down (south), metres run up (north): hence the minus.
      cell.walls.matrixWorld.set(unit, 0, 0, west, 0, -unit, 0, north, 0, 0, 1, 0, 0, 0, 0, 1);
      cell.roofs.matrixWorld.copy(cell.walls.matrixWorld);
      if (this.view.sees(...this.cellBox(cell), cell.mesh.maxTop / 10, 0)) this.scene.add(cell.walls, cell.roofs);
    }
  }

  /** A mesh whose place is set by hand each frame; what is in view is decided per cell in `place`. */
  private fixed(geometry: BufferGeometry, material: RawShaderMaterial): Mesh {
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    return mesh;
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
    walls.setAttribute('aFace', new InstancedBufferAttribute(mesh.wallFace, 2));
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
    return {
      tile, mesh: { ...mesh, ...EMPTY }, walls: this.fixed(walls, this.wallMaterials[level]), roofs: this.fixed(roofs, this.roofMaterials[level]),
      casters: [this.fixed(walls, this.casterMaterials.walls), this.fixed(roofs, this.casterMaterials.roofs)],
    };
  }

  private dropCell(cell: Cell): void {
    // The shared rectangle must outlive the cell, or every other cell would upload it again.
    cell.walls.geometry.deleteAttribute('corner');
    cell.walls.geometry.setIndex(null);
    cell.walls.geometry.dispose();
    cell.roofs.geometry.dispose();
  }
}

/**
 * The drawings as one texture array: a stack of same-sized pictures that a shader picks from by number. With separate
 * textures the card would have to be told to switch between buildings, and one draw call could hold one style only.
 */
function facadeTexture(maxAnisotropy: number): DataArrayTexture {
  const texture = new DataArrayTexture(drawFacades(), ART_SIZE, ART_SIZE, FACADE_LAYERS);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  // Smaller copies for walls far away, blended in: one pixel there covers whole windows and must show their average.
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  // Extra samples along the slant, for a street front seen almost edge-on.
  texture.anisotropy = Math.min(8, maxAnisotropy);
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** A flat grid of `SHEET_STEPS` squares a side around 0, 0; the shader lifts its corners onto the terrain. */
function sheetGeometry(): BufferGeometry {
  const side = SHEET_STEPS + 1;
  const pos = new Int16Array(side * side * 2);
  const index = new Uint16Array(SHEET_STEPS * SHEET_STEPS * 6);
  for (let y = 0, k = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const at = y * side + x;
      pos[at * 2] = x - SHEET_STEPS / 2;
      pos[at * 2 + 1] = y - SHEET_STEPS / 2;
      if (x < SHEET_STEPS && y < SHEET_STEPS) for (const i of [at, at + 1, at + side, at + 1, at + side + 1, at + side]) index[k++] = i;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('aPos', new BufferAttribute(pos, 2));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

const NONE16 = new Int16Array(0);
const EMPTY = {
  wallEnds: NONE16, wallSpan: new Uint16Array(0), wallCentre: NONE16, wallStyle: new Uint8Array(0), wallFace: new Uint16Array(0),
  roofPos: NONE16, roofSpan: new Uint16Array(0), roofCentre: NONE16, roofStyle: new Uint8Array(0), roofIndex: new Uint32Array(0),
};
function release(this: BufferAttribute): void {
  this.array = new (this.array.constructor as new (n: number) => typeof this.array)(0);
}
