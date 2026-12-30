/**
 * The small programs the graphics card runs for the close-up buildings.
 *
 * A vertex shader runs once for every corner and says where on screen it lands; a fragment shader runs once for
 * every pixel a triangle covers and says its colour. All positions here are metres around a point near the camera:
 * east, north, up. Small numbers matter because the card computes with 32-bit floats (about 7 digits), and in
 * Mercator units a metre in Israel is in the eighth digit.
 */

/** Ground height under a building, from the picture of heights MapLibre draws for us (layer.ts, prerender). */
const GROUND = /* glsl */ `
uniform highp sampler2D uGround;
uniform vec4 uGroundBox;      // west, south, 1/width, 1/height
uniform float uGroundDefault; // height at the map centre, for places whose terrain has not loaded

vec2 groundTexel(ivec2 at, ivec2 size) {
  vec4 t = texelFetch(uGround, clamp(at, ivec2(0), size - 1), 0);
  return vec2(t.r * t.a, t.a);
}
float groundAt(vec2 world) {
  ivec2 size = textureSize(uGround, 0);
  vec2 p = (world - uGroundBox.xy) * uGroundBox.zw * vec2(size) - 0.5;
  ivec2 i = ivec2(floor(p));
  vec2 f = p - vec2(i);
  // Bilinear by hand: phones may not filter 32-bit textures. Texels without terrain carry no weight.
  vec2 h = mix(mix(groundTexel(i, size), groundTexel(i + ivec2(1, 0), size), f.x),
               mix(groundTexel(i + ivec2(0, 1), size), groundTexel(i + ivec2(1, 1), size), f.x), f.y);
  return h.y > 0.01 ? h.x / h.y : uGroundDefault;
}
`;

const VERTEX_HEAD = /* glsl */ `
precision highp float;
precision highp int;
uniform mat4 projectionMatrix; // metres around the origin -> screen
uniform mat4 modelMatrix;      // tile units -> metres around the origin
uniform float uParapet;        // how far the roof lies below the top of the wall, metres
vec2 toWorld(vec2 tile) { return (modelMatrix * vec4(tile, 0.0, 1.0)).xy; }
${GROUND}
`;

/** Last line of a vertex shader. In a shadow picture, whatever is nearer to the sun than the picture starts is pressed onto its near side. */
const PLACE = /* glsl */ `
  gl_Position = projectionMatrix * vec4(vWorld, 1.0);
#ifdef SHADOW_PICTURE
  gl_Position.z = max(gl_Position.z, -gl_Position.w);
#endif
`;

const COLOUR = /* glsl */ `
uniform vec4 uRamp[RAMP_STOPS]; // height in metres, then a linear-light colour
uniform vec3 uUnknown;
uniform vec3 uPlaster[PLASTERS];
uniform float uFacades; // 1: plaster and drawn facades, 0: the legend's height colours
/** style: the four bytes described in mesh.ts. Grey means "height unknown" either way. */
vec3 buildingColour(float top, vec4 style) {
  if (style.x < 128.0) return uUnknown * (uFacades > 0.5 ? 0.8 : 1.0); // among white walls the grey must be a clear one
  if (uFacades > 0.5) return uPlaster[int(style.x) - 128] * (0.94 + 0.12 * fract(style.z * 0.137));
  vec3 c = uRamp[0].yzw;
  for (int i = 1; i < RAMP_STOPS; i++) c = mix(c, uRamp[i].yzw, clamp((top - uRamp[i - 1].x) / (uRamp[i].x - uRamp[i - 1].x), 0.0, 1.0));
  return c;
}
`;

