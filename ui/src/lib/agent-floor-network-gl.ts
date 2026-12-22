// The renderer. It draws two things, both as light added onto a dark ground:
//   - marks: small shapes that face the viewer (a disc, a ring, a diamond, a soft halo), with edges
//     that stay sharp at any size;
//   - curves: lines of a set width in pixels along a bend from one point to another, or round a circle.
// Then a soft glow around what is brightest, and the picture is brought to the screen.
// There is no depth buffer: nothing hides anything. What lies on the far side of the sphere is drawn
// faint instead, which is what lets the eye read the sphere as a sphere.
import type { Vec } from "./agent-floor-network-scene";

// A mark is 16 numbers: where (3) and how wide in world units (1); its colour (3) and strength (1);
// a second colour (3) and its shape (1); the way it faces, or zero if it is seen from all sides (3),
// and one number the shape reads (1).
export const MARK = 16;
// A curve is 20 numbers: its start (3) and width in pixels (1); its bend (3) and kind (1);
// its end (3) and how visible it is (1); its colour (3) and strength (1); the speed and place of the
// light that travels along it, the number of dashes, and how sharply it fades at its ends (4).
export const CURVE = 20;
// A peak is 12 numbers: its foot (3) and height (1); its colour (3) and strength (1); how wide its foot is,
// where its rising light starts, how many contour lines it carries, and one to spare (4).
export const PEAK = 12;
export const SHAPE = { disc: 0, ring: 1, diamond: 2, halo: 3, rimmed: 4, target: 5, ripple: 6, square: 7, squareRing: 8, cross: 9, skin: 10, plate: 11 };
export const KIND = { bend: 0, shellCircle: 1, circle: 2 };

const HEAD = `#version 300 es
precision highp float;
uniform mat4 uVP;
uniform vec3 uEye;
uniform vec2 uViewport;
uniform float uPerUnit;   // pixels one world unit measures at distance 1
uniform float uDensity;   // pixels of the picture per pixel of the page: widths are given in the page's
uniform float uTime;
// How visible something on the sphere is: fully on the side that faces the viewer, faint on the far side.
float facingOf(vec3 normal, vec3 at) {
return mix(0.07, 1.0, smoothstep(-0.18, 0.32, dot(normalize(normal), normalize(uEye - at))));
}
`;

const MARK_VS = `${HEAD}
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 iPlace;
layout(location = 2) in vec4 iColor;
layout(location = 3) in vec4 iSecond;
layout(location = 4) in vec4 iFacing;
out vec2 vAt; out vec4 vColor; out vec3 vSecond; out float vShape; out float vParam; out float vPixels;
void main() {
vec4 clip = uVP * vec4(iPlace.xyz, 1.0);
float fade = dot(iFacing.xyz, iFacing.xyz) > 0.0 ? facingOf(iFacing.xyz, iPlace.xyz) : 1.0;
// The sphere's skin is seen on the side that faces the viewer only, and thins out toward its edge,
// where its points would otherwise crowd into streaks.
if (iSecond.a > 9.5) {
  float toward = dot(normalize(iFacing.xyz), normalize(uEye - iPlace.xyz));
  // The far side shows through, fainter: as the sphere sways the two sides move against each other, which is what makes it a body.
  fade = smoothstep(0.08, 0.6, toward) + 0.34 * smoothstep(0.1, 0.7, -toward);
}
// Never narrower than a pixel and a half of the page: a mark far away stays a clean point.
float pixels = max(iPlace.w * uPerUnit / clip.w, 1.5 * uDensity);
float padded = pixels + 2.0;
if (iSecond.a > 10.5) {
  // A plate lies in the scene, across the direction it is given, and is seen from the side where it is.
  vec3 n = normalize(iFacing.xyz);
  vec3 one = normalize(cross(n, abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  clip = uVP * vec4(iPlace.xyz + (one * aCorner.x + cross(n, one) * aCorner.y) * iPlace.w * 0.5, 1.0);
  vAt = aCorner;
} else {
  clip.xy += aCorner * padded / uViewport * clip.w;
  vAt = aCorner * padded / pixels;
}
vColor = vec4(iColor.rgb, iColor.a * fade);
vSecond = iSecond.rgb; vShape = iSecond.a; vParam = iFacing.w; vPixels = pixels;
gl_Position = clip;
}`;

