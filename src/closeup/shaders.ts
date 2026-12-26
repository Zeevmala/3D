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

const COLOUR = /* glsl */ `
uniform vec4 uRamp[RAMP_STOPS]; // height in metres, then a linear-light colour
uniform vec3 uUnknown;
vec3 buildingColour(float top, bool known) {
  if (!known) return uUnknown;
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
out vec3 vWorld;
out vec2 vWall;  // metres along the wall, metres above the ground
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
  vWall = vec2(corner.x * len, up);
  vTop = top;
  vColour = buildingColour(top, aStyle.x >= 128.0);
  gl_Position = projectionMatrix * vec4(vWorld, 1.0);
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
void main() {
  float top = aSpan.y * 0.1;
  float thickness = top - aSpan.x * 0.1;
  vWorld = vec3(toWorld(aPos), groundAt(toWorld(aCentre)) + top - min(uParapet, thickness * 0.2));
  vColour = buildingColour(top, aStyle.x >= 128.0);
  gl_Position = projectionMatrix * vec4(vWorld, 1.0);
}
`;

/** Light on a surface: the sun from one direction, the sky from above, and what the ground throws back. */
const LIGHT = /* glsl */ `
precision highp float;
uniform vec3 uEye;
uniform vec3 uSun;       // direction towards the sun
uniform vec3 uSunColour;
uniform vec3 uSkyColour;
uniform vec3 uBounce;
uniform vec3 uHaze;
uniform vec2 uHazeRange; // metres where haze starts and where it hides everything
out vec4 outColour;
vec3 lit(vec3 colour, vec3 normal, float sunlit) {
  vec3 ambient = mix(uBounce, uSkyColour, normal.z * 0.5 + 0.5);
  return colour * (ambient + uSunColour * max(dot(normal, uSun), 0.0) * sunlit);
}
/** Adds haze by distance and turns linear light into the screen's sRGB values. */
vec4 finish(vec3 light, vec3 world) {
  float haze = smoothstep(uHazeRange.x, uHazeRange.y, distance(world, uEye));
  vec3 c = mix(light, uHaze, haze);
  return vec4(mix(c * 12.92, 1.055 * pow(max(c, 0.0031308), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)), 1.0);
}
`;

export const WALL_FRAGMENT = /* glsl */ `
${LIGHT}
uniform float uFloorHeight;
in vec3 vWorld;
in vec2 vWall;
flat in vec3 vNormal;
flat in vec3 vColour;
flat in float vTop;
void main() {
  // Seen from behind, a wall shows its inner face: the parapet round a roof.
  vec3 n = dot(uEye - vWorld, vNormal) < 0.0 ? -vNormal : vNormal;
  // A thin darker line at every floor. It widens to a pixel and then fades out, so distant walls do not shimmer.
  float floors = vWall.y / uFloorHeight;
  float pixel = max(fwidth(floors), 1e-4);
  float line = 1.0 - smoothstep(0.03, 0.03 + pixel, abs(fract(floors + 0.5) - 0.5));
  line *= (1.0 - smoothstep(0.1, 0.5, pixel)) * step(0.5, floors) * step(vWall.y, vTop - 1.0);
  // Less sky reaches the foot of a wall than its top.
  float open = mix(0.62, 1.0, smoothstep(-1.0, 9.0, vWall.y));
  outColour = finish(lit(vColour * (1.0 - 0.22 * line) * open, n, 1.0), vWorld);
}
`;

export const ROOF_FRAGMENT = /* glsl */ `
${LIGHT}
in vec3 vWorld;
flat in vec3 vColour;
void main() {
  outColour = finish(lit(vColour, vec3(0.0, 0.0, 1.0), 1.0), vWorld);
}
`;