/** One rectangle, drawn once per wall record: `corner` is which end (x) and bottom or top (y). */
export const WALL_VERTEX = /* glsl */ `
${VERTEX_HEAD}
${COLOUR}
in vec2 corner;
in vec4 aEnds;
in vec2 aSpan;
in vec2 aCentre;
in vec4 aStyle;
in vec2 aFace;   // decimetres: where on its face the wall starts, and the face's length
out vec3 vWorld;
out vec2 vWall;  // bays along the face, floors above the ground
flat out vec4 vStyle;
flat out vec2 vFloors; // floors, metres in one
flat out vec3 vNormal;
flat out vec3 vColour;
flat out float vTop;
void main() {
  vec2 a = toWorld(aEnds.xy);
  vec2 b = toWorld(aEnds.zw);
  float ground = groundAt(toWorld(aCentre));
  float base = aSpan.x * 0.1;
  float top = aSpan.y * 0.1;
  // A wall that starts at the ground goes on for 10 m below it, so none hangs in the air on a slope.
  float up = corner.y > 0.5 ? top : (base > 0.0 ? base : -10.0);
  vec2 along = b - a;
  float len = max(length(along), 0.001);
  vNormal = vec3(-along.y, along.x, 0.0) / len;
  vWorld = vec3(mix(a, b, corner.x), ground + up);
  // Whole bays along the face and whole floors up the wall, so no window is cut at a corner or under the roof.
  float bays = max(1.0, floor(aFace.y * 0.1 / BAY_M + 0.5));
  float floors = max(1.0, aStyle.w);
  float parapet = min(uParapet, (top - base) * 0.2);
  float floorHeight = max(2.0, (top - parapet) / floors);
  vWall = vec2((aFace.x * 0.1 + corner.x * len) / max(aFace.y * 0.1, 0.1) * bays, up / floorHeight);
  vStyle = aStyle;
  vFloors = vec2(floors, floorHeight);
  vTop = top;
  vColour = buildingColour(top, aStyle);
${PLACE}
}
`;

export const ROOF_VERTEX = /* glsl */ `
${VERTEX_HEAD}
${COLOUR}
in vec2 aPos;
in vec2 aSpan;
in vec2 aCentre;
in vec4 aStyle;
out vec3 vWorld;
flat out vec3 vColour;
out vec2 vRoof;  // metres on the ground, counted from the tile's corner so that the pattern stays put
void main() {
  vRoof = aPos * modelMatrix[0][0];
  float top = aSpan.y * 0.1;
  float thickness = top - aSpan.x * 0.1;
  vWorld = vec3(toWorld(aPos), groundAt(toWorld(aCentre)) + top - min(uParapet, thickness * 0.2));
  vColour = buildingColour(top, aStyle);
  // Roofs are whitewashed whatever the walls are; those of unknown height stay grey.
  if (uFacades > 0.5 && aStyle.x >= 128.0) vColour = mix(vColour, vec3(0.82, 0.815, 0.80), 0.7);
${PLACE}
}
`;

/** Reads the shadow pictures: how much of the sun reaches a point, 0 to 1. */
const SHADOW = /* glsl */ `
uniform highp sampler2DShadow uShadow;    // the pictures side by side in one texture
uniform mat4 uShadowMatrix[CASCADES];
uniform float uShadowTexel[CASCADES];     // ground metres in one texel
uniform float uShadowOn;

/** Nine comparisons around the point, each already averaged over 2 x 2 texels by the card: a soft edge about 3 texels wide. */
float shadowTap(int i, vec3 at) {
  vec2 texel = 1.0 / vec2(textureSize(uShadow, 0));
  vec2 uv = vec2((at.x + float(i)) / float(CASCADES), at.y);
  float sum = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) sum += texture(uShadow, vec3(uv + vec2(x, y) * texel, at.z));
  return sum / 9.0;
}
float sunReaching(vec3 world, vec3 normal) {
  if (uShadowOn < 0.5) return 1.0;
  float lit = 1.0;
  float open = 1.0; // share of the answer still to be found
  for (int i = 0; i < CASCADES && open > 0.0; i++) {
    // Compared a little off the surface. Texels are larger than pixels, so a surface compared with its own picture
    // would shadow itself in stripes.
    vec3 p = (uShadowMatrix[i] * vec4(world + normal * uShadowTexel[i] * 1.5, 1.0)).xyz;
    float edge = max(abs(p.x), abs(p.y));
    if (edge > 0.98 || p.z > 1.0) continue;
    // The sharpest picture that holds the point, melting into the next one near its border so no seam shows.
    float weight = open * (1.0 - smoothstep(0.86, 0.98, edge));
    lit -= weight * (1.0 - shadowTap(i, p * 0.5 + 0.5));
    open -= weight;
  }
  return lit;
}
`;