const MARK_FS = `#version 300 es
precision highp float;
in vec2 vAt; in vec4 vColor; in vec3 vSecond; in float vShape; in float vParam; in float vPixels;
out vec4 o;
void main() {
float r = length(vAt);
float px = 2.0 / vPixels;                       // one pixel, in the mark's own measure
float disc = 1.0 - smoothstep(1.0 - px, 1.0, r);
vec3 col = vColor.rgb;
float a;
// A square with rounded corners: how far inside its edge a point is.
vec2 q = abs(vAt) - 0.62;
float box = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.3;
if (vShape < 0.5 || (vShape > 9.5 && vShape < 10.5)) a = disc;
// A plate of glass: faint in its middle, a little more light toward its edge.
else if (vShape > 10.5) a = (1.0 - smoothstep(1.0 - 2.0 * fwidth(r), 1.0, r)) * (0.3 + 0.7 * r * r * r);
else if (vShape < 1.5) a = disc * smoothstep(1.0 - vParam - px, 1.0 - vParam, r);
else if (vShape < 2.5) a = 1.0 - smoothstep(1.0 - px * 1.4, 1.0, abs(vAt.x) + abs(vAt.y));
else if (vShape < 3.5) a = pow(max(0.0, 1.0 - r), 2.2);
else if (vShape < 4.5) {
  // A disc with a rim of the second colour.
  col = mix(vColor.rgb, vSecond, smoothstep(1.0 - vParam - px, 1.0 - vParam, r));
  a = disc;
} else if (vShape < 5.5) {
  // A ring with a point in its middle.
  a = max(disc * smoothstep(1.0 - vParam - px, 1.0 - vParam, r), 1.0 - smoothstep(0.34 - px, 0.34, r));
} else if (vShape < 6.5) {
  // A ring that grows and thins away: vParam is how far it has come.
  float at = mix(0.25, 0.96, vParam);
  a = (1.0 - smoothstep(0.0, 0.035 + px, abs(r - at))) * (1.0 - vParam) * (1.0 - vParam);
} else if (vShape < 7.5) {
  a = 1.0 - smoothstep(-px, 0.0, box);
} else if (vShape < 8.5) {
  a = (1.0 - smoothstep(-px, 0.0, box)) * smoothstep(-vParam - px, -vParam, box);
} else {
  // A cross: something is wrong here.
  float arm = min(abs(vAt.x - vAt.y), abs(vAt.x + vAt.y)) * 0.7071;
  a = (1.0 - smoothstep(0.17 - px, 0.17, arm)) * (1.0 - smoothstep(0.78 - px, 0.78, max(abs(vAt.x), abs(vAt.y))));
}
o = vec4(col * a * vColor.a, 1.0);
}`;