/** Light on a surface: the sun from one direction, the sky from above, and what the ground throws back. */
const LIGHT = /* glsl */ `
precision highp float;
precision highp int;
uniform vec3 uEye;
uniform vec3 uSun;       // direction towards the sun
uniform vec3 uSunColour;
uniform vec3 uSkyColour;
uniform vec3 uBounce;
uniform vec3 uSky;       // the sky as the map draws it: what a mirror pointed upwards shows
uniform vec3 uStreet;    // the lit city as seen from above: what a mirror pointed downwards shows
uniform vec3 uHaze;
uniform vec2 uHazeRange; // metres where haze starts and where it hides everything
out vec4 outColour;
${SHADOW}
vec3 lit(vec3 colour, vec3 normal, float sunlit) {
  vec3 ambient = mix(uBounce, uSkyColour, normal.z * 0.5 + 0.5);
  return colour * (ambient + uSunColour * max(dot(normal, uSun), 0.0) * sunlit);
}
/** Up to 0.6 light stays as it is; brighter light is squeezed towards 1 and never reaches it, so white walls in full sun keep their shape. */
vec3 shoulder(vec3 c) { return mix(c, 1.0 - 0.4 * exp((0.6 - c) / 0.4), step(0.6, c)); }
/** Adds haze by distance and turns linear light into the screen's sRGB values. */
vec4 finish(vec3 light, vec3 world) {
  float haze = smoothstep(uHazeRange.x, uHazeRange.y, distance(world, uEye));
  vec3 c = mix(shoulder(light), uHaze, haze);
  return vec4(mix(c * 12.92, 1.055 * pow(max(c, 0.0031308), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)), 1.0);
}
`;

const ART = /* glsl */ `
uniform highp sampler2DArray uArt; // one drawn facade per layer: colour, and in alpha how much of it is glass
uniform float uFacades;
`;

export const WALL_FRAGMENT = /* glsl */ `
${LIGHT}
${ART}
uniform float uNight;
in vec3 vWorld;
in vec2 vWall;
flat in vec3 vNormal;
flat in vec3 vColour;
flat in float vTop;
flat in vec4 vStyle;
flat in vec2 vFloors;

float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }

void main() {
  vec3 view = normalize(uEye - vWorld);
  // Seen from behind, a wall shows its inner face: the parapet round a roof.
  bool inner = dot(view, vNormal) < 0.0;
  vec3 n = inner ? -vNormal : vNormal;
  float up = vWall.y * vFloors.y;
  // Less sky reaches the foot of a wall than its top.
  float open = mix(0.7, 1.0, smoothstep(-1.0, 9.0, up));
  float sun = sunReaching(vWorld, n);

  // The derivatives are taken before any branch: inside one a pixel may have no neighbour to compare with.
  vec2 uv = vWall / PATTERN + vec2(mod(vStyle.z, 4.0), floor(mod(vStyle.z, 16.0) / 4.0)) / PATTERN;
  vec2 dx = dFdx(uv);
  vec2 dy = dFdy(uv);
  float pixel = max(fwidth(vWall.y), 1e-4);

  if (uFacades < 0.5) {
    // A thin darker line at every floor. It widens to a pixel and then fades out, so distant walls do not shimmer.
    float line = 1.0 - smoothstep(0.03, 0.03 + pixel, abs(fract(vWall.y + 0.5) - 0.5));
    line *= (1.0 - smoothstep(0.1, 0.5, pixel)) * step(0.5, vWall.y) * step(vWall.y, vFloors.x + 0.02);
    outColour = finish(lit(vColour * (1.0 - 0.22 * line) * open, n, sun), vWorld);
    return;
  }

  bool ground = vWall.y < 1.0 && vStyle.y != SHED_LAYER && vStyle.y != CURTAIN_LAYER;
  float layer = !ground ? vStyle.y : vStyle.y == RIBBON_LAYER ? GROUND_SHOP_LAYER : GROUND_HOME_LAYER;
  vec4 art = textureGrad(uArt, vec3(uv, layer), dx, dy);
  // Above the top floor and below the ground there is only plaster.
  float glass = inner || vWall.y > vFloors.x || vWall.y < 0.0 ? 0.0 : art.a;
  vec3 wall = vColour * (glass == 0.0 && (inner || vWall.y > vFloors.x) ? vec3(0.96) : art.rgb);
  vec3 light = lit(mix(wall, art.rgb, glass) * open, n, sun);

  if (glass > 0.0) {
    // Glass mirrors more the flatter it is seen (Fresnel, in Schlick's short form). Seen straight on, a double-glazed
    // window returns about a tenth of the light and the coated glass of an office tower about a third.
    float straight = vStyle.y == CURTAIN_LAYER ? 0.34 : 0.1;
    float mirror = straight + (0.95 - straight) * pow(1.0 - max(dot(view, n), 0.0), 5.0);
    // An upright mirror keeps a ray's slope. Looked at from the air it therefore shows the city below, not the sky.
    vec3 bounced = reflect(-view, n);
    vec3 above = mix(uHaze, uSky, 0.35 + 0.65 * smoothstep(0.0, 0.45, bounced.z));
    float far = max(up, 1.0) / max(-bounced.z, 0.001); // metres until that ray meets the ground
    vec3 below = mix(uStreet, uHaze, smoothstep(uHazeRange.x, uHazeRange.y, far));
    // Roofs of every height stand along the horizon, so city gives way to sky little by little and not at a line.
    vec3 seen = mix(below, above, smoothstep(-0.3, 0.2, bounced.z));
    // No two panes hang quite alike, so each shows a lighter or a darker piece of its surroundings.
    float pane = hash(vec3(floor(vWall.x * 2.0), floor(vWall.y), vStyle.z));
    seen *= 1.0 + (pane - 0.5) * 0.36 * (1.0 - smoothstep(0.15, 0.6, pixel));
    float glint = pow(max(dot(bounced, uSun), 0.0), 350.0) * sun;
    light = mix(light, seen + uSunColour * glint * 6.0, mirror * glass);
    light += uSunColour * glint * 2.0 * glass;
    // After dark some rooms are lit, always the same ones. Far away single windows melt into their average.
    if (uNight > 0.0) {
      float room = hash(vec3(floor(vWall), vStyle.z + vStyle.w));
      float on = mix(step(0.68, room), 0.32, smoothstep(0.25, 0.8, pixel));
      light += mix(vec3(1.0, 0.62, 0.28), vec3(0.85, 0.8, 0.7), fract(room * 7.0)) * on * glass * uNight * 0.75;
    }
  }
  outColour = finish(light, vWorld);
}
`;