const CURVE_VS = `${HEAD}
layout(location = 0) in vec2 aLine;      // how far along (0..1), which side (-1 or 1)
layout(location = 1) in vec4 iStart;
layout(location = 2) in vec4 iBend;
layout(location = 3) in vec4 iEnd;
layout(location = 4) in vec4 iColor;
layout(location = 5) in vec4 iLight;
out float vAlong; out float vAcross; out float vHalf; out vec4 vColor; out vec4 vLight;
vec3 at(float t) {
if (iBend.w < 0.5) { float u = 1.0 - t; return u * u * iStart.xyz + 2.0 * u * t * iBend.xyz + t * t * iEnd.xyz; }
// A circle, or the part of one that a negative number in the place of the dashes names.
float a = t * 6.2831853 * (iLight.z < 0.0 ? -iLight.z : 1.0);
return iStart.xyz + iBend.xyz * cos(a) + iEnd.xyz * sin(a);
}
void main() {
vec3 p = at(aLine.x);
vec4 here = uVP * vec4(p, 1.0);
vec4 next = uVP * vec4(at(aLine.x + 0.004), 1.0);
vec2 along = (next.xy / next.w - here.xy / here.w) * uViewport;
along = dot(along, along) > 1e-9 ? normalize(along) : vec2(1.0, 0.0);
float half_ = iStart.w * 0.5 * uDensity;
float reach = half_ + 1.0;
here.xy += vec2(-along.y, along.x) * aLine.y * reach * 2.0 / uViewport * here.w;
// A circle drawn on the sphere is faint where it passes behind it.
float fade = iBend.w > 0.5 && iBend.w < 1.5 ? facingOf(p, p) : 1.0;
vAlong = aLine.x; vAcross = aLine.y * reach; vHalf = half_;
vColor = vec4(iColor.rgb, iColor.a * iEnd.w * fade);
vLight = iLight;
gl_Position = here;
}`;

const CURVE_FS = `#version 300 es
precision highp float;
in float vAlong; in float vAcross; in float vHalf; in vec4 vColor; in vec4 vLight;
uniform float uTime;
uniform float uStill;     // 1 where the viewer has asked for less motion: the light stands instead of travelling
out vec4 o;
void main() {
float a = clamp(vHalf + 0.5 - abs(vAcross), 0.0, 1.0);
if (!(a > 0.0)) discard;       // also where a line runs past the eye and its place is no number
float power = 1.0;
if (vLight.x > 0.0) {
  // Light travels along it from its start to its end: two heads, each with a long tail, so that it
  // still reads as travelling where few pictures a second are drawn.
  float head = fract(uTime * vLight.x + vLight.y);
  float one = exp(-fract(head - vAlong) * 4.0);
  float two = exp(-fract(head + 0.5 - vAlong) * 4.0);
  power = mix(0.35 + 1.25 * (one + two), 1.0, uStill);
}
if (vLight.z > 0.0) a *= smoothstep(0.42, 0.5, abs(fract(vAlong * vLight.z - uTime * 0.12) - 0.5) + 0.25);
// It fades in at its start and out at its end; a negative number makes it thin away along its whole length instead.
if (vLight.w > 0.0) a *= smoothstep(0.0, vLight.w, vAlong) * smoothstep(1.0, 1.0 - vLight.w, vAlong);
else if (vLight.w < 0.0) a *= mix(1.0, 0.25, vAlong);
o = vec4(vColor.rgb * a * vColor.a * power, 1.0);
}`;