export const ROOF_FRAGMENT = /* glsl */ `
${LIGHT}
${ART}
in vec3 vWorld;
in vec2 vRoof;
flat in vec3 vColour;
void main() {
  const vec3 n = vec3(0.0, 0.0, 1.0);
  vec3 art = texture(uArt, vec3(vRoof / 13.0, ROOF_LAYER)).rgb;
  vec3 colour = uFacades < 0.5 ? vColour : vColour * art;
  outColour = finish(lit(colour, n, sunReaching(vWorld, n)), vWorld);
}
`;

/** Nothing to colour: a shadow picture is only depth. */
export const SHADOW_FRAGMENT = /* glsl */ `
precision highp float;
out vec4 outColour;
void main() { outColour = vec4(0.0); }
`;

/**
 * The shadows on the ground. MapLibre has already drawn the ground, so this is a see-through sheet over it, darkened
 * where the sun is blocked: what is there is multiplied, so a road stays lighter than the ground beside it and nothing dark
 * is ever made lighter. The sheet follows the same terrain heights, but not to the centimetre; so it is pulled
 * towards the camera for the depth test alone, and drawn before the buildings, which then cover it where they stand.
 */
export const GROUND_VERTEX = /* glsl */ `
precision highp float;
precision highp int;
uniform mat4 projectionMatrix;
uniform mat4 modelMatrix;
uniform vec3 uEye;
in vec2 aPos;
out vec3 vWorld;
${GROUND}
void main() {
  vec2 world = (modelMatrix * vec4(aPos, 0.0, 1.0)).xy;
  vWorld = vec3(world, groundAt(world));
  gl_Position = projectionMatrix * vec4(vWorld, 1.0);
  vec3 nearer = vWorld + (uEye - vWorld) * min(0.5, 12.0 / distance(uEye, vWorld));
  vec4 pulled = projectionMatrix * vec4(nearer, 1.0);
  gl_Position.z = pulled.z / pulled.w * gl_Position.w;
}
`;
export const GROUND_FRAGMENT = /* glsl */ `
precision highp float;
precision highp int;
uniform vec3 uEye;
// What is left of each colour in full shadow on a clear afternoon. Only the sky lights it, so it leans to violet, as
// the shade of the relief does.
const vec3 SHADE_TINT = vec3(0.76, 0.74, 0.81);
uniform float uShade;      // how much of that full shadow there is, 0 to 1
uniform float uShadowFar;
out vec4 outColour;
in vec3 vWorld;
${SHADOW}
void main() {
  float shade = (1.0 - sunReaching(vWorld, vec3(0.0, 0.0, 1.0))) * uShade;
  shade *= 1.0 - smoothstep(0.75, 1.0, distance(vWorld, uEye) / uShadowFar);
  if (shade < 0.004) discard;
  outColour = vec4(mix(vec3(1.0), SHADE_TINT, shade), 1.0);
}
`;

/** After sunset the whole map darkens, sky and roads included: one triangle over the screen, before the buildings. */
export const DUSK_VERTEX = /* glsl */ `
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;
export const DUSK_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec4 uDusk;
out vec4 outColour;
void main() { outColour = vec4(uDusk.rgb * uDusk.a, uDusk.a); }
`;