// A peak: a thin-skinned mountain of glass standing on the sphere, bright where its skin is seen edge-on.
// Its contour lines are data (one per so many hours of waiting), and light climbs it from foot to tip.
const PEAK_VS = `${HEAD}
layout(location = 0) in vec2 aGrid;      // how far round (0..1), how far up (0..1)
layout(location = 1) in vec4 iFoot;
layout(location = 2) in vec4 iColor;
layout(location = 3) in vec4 iMore;
out vec3 vNormal; out vec3 vPlace; out vec4 vColor; out vec3 vMore; out float vUp;
void main() {
vec3 axis = normalize(iFoot.xyz);
vec3 one = normalize(cross(axis, abs(axis.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
vec3 two = cross(axis, one);
float up = aGrid.y * aGrid.y;          // more steps near the foot, where it bends most
float turn = aGrid.x * 6.2831853;
vec3 outward = one * cos(turn) + two * sin(turn);
float wide = iMore.x * (pow(1.0 - up, 3.4) + 0.035 * (1.0 - up));
float slope = iMore.x * (3.4 * pow(1.0 - up, 2.4) + 0.035);
// Its foot follows the curve of the sphere it stands on.
vec3 p = iFoot.xyz + outward * wide + axis * (iFoot.w * up - wide * wide / (2.0 * length(iFoot.xyz)));
vNormal = normalize(outward * max(iFoot.w, 1e-3) + axis * slope);
vPlace = p; vUp = up; vMore = iMore.xyz;
vColor = vec4(iColor.rgb, iColor.a * facingOf(axis, iFoot.xyz));
gl_Position = uVP * vec4(p, 1.0);
}`;
const PEAK_FS = `#version 300 es
precision highp float;
in vec3 vNormal; in vec3 vPlace; in vec4 vColor; in vec3 vMore; in float vUp;
uniform vec3 uEye; uniform float uTime; uniform float uStill;
out vec4 o;
void main() {
float high = clamp(vUp, 0.0, 1.0);
float toward = abs(dot(normalize(vNormal), normalize(uEye - vPlace)));
float edge = 1.0 - toward;
// It thins to nothing over its last pixel or two, so its outline is smooth, and toward its foot, so the dial shows through.
float rim = smoothstep(0.0, 2.2, toward / max(fwidth(toward), 1e-4));
float body = (0.03 + 0.5 * edge * edge * edge) * rim * (0.12 + 0.88 * smoothstep(0.02, 0.3, vUp));
float x = vUp * vMore.z;
float w = max(fwidth(x), 1e-4);
float line = (1.0 - smoothstep(0.5, 1.5, abs(fract(x + 0.5) - 0.5) / w)) * step(0.5, x) * (1.0 - smoothstep(0.25, 0.6, w));
float climb = mix(exp(-fract(uTime * 0.32 + vMore.y - vUp) * 5.0), 0.35, uStill);
float light = body * (0.75 + 1.3 * climb) + line * (0.34 + 0.5 * climb) + 0.5 * pow(high, 5.0);
vec3 col = mix(vColor.rgb, vec3(1.0, 0.93, 0.82), 0.55 * pow(high, 3.0));
o = vec4(col * light * smoothstep(0.0, 0.05, vUp) * vColor.a, 1.0);
}`;

const SCREEN_VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
vUv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
}`;
const DOWN_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uPx;
uniform float uThreshold;
out vec4 o;
// One point that is no number would spread through the glow as a black patch.
vec3 safe(vec2 at) { vec3 c = texture(uTex, at).rgb; return any(isnan(c)) || any(isinf(c)) ? vec3(0.0) : min(c, vec3(64.0)); }
void main() {
vec3 c = (safe(vUv + vec2(-1.0, -1.0) * uPx) + safe(vUv + vec2(1.0, -1.0) * uPx) + safe(vUv + vec2(-1.0, 1.0) * uPx) + safe(vUv + vec2(1.0, 1.0) * uPx)) * 0.25;
if (uThreshold > 0.0) {
  float l = max(c.r, max(c.g, c.b));
  c *= max(l - uThreshold, 0.0) / max(l, 1e-4);
}
o = vec4(c, 1.0);
}`;
const UP_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uPx;
out vec4 o;
void main() {
vec3 c = texture(uTex, vUv).rgb * 4.0;
c += (texture(uTex, vUv + vec2(-1.0, 0.0) * uPx).rgb + texture(uTex, vUv + vec2(1.0, 0.0) * uPx).rgb
    + texture(uTex, vUv + vec2(0.0, -1.0) * uPx).rgb + texture(uTex, vUv + vec2(0.0, 1.0) * uPx).rgb) * 2.0;
c += texture(uTex, vUv + vec2(-1.0, -1.0) * uPx).rgb + texture(uTex, vUv + vec2(1.0, -1.0) * uPx).rgb
   + texture(uTex, vUv + vec2(-1.0, 1.0) * uPx).rgb + texture(uTex, vUv + vec2(1.0, 1.0) * uPx).rgb;
o = vec4(c / 16.0, 1.0);
}`;
const FINAL_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec4 uGround;    // where the sphere sits in the picture (x, y, 0..1), its radius, the picture's width over its height
uniform vec3 uInk;       // the ground's colour
uniform vec3 uLift;      // and its colour where the sphere stands
uniform vec3 uAir;       // the light of the air round the sphere: cool when nothing waits, warm when much does
uniform vec2 uGlow;      // how much of the glow is added, and a number that changes each frame
out vec4 o;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main() {
vec3 light = texture(uScene, vUv).rgb + texture(uBloom, vUv).rgb * uGlow.x;
if (any(isnan(light)) || any(isinf(light))) light = vec3(0.0);
// Colours keep their hue up to nearly full strength, then roll off instead of clipping.
vec3 soft = 0.8 + (1.0 - exp(-(light - 0.8) * 2.2)) * 0.2;
light = mix(light, soft, step(0.8, light));
vec2 d = (vUv - uGround.xy) * vec2(uGround.w, 1.0);
vec3 ground = mix(uLift, uInk, smoothstep(0.0, uGround.z * 2.6, length(d)));
// The sphere as a body of glass: a little lighter than the ground, most so just inside its edge.
float within = length(d) / uGround.z;
float inside = 1.0 - smoothstep(1.0 - 1.5 * fwidth(within), 1.0, within);
ground += uLift * (0.35 + 3.2 * pow(min(within, 1.0), 6.0)) * inside;
// ... with a soft light on its upper left, as on anything round and polished.
vec2 shine = d / uGround.z - vec2(-0.42, 0.46);
ground += uLift * 1.1 * exp(-dot(shine, shine) * 7.0) * inside;
// The air: a thin shell of light that hugs the sphere's edge and thins away outward.
float off = max(within - 1.0, 0.0);
ground += uAir * ((0.55 * exp(-off * 34.0) + 0.45 * exp(-off * 8.0)) * (1.0 - inside) + 0.7 * pow(min(within, 1.0), 22.0) * inside);
vec3 c = pow(ground + light, vec3(1.0 / 2.2));
// A grain finer than one step of the screen, so the dark ground shows no bands.
c += (hash(gl_FragCoord.xy + uGlow.y) - 0.5) / 255.0 * 1.6;
o = vec4(c, 1.0);
}`;

export interface NetworkFrame {
  width: number;
  height: number;
  density: number;
  time: number;
  still: boolean;
  viewProj: Float32Array;
  eye: Vec;
  perUnit: number;
  marks: Float32Array;
  markCount: number;
  curves: Float32Array;
  curveCount: number;
  peaks: Float32Array;
  peakCount: number;
  air: Vec;
  centre: Vec;
  ink: Vec;
  lift: Vec;
  glow: number;
  threshold: number;
}

export interface NetworkRenderer {
  /** The name of the graphics chip, to tell a browser that draws without one. */
  chip: string;
  /** Whether the picture can hold light brighter than white, which the glow is taken from. */
  float: boolean;
  /** The marks that stay as they are from frame to frame. */
  setFixed(data: Float32Array, count: number): void;
  /** One frame: the camera, the marks and curves to draw, and where the sphere stands for the ground behind it. */
  render(frame: NetworkFrame): void;
  dispose(): void;
}

interface Target { t: WebGLTexture; f: WebGLFramebuffer; w: number; h: number }

/** Null in a browser without WebGL 2. */
export function createNetworkRenderer(canvas: HTMLCanvasElement): NetworkRenderer | null {
  const context = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' });
  if (!context) return null;
  const gl: WebGL2RenderingContext = context;
  const float = !!gl.getExtension('EXT_color_buffer_float');
  const format = float ? gl.RGBA16F : gl.RGBA8;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const chip = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));

  const programs: WebGLProgram[] = [];
  const buffers: WebGLBuffer[] = [];
  const vaos: WebGLVertexArrayObject[] = [];
  function program(vs: string, fs: string) {
    const p = gl.createProgram()!;
    for (const [kind, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
      gl.attachShader(p, shader);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "program");
    const found = new Map<string, WebGLUniformLocation | null>();
    programs.push(p);
    return { p, u(name: string) { if (!found.has(name)) found.set(name, gl.getUniformLocation(p, name)); return found.get(name) ?? null; } };
  }
  const marks = program(MARK_VS, MARK_FS);
  const curves = program(CURVE_VS, CURVE_FS);
  const peaks = program(PEAK_VS, PEAK_FS);
  const down = program(SCREEN_VS, DOWN_FS);
  const up = program(SCREEN_VS, UP_FS);
  const final = program(SCREEN_VS, FINAL_FS);

  /** A shape drawn once per instance: its own corners, and a buffer the instances are written to each frame. */
  function instanced(shape: Float32Array, shapeSize: number, floats: number) {
    const vao = gl.createVertexArray()!;
    vaos.push(vao);
    gl.bindVertexArray(vao);
    const corners = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, shape, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, shapeSize, gl.FLOAT, false, 0, 0);
    const buffer = gl.createBuffer()!;
    buffers.push(corners, buffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (let i = 0; i < floats / 4; i += 1) {
      gl.enableVertexAttribArray(1 + i);
      gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, floats * 4, i * 16);
      gl.vertexAttribDivisor(1 + i, 1);
    }
    gl.bindVertexArray(null);
    let room = 0;
    return {
      vao, vertices: shape.length / shapeSize,
      load(data: Float32Array, count: number) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        if (count * floats > room) { gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); room = data.length; }
        else gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * floats);
      },
    };
  }
  const markShape = instanced(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), 2, MARK);
  // Marks that never change (the sphere's skin) are sent once.
  const fixedShape = instanced(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), 2, MARK);
  let fixedCount = 0;
  const STEPS = 160;       // enough that a circle filling the window shows no corners
  const strip = new Float32Array((STEPS + 1) * 4);
  for (let i = 0; i <= STEPS; i += 1) strip.set([i / STEPS, -1, i / STEPS, 1], i * 4);
  const curveShape = instanced(strip, 2, CURVE);
  // A peak's skin: a grid round and up, as triangles.
  const [ROUND, UP] = [48, 30];
  const grid: number[] = [];
  for (let j = 0; j < UP; j += 1) for (let i = 0; i < ROUND; i += 1) {
    const [a, b, c, d] = [i / ROUND, (i + 1) / ROUND, j / UP, (j + 1) / UP];
    grid.push(a, c, b, c, a, d, a, d, b, c, b, d);
  }
  const peakShape = instanced(new Float32Array(grid), 2, PEAK);
  const screenVao = gl.createVertexArray()!;
  vaos.push(screenVao);

  function texture(w: number, h: number): Target {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, name, value);
    const f = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f, w, h };
  }
  let targets: { scene: Target; glow: Target[] } | null = null;
  const discard = () => { if (targets) for (const target of [targets.scene, ...targets.glow]) { gl.deleteTexture(target.t); gl.deleteFramebuffer(target.f); } };
  function resize(w: number, h: number) {
    if (targets && targets.scene.w === w && targets.scene.h === h) return targets;
    discard();
    const glow: Target[] = [];
    let [gw, gh] = [w, h];
    for (let i = 0; i < 4; i += 1) {
      gw = Math.max(2, gw >> 1); gh = Math.max(2, gh >> 1);
      glow.push(texture(gw, gh));
    }
    targets = { scene: texture(w, h), glow };
    return targets;
  }
  const bind = (unit: number, t: WebGLTexture) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); };
  const screen = () => { gl.bindVertexArray(screenVao); gl.drawArrays(gl.TRIANGLES, 0, 3); };

  return {
    chip,
    float,
    setFixed(data: Float32Array, count: number) { fixedShape.load(data, count); fixedCount = count; },
    render(frame: NetworkFrame) {
      const { scene, glow } = resize(frame.width, frame.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, scene.f);
      gl.viewport(0, 0, frame.width, frame.height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      for (const [prog, shape, data, count, how] of [
        [marks, fixedShape, null, fixedCount, gl.TRIANGLE_STRIP],
        [peaks, peakShape, frame.peaks, frame.peakCount, gl.TRIANGLES],
        [curves, curveShape, frame.curves, frame.curveCount, gl.TRIANGLE_STRIP],
        [marks, markShape, frame.marks, frame.markCount, gl.TRIANGLE_STRIP],
      ] as const) {
        if (!count) continue;
        gl.useProgram(prog.p);
        gl.uniformMatrix4fv(prog.u('uVP'), false, frame.viewProj);
        gl.uniform3fv(prog.u('uEye'), frame.eye);
        gl.uniform2f(prog.u('uViewport'), frame.width, frame.height);
        gl.uniform1f(prog.u('uPerUnit'), frame.perUnit);
        gl.uniform1f(prog.u('uDensity'), frame.density);
        gl.uniform1f(prog.u('uTime'), frame.time);
        gl.uniform1f(prog.u('uStill'), frame.still ? 1 : 0);
        if (data) shape.load(data, count);
        gl.bindVertexArray(shape.vao);
        gl.drawArraysInstanced(how, 0, shape.vertices, count);
      }
      gl.disable(gl.BLEND);

      // The glow: down through ever smaller pictures, then back up, adding as it goes. Left out where it costs too much.
      if (frame.glow > 0) {
      gl.useProgram(down.p);
      gl.uniform1i(down.u('uTex'), 0);
      glow.forEach((level, i) => {
        const from = i === 0 ? scene : glow[i - 1];
        gl.bindFramebuffer(gl.FRAMEBUFFER, level.f);
        gl.viewport(0, 0, level.w, level.h);
        bind(0, from.t);
        gl.uniform2f(down.u('uPx'), 0.5 / from.w, 0.5 / from.h);
        gl.uniform1f(down.u('uThreshold'), i === 0 ? frame.threshold : 0);
        screen();
      });
      gl.useProgram(up.p);
      gl.uniform1i(up.u('uTex'), 0);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      for (let i = glow.length - 2; i >= 0; i -= 1) {
        const from = glow[i + 1];
        gl.bindFramebuffer(gl.FRAMEBUFFER, glow[i].f);
        gl.viewport(0, 0, glow[i].w, glow[i].h);
        bind(0, from.t);
        gl.uniform2f(up.u('uPx'), 1 / from.w, 1 / from.h);
        screen();
      }
      gl.disable(gl.BLEND);
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, frame.width, frame.height);
      gl.useProgram(final.p);
      bind(0, scene.t); gl.uniform1i(final.u('uScene'), 0);
      bind(1, glow[0].t); gl.uniform1i(final.u('uBloom'), 1);
      gl.uniform4f(final.u('uGround'), frame.centre[0], frame.centre[1], frame.centre[2], frame.width / frame.height);
      gl.uniform3fv(final.u('uInk'), frame.ink);
      gl.uniform3fv(final.u('uLift'), frame.lift);
      gl.uniform3fv(final.u('uAir'), frame.air);
      gl.uniform2f(final.u('uGlow'), frame.glow, frame.time * 60 % 97);
      screen();
      gl.bindVertexArray(null);
    },
    dispose() {
      discard();
      targets = null;
      for (const buffer of buffers) gl.deleteBuffer(buffer);
      for (const vao of vaos) gl.deleteVertexArray(vao);
      for (const p of programs) gl.deleteProgram(p);
      // Give the context back once the canvas has left the page; a canvas that stays is drawn on again.
      window.setTimeout(() => { if (!canvas.isConnected) gl.getExtension('WEBGL_lose_context')?.loseContext(); }, 0);
    },
  };
}
