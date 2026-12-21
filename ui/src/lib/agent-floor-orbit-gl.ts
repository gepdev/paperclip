import type { OrbitCamera } from "./agent-floor-orbit";

/**
 * Draws the orbit view of the agent floor with WebGL 2 and nothing else: no
 * library. The caller says what stands where each frame (pods, projects,
 * lines, lights, characters); this file turns it into pictures. Colours come
 * in as numbers the caller read from the theme, so a shader holds none.
 *
 * On a dark theme light adds up, as it does on a screen in a dark room; on a
 * light theme the same lines and glows are laid over the picture as tints.
 * `additive` in the frame chooses, and every shader mixes through `lit`.
 */

export type OrbitRgb = readonly [number, number, number];

export interface OrbitFrame {
  camera: OrbitCamera;
  /** The picture in device pixels, and device pixels per CSS pixel. */
  width: number;
  height: number;
  dpr: number;
  /** Seconds, for everything that moves by itself. */
  time: number;
  additive: boolean;
  deckRadius: number;
  pitch: number;
  /** The card behind the scene, the deck's surface, the grid's light and the border of a pod. */
  background: OrbitRgb;
  deck: OrbitRgb;
  grid: OrbitRgb;
  border: OrbitRgb;
  /** The projects as lights on the deck and the pods: at most five. */
  lights: readonly { position: readonly [number, number, number]; color: OrbitRgb; strength: number }[];
}

export const MAX_ORBIT_LIGHTS = 5;

/** Floats per instance of each batch, in the order the shaders read them. */
export const POD_FLOATS = 12; // position 3, radius, height, colour 3, pulse, dim, lift, grow
export const CORE_FLOATS = 11; // position 3, radius, colour 3, live, dim, seed, flash
export const LINE_FLOATS = 19; // centre 3, u 3, v 3, from, sweep, colour 4, mode, width, fade, dash
export const GLOW_FLOATS = 10; // position 3, size, colour 4, kind, aux

export const LINE_ARC = 0;
export const LINE_PATH = 1;
export const GLOW_SOFT = 0;
export const GLOW_FLOOR_RING = 1;
export const GLOW_BEAM = 2;
export const GLOW_RING = 3;

/** A growing list of instances. */
export class OrbitBatch {
  data: Float32Array;
  count = 0;
  constructor(readonly floats: number, capacity = 32) {
    this.data = new Float32Array(floats * capacity);
  }
  reset() {
    this.count = 0;
  }
  push(...values: number[]) {
    if ((this.count + 1) * this.floats > this.data.length) {
      const grown = new Float32Array(this.data.length * 2);
      grown.set(this.data);
      this.data = grown;
    }
    this.data.set(values, this.count * this.floats);
    this.count += 1;
  }
}

export interface OrbitTexture {
  texture: WebGLTexture;
  ready: boolean;
}

export type OrbitPainter = (pen: CanvasRenderingContext2D, size: number) => void;

/** Draws an agent's initials in a disc: what stands in for a character whose picture does not load. */
export function orbitInitialsPainter(initials: string, background: string, foreground: string): OrbitPainter {
  return (pen, size) => {
    pen.fillStyle = background;
    pen.beginPath();
    pen.arc(size / 2, size / 2, size * 0.36, 0, 2 * Math.PI);
    pen.fill();
    pen.fillStyle = foreground;
    pen.font = `600 ${Math.round(size * 0.28)}px sans-serif`;
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.fillText(initials, size / 2, size / 2);
  };
}

/**
 * Reads the theme's colours as numbers. `host` is an element of the scene: a
 * colour is resolved there, so custom properties and `color-mix` work, and
 * converted to sRGB by a canvas. `clear` forgets what was read, for a change
 * of theme.
 */
export function createOrbitColors(host: HTMLElement) {
  const probe = document.createElement("span");
  probe.style.display = "none";
  host.appendChild(probe);
  const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const known = new Map<string, OrbitRgb>();
  const read = (css: string): OrbitRgb => {
    const hit = known.get(css);
    if (hit) return hit;
    probe.style.color = css;
    let rgb: OrbitRgb = [0.5, 0.5, 0.5];
    if (pen) {
      pen.clearRect(0, 0, 1, 1);
      pen.fillStyle = getComputedStyle(probe).color;
      pen.fillRect(0, 0, 1, 1);
      const [r, g, b] = pen.getImageData(0, 0, 1, 1).data;
      rgb = [r! / 255, g! / 255, b! / 255];
    }
    known.set(css, rgb);
    return rgb;
  };
  return {
    read,
    /** The same colour as a CSS value a canvas understands. */
    css(value: string): string {
      const [r, g, b] = read(value);
      return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
    },
    clear: () => known.clear(),
    dispose: () => probe.remove(),
  };
}

export interface OrbitAvatar {
  texture: WebGLTexture;
  /** Where the character's feet stand. */
  position: readonly [number, number, number];
  size: number;
  /** 0..1: how visible it is. */
  alpha: number;
  /** The light around a working character and how strong it is. */
  glow: OrbitRgb;
  glowStrength: number;
}

const FRAME = `
layout(std140) uniform Frame {
  mat4 uVP;
  vec4 uRight;    // w: aspect / focal
  vec4 uUp;       // w: 1 / focal
  vec4 uBack;
  vec4 uEye;
  vec4 uView;     // picture in pixels, deck radius, cell pitch
  vec4 uBg;
  vec4 uDeck;
  vec4 uGrid;
  vec4 uBorder;
  vec4 uLightPos[5];
  vec4 uLightCol[5];
  vec4 uMisc;     // lights, time, additive, pixels per CSS pixel
};
#define uTime uMisc.y
#define uAdd uMisc.z
vec3 lit(vec3 base, vec3 c, float a) { return mix(mix(base, c, clamp(a, 0.0, 1.0)), base + c * a, uAdd); }
vec3 projectLight(vec3 col, vec3 p, vec3 n) {
  for (int i = 0; i < 5; i++) {
    if (float(i) >= uMisc.x) break;
    vec3 l = uLightPos[i].xyz - p;
    float d2 = dot(l, l);
    col = lit(col, uLightCol[i].rgb, uLightCol[i].a * max(dot(n, l * inversesqrt(d2)), 0.0) / (1.0 + d2 * 0.45));
  }
  return col;
}
`;
const HEAD = `#version 300 es
precision highp float;
${FRAME}`;

/* The card, a grid far below the deck with lights running along its lines, and stars over the horizon. */
const BACKGROUND_VS = `${HEAD}
out vec2 vNdc;
void main() {
  vNdc = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  gl_Position = vec4(vNdc, 0.0, 1.0);
}`;
const BACKGROUND_FS = `${HEAD}
in vec2 vNdc;
out vec4 o;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float gridLine(vec2 g, float limit) {
  vec2 w = fwidth(g);
  vec2 a = abs(fract(g - 0.5) - 0.5) / max(w, vec2(1e-5));
  return (1.0 - min(min(a.x, a.y), 1.0)) * (1.0 - smoothstep(limit * 0.4, limit, max(w.x, w.y)));
}
/* A light that runs along some of the lines: where on its line this point is, and which line. */
float runner(float along, float line, float nearLine) {
  float pick = hash(vec2(line, 7.0));
  if (pick < 0.82) return 0.0;
  float way = pick < 0.91 ? 1.0 : -1.0;
  float head = (fract(pick * 31.0 + uTime * (0.035 + pick * 0.02)) * 2.0 - 1.0) * 60.0 * way;
  float behind = (head - along) * way;
  return behind > 0.0 ? exp(-behind * 0.55) * nearLine : 0.0;
}
void main() {
  vec3 rd = normalize(-uBack.xyz + uRight.xyz * vNdc.x * uRight.w + uUp.xyz * vNdc.y * uUp.w);
  vec3 col = uBg.rgb;
  float plane = -4.0;
  float horizon = smoothstep(0.0, 0.1, -rd.y);
  if (rd.y < -1e-3) {
    float t = (plane - uEye.y) / rd.y;
    vec3 p = uEye.xyz + rd * t;
    float cell = uView.w * 2.0;
    vec2 g = p.xz / cell;
    float reach = length(p.xz);
    float fade = exp(-reach / (uView.z * 3.2 + 8.0)) * horizon;
    float mesh = gridLine(g, 0.9) * 0.55 + gridLine(g * 2.0, 0.6) * 0.12;
    col = lit(col, uGrid.rgb, mesh * fade);
    // The scene's own light on the grid below it.
    col = lit(col, uGrid.rgb, 0.2 * exp(-reach * reach / (uView.z * uView.z * 2.2)));
    for (int i = 0; i < 5; i++) {
      if (float(i) >= uMisc.x) break;
      vec2 away = p.xz - uLightPos[i].xz;
      col = lit(col, uLightCol[i].rgb, 0.16 * uLightCol[i].a * exp(-dot(away, away) * 0.045));
    }
    vec2 w = fwidth(g);
    vec2 a = 1.0 - min(abs(fract(g - 0.5) - 0.5) / max(w, vec2(1e-5)), 1.0);
    float run = runner(p.x, floor(g.y + 0.5), a.y) + runner(p.z, floor(g.x + 0.5) + 100.0, a.x);
    col = lit(col, mix(uGrid.rgb, vec3(1.0), 0.35 * uAdd), run * fade * 1.6);
  } else {
    col = lit(col, uGrid.rgb, 0.06);
  }
  // A band of light where the grid meets the sky, and the stars above it.
  col = lit(col, uGrid.rgb, 0.3 * exp(-abs(rd.y) * 26.0));
  vec2 sky = vec2(atan(rd.z, rd.x), asin(clamp(rd.y, -1.0, 1.0))) * 46.0;
  vec2 id = floor(sky);
  float pick = hash(id);
  vec2 at = fract(sky) - 0.5 - (vec2(hash(id + 1.3), hash(id + 2.7)) - 0.5) * 0.7;
  float star = step(0.9, pick) * smoothstep(0.1, 0.0, length(at)) * (0.55 + 0.45 * sin(uTime * (0.6 + pick * 2.0) + pick * 40.0));
  col = lit(col, mix(uGrid.rgb, vec3(1.0), 0.6 * uAdd), star * (1.0 - horizon) * 0.8);
  // Toward its lower edge the picture is the card again, where the legend begins.
  col = mix(uBg.rgb, col, smoothstep(-1.0, -0.72, vNdc.y));
  o = vec4(col, 1.0);
}`;

/* The deck: a disc with the outline of every cell, lit by the projects above it. */
const DECK_VS = `${HEAD}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
out vec3 vWorld;
out vec3 vNormal;
void main() {
  vWorld = vec3(aPos.x * uView.z, aPos.y * 0.26, aPos.z * uView.z);
  vNormal = aNormal;
  gl_Position = uVP * vec4(vWorld, 1.0);
}`;
const DECK_FS = `${HEAD}
in vec3 vWorld;
in vec3 vNormal;
out vec4 o;
/* How far a point is from the edge of its cell: 0 on the edge, 0.5 in the middle. Cells are one unit apart. */
float cellEdge(vec2 p) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec4 c = floor(vec4(p, p - vec2(0.5, 0.8660254)) / s.xyxy) + 0.5;
  vec4 h = vec4(p - c.xy * s, p - (c.zw + vec2(0.5, 0.5)) * s);
  vec2 l = abs(dot(h.xy, h.xy) < dot(h.zw, h.zw) ? h.xy : h.zw);
  return 0.5 - max(dot(l, s * 0.5), l.x);
}
void main() {
  vec3 n = normalize(vNormal);
  vec3 col;
  if (n.y > 0.5) {
    vec2 p = vWorld.xz / uView.w;
    float e = cellEdge(p);
    float line = 1.0 - smoothstep(0.0, fwidth(e) * 1.5 + 0.012, e);
    float r = length(vWorld.xz) / uView.z;
    col = uDeck.rgb;
    col = lit(col, uGrid.rgb, line * 0.3 * (1.0 - smoothstep(0.9, 0.97, r)));
    col = projectLight(col, vWorld, n);
    col = lit(col, uGrid.rgb, smoothstep(0.972, 0.984, r) * 0.9);
  } else {
    float band = smoothstep(-0.26, 0.0, vWorld.y);
    col = mix(uDeck.rgb, uGrid.rgb, 0.22 + 0.3 * band);
    col = lit(col, uGrid.rgb, 0.35 * band * band);
  }
  o = vec4(col, 1.0);
}`;

/* A pod: a hexagonal column in its agent's state colour, as tall as the agent's spend. */
const POD_VS = `${HEAD}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aLocal;
layout(location = 3) in vec3 iPos;
layout(location = 4) in vec2 iSize;
layout(location = 5) in vec3 iColor;
layout(location = 6) in vec4 iFx;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vLocal;
out vec3 vColor;
out vec4 vFx;
void main() {
  vWorld = iPos + vec3(aPos.x * iSize.x, aPos.y * iSize.y * iFx.w, aPos.z * iSize.x);
  vNormal = aNormal;
  vLocal = aLocal;
  vColor = iColor;
  vFx = iFx;
  gl_Position = uVP * vec4(vWorld, 1.0);
}`;
const POD_FS = `${HEAD}
in vec3 vWorld;
in vec3 vNormal;
in vec2 vLocal;
in vec3 vColor;
in vec4 vFx;
out vec4 o;
void main() {
  vec3 n = normalize(vNormal);
  float pulse = vFx.x;
  vec3 col;
  if (n.y > 0.5) {
    float e = 0.8660254 - max(abs(vLocal.x), dot(abs(vLocal), vec2(0.5, 0.8660254)));
    float rim = 1.0 - smoothstep(0.05, 0.05 + fwidth(e) * 1.5, e);
    col = mix(uBg.rgb, vColor, 0.24);
    // Where the character stands.
    col *= 1.0 - 0.16 * (1.0 - smoothstep(0.1, 0.55, length(vLocal)));
    col = lit(col, vColor, pulse * (0.2 + 0.14 * sin(uTime * 3.9)));
    col = projectLight(col, vWorld, n);
    col = mix(col, mix(uBorder.rgb, vColor, 0.6), rim);
    col += uAdd * vColor * rim * (0.3 + 0.5 * pulse);
  } else {
    float facing = dot(n.xz, normalize(vec2(-0.6, 0.8))) * 0.5 + 0.5;
    col = mix(uBg.rgb, vColor, mix(0.34, 0.58, facing));
    col *= 0.86 + 0.14 * vLocal.y;
    col = projectLight(col, vWorld, n);
    // A flying pod glows along its lower edge.
    col = lit(col, vColor, vFx.z * 0.8 * (1.0 - smoothstep(0.0, 0.5, vLocal.y)));
  }
  col = mix(col, uDeck.rgb, vFx.y * 0.72);
  o = vec4(col, 1.0);
}`;

/* A project: a sphere of light in the project's colour whose surface drifts. Drawn on a square that faces the camera. */
const CORE_VS = `${HEAD}
layout(location = 0) in vec2 aQuad;
layout(location = 1) in vec4 iPos;
layout(location = 2) in vec3 iColor;
layout(location = 3) in vec4 iFx;
out vec2 vQuad;
out vec3 vColor;
out vec4 vFx;
void main() {
  vQuad = aQuad;
  vColor = iColor;
  vFx = iFx;
  gl_Position = uVP * vec4(iPos.xyz + (uRight.xyz * aQuad.x + uUp.xyz * aQuad.y) * iPos.w, 1.0);
}`;
const CORE_FS = `${HEAD}
in vec2 vQuad;
in vec3 vColor;
in vec4 vFx;
out vec4 o;
float hash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float drift(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
void main() {
  float r = length(vQuad);
  float edge = fwidth(r);
  if (r > 1.0) discard;
  float z = sqrt(1.0 - r * r);
  vec3 n = vec3(vQuad, z);
  float turn = uTime * 0.22 + vFx.z * 6.2831853;
  vec3 q = vec3(n.x * cos(turn) + n.z * sin(turn), n.y, n.z * cos(turn) - n.x * sin(turn));
  float bands = drift(q * 2.3 + vec3(0.0, uTime * 0.07, vFx.z * 9.0)) * 0.65 + drift(q * 5.1 - vec3(uTime * 0.05)) * 0.35;
  float live = vFx.x;
  vec3 col = vColor * (0.5 + 0.75 * bands);
  col *= 0.8 + 0.2 * dot(n, normalize(vec3(-0.4, 0.7, 0.6)));
  col = lit(col, mix(vColor, vec3(1.0), 0.55), pow(1.0 - z, 2.2) * 0.85);
  col *= 1.0 + live * (0.16 + 0.12 * sin(uTime * 3.9)) + vFx.w * 0.9;
  col = mix(col, uBg.rgb, vFx.y * 0.7);
  float a = 1.0 - smoothstep(1.0 - edge * 1.5, 1.0, r);
  o = vec4(col * a, a);
}`;

/*
 * A line of a set width in pixels along a curve: part of a circle (an orbit,
 * a trail, a ring of progress) or a path from one point to another that may
 * arch. It can fade from its head to its tail and carry marks that run along it.
 */
const LINE_VS = `${HEAD}
layout(location = 0) in vec2 aLine;
layout(location = 1) in vec3 iC;
layout(location = 2) in vec3 iU;
layout(location = 3) in vec3 iV;
layout(location = 4) in vec2 iArc;
layout(location = 5) in vec4 iColor;
layout(location = 6) in vec4 iStyle;
out float vT;
out float vSide;
out vec4 vColor;
out vec4 vStyle;
vec3 at(float s) {
  if (iStyle.x < 0.5) return iC + iU * cos(s) + iV * sin(s);
  return iC + iU * s + iV * (4.0 * s * (1.0 - s));
}
void main() {
  float s = iArc.x + iArc.y * aLine.x;
  float ahead = iArc.y < 0.0 ? -0.004 : 0.004;
  vec4 here = uVP * vec4(at(s), 1.0);
  vec4 next = uVP * vec4(at(s + ahead), 1.0);
  vec2 along = (next.xy / next.w - here.xy / here.w) * uView.xy;
  along = length(along) > 1e-6 ? normalize(along) : vec2(1.0, 0.0);
  here.xy += vec2(-along.y, along.x) * aLine.y * iStyle.y * uMisc.w / uView.xy * here.w;
  vT = aLine.x;
  vSide = aLine.y;
  vColor = iColor;
  vStyle = iStyle;
  gl_Position = here;
}`;
const LINE_FS = `${HEAD}
in float vT;
in float vSide;
in vec4 vColor;
in vec4 vStyle;
out vec4 o;
void main() {
  float a = vColor.a * (1.0 - smoothstep(0.45, 1.0, abs(vSide)));
  if (vStyle.z > 0.0) a *= pow(1.0 - vT, vStyle.z);
  if (vStyle.w > 0.0) a *= mix(0.25, 1.0, step(0.55, fract(vT * vStyle.w - uTime * 1.1)));
  o = vec4(vColor.rgb * a, a * (1.0 - uAdd));
}`;

/* Light without a body: a soft glow, a ring on the floor or toward the camera, a beam that stands up. */
const GLOW_VS = `${HEAD}
layout(location = 0) in vec2 aQuad;
layout(location = 1) in vec4 iPos;
layout(location = 2) in vec4 iColor;
layout(location = 3) in vec2 iKind;
out vec2 vQuad;
out vec4 vColor;
out float vKind;
void main() {
  vec3 shift;
  if (iKind.x > 0.5 && iKind.x < 1.5) shift = vec3(aQuad.x, 0.0, aQuad.y) * iPos.w;
  else if (iKind.x > 1.5 && iKind.x < 2.5) shift = normalize(vec3(uRight.x, 0.0, uRight.z)) * aQuad.x * iPos.w + vec3(0.0, (aQuad.y * 0.5 + 0.5) * iKind.y, 0.0);
  else shift = (uRight.xyz * aQuad.x + uUp.xyz * aQuad.y) * iPos.w;
  vQuad = aQuad;
  vColor = iColor;
  vKind = iKind.x;
  gl_Position = uVP * vec4(iPos.xyz + shift, 1.0);
}`;
const GLOW_FS = `${HEAD}
in vec2 vQuad;
in vec4 vColor;
in float vKind;
out vec4 o;
void main() {
  float r = length(vQuad);
  float a;
  if (vKind < 0.5) a = pow(max(0.0, 1.0 - r), 2.4);
  else if (vKind > 1.5 && vKind < 2.5) a = pow(1.0 - abs(vQuad.x), 2.0) * pow(1.0 - (vQuad.y * 0.5 + 0.5), 1.5);
  else a = smoothstep(0.74, 0.84, r) * (1.0 - smoothstep(0.9, 1.0, r));
  a *= vColor.a;
  o = vec4(vColor.rgb * a, a * (1.0 - uAdd));
}`;

/* A character: its picture on a square that faces the camera and stands on its pod. */
const AVATAR_VS = `${HEAD}
layout(location = 0) in vec2 aQuad;
uniform vec4 uPlace;
out vec2 vUv;
void main() {
  // A margin around the picture leaves room for the light around a working character.
  vec2 q = aQuad * 1.15;
  vUv = q * 0.5 + 0.5;
  gl_Position = uVP * vec4(uPlace.xyz + (uRight.xyz * q.x * 0.5 + uUp.xyz * (q.y * 0.5 + 0.5)) * uPlace.w, 1.0);
}`;
const AVATAR_FS = `${HEAD}
in vec2 vUv;
uniform sampler2D uTex;
uniform vec4 uGlow;
uniform float uAlpha;
out vec4 o;
vec4 pick(vec2 uv) {
  vec2 inside = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  return texture(uTex, uv) * inside.x * inside.y;
}
void main() {
  vec4 c = pick(vUv);
  if (uGlow.a > 0.0) {
    float around = 0.0;
    for (int i = 0; i < 8; i++) {
      float angle = float(i) * 0.7853982;
      vec2 d = vec2(cos(angle), sin(angle));
      around = max(around, max(pick(vUv + d * 0.035).a, pick(vUv + d * 0.07).a * 0.55));
    }
    float halo = around * (1.0 - c.a) * uGlow.a;
    c = vec4(c.rgb + uGlow.rgb * halo, c.a + halo * (1.0 - uAdd * 0.6));
  }
  c *= uAlpha;
  if (c.a < 0.02 && dot(c.rgb, vec3(1.0)) < 0.02) discard;
  o = c;
}`;

function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`Agent floor shader: ${gl.getShaderInfoLog(shader)}`);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Agent floor program: ${gl.getProgramInfoLog(program)}`);
  const block = gl.getUniformBlockIndex(program, "Frame");
  if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, block, 0);
  return program;
}

/** A hexagonal column of corner radius 1 and height 1, corners toward ±z: position, normal, and where on its face a point lies. */
function podMesh(): Float32Array {
  const corners = Array.from({ length: 6 }, (_, index) => {
    const angle = Math.PI / 2 + (index * Math.PI) / 3;
    return [Math.cos(angle), Math.sin(angle)] as const;
  });
  const out: number[] = [];
  corners.forEach(([x, z], index) => {
    const [nx, nz] = corners[(index + 1) % 6]!;
    out.push(0, 1, 0, 0, 1, 0, 0, 0, x, 1, z, 0, 1, 0, x, z, nx, 1, nz, 0, 1, 0, nx, nz);
    const [ox, oz] = [(x + nx) / 2, (z + nz) / 2];
    const length = Math.hypot(ox, oz);
    const normal = [ox / length, 0, oz / length];
    const side = (px: number, py: number, pz: number, u: number) => out.push(px, py, pz, ...normal, u, py);
    side(x, 0, z, 0); side(nx, 0, nz, 1); side(nx, 1, nz, 1);
    side(x, 0, z, 0); side(nx, 1, nz, 1); side(x, 1, z, 0);
  });
  return new Float32Array(out);
}

/** A disc of radius 1 at height 0 with a rim that reaches down to -1: position and normal. */
function deckMesh(): Float32Array {
  const out: number[] = [];
  const steps = 96;
  for (let step = 0; step < steps; step += 1) {
    const [a, b] = [(step / steps) * 2 * Math.PI, ((step + 1) / steps) * 2 * Math.PI];
    const [ax, az, bx, bz] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
    out.push(0, 0, 0, 0, 1, 0, ax, 0, az, 0, 1, 0, bx, 0, bz, 0, 1, 0);
    out.push(ax, 0, az, ax, 0, az, bx, 0, bz, bx, 0, bz, bx, -1, bz, bx, 0, bz);
    out.push(ax, 0, az, ax, 0, az, bx, -1, bz, bx, 0, bz, ax, -1, az, ax, 0, az);
  }
  return new Float32Array(out);
}

const LINE_STEPS = 56;
function lineMesh(): Float32Array {
  const out: number[] = [];
  for (let step = 0; step <= LINE_STEPS; step += 1) out.push(step / LINE_STEPS, -1, step / LINE_STEPS, 1);
  return new Float32Array(out);
}

const QUAD = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);

export interface OrbitRenderer {
  /** The texture of a picture, loaded once: empty until it is there. `fallback` draws one in place of a picture that cannot be loaded. */
  texture(url: string, fallback: OrbitPainter): OrbitTexture;
  begin(frame: OrbitFrame): void;
  pods(batch: OrbitBatch): void;
  cores(batch: OrbitBatch): void;
  avatars(list: readonly OrbitAvatar[]): void;
  lines(batch: OrbitBatch): void;
  glows(batch: OrbitBatch): void;
  dispose(): void;
}

/**
 * The renderer for one canvas, or null where the browser gives no WebGL 2.
 * `onAsset` is called when a picture has arrived, for a caller that only
 * draws when something changed.
 */
export function createOrbitRenderer(canvas: HTMLCanvasElement, onAsset: () => void): OrbitRenderer | null {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "low-power" });
  } catch {
    gl = null;
  }
  if (!gl) return null;
  const context = gl;

  const frameData = new Float32Array(100);
  const frameBuffer = context.createBuffer()!;
  context.bindBuffer(context.UNIFORM_BUFFER, frameBuffer);
  context.bufferData(context.UNIFORM_BUFFER, frameData.byteLength, context.DYNAMIC_DRAW);
  context.bindBufferBase(context.UNIFORM_BUFFER, 0, frameBuffer);

  /** A mesh drawn once per instance of a batch. `mesh` and `instance` list the sizes of their attributes in order. */
  function instanced(vertex: string, fragment: string, mesh: Float32Array, meshSizes: readonly number[], instanceSizes: readonly number[], mode: number) {
    const program = compile(context, vertex, fragment);
    const vao = context.createVertexArray()!;
    context.bindVertexArray(vao);
    const meshBuffer = context.createBuffer()!;
    context.bindBuffer(context.ARRAY_BUFFER, meshBuffer);
    context.bufferData(context.ARRAY_BUFFER, mesh, context.STATIC_DRAW);
    const meshStride = meshSizes.reduce((sum, size) => sum + size, 0);
    let location = 0;
    let offset = 0;
    for (const size of meshSizes) {
      context.enableVertexAttribArray(location);
      context.vertexAttribPointer(location, size, context.FLOAT, false, meshStride * 4, offset * 4);
      location += 1;
      offset += size;
    }
    const instanceBuffer = context.createBuffer()!;
    context.bindBuffer(context.ARRAY_BUFFER, instanceBuffer);
    const stride = instanceSizes.reduce((sum, size) => sum + size, 0);
    offset = 0;
    for (const size of instanceSizes) {
      context.enableVertexAttribArray(location);
      context.vertexAttribPointer(location, size, context.FLOAT, false, stride * 4, offset * 4);
      context.vertexAttribDivisor(location, 1);
      location += 1;
      offset += size;
    }
    context.bindVertexArray(null);
    const vertices = mesh.length / meshStride;
    let capacity = 0;
    return (data: Float32Array, count: number) => {
      if (count === 0 && instanceSizes.length > 0) return;
      context.useProgram(program);
      context.bindVertexArray(vao);
      if (instanceSizes.length > 0) {
        context.bindBuffer(context.ARRAY_BUFFER, instanceBuffer);
        if (data.byteLength > capacity) {
          context.bufferData(context.ARRAY_BUFFER, data, context.DYNAMIC_DRAW);
          capacity = data.byteLength;
        } else {
          context.bufferSubData(context.ARRAY_BUFFER, 0, data, 0, count * stride);
        }
        context.drawArraysInstanced(mode, 0, vertices, count);
      } else {
        context.drawArrays(mode, 0, vertices);
      }
      context.bindVertexArray(null);
    };
  }

  let drawBackground: () => void;
  let drawDeck: ReturnType<typeof instanced>;
  let drawPods: ReturnType<typeof instanced>;
  let drawCores: ReturnType<typeof instanced>;
  let drawLines: ReturnType<typeof instanced>;
  let drawGlows: ReturnType<typeof instanced>;
  let avatarProgram: WebGLProgram;
  let avatarVao: WebGLVertexArrayObject;
  try {
    const backgroundProgram = compile(context, BACKGROUND_VS, BACKGROUND_FS);
    const backgroundVao = context.createVertexArray()!;
    drawBackground = () => {
      context.useProgram(backgroundProgram);
      context.bindVertexArray(backgroundVao);
      context.drawArrays(context.TRIANGLES, 0, 3);
    };
    drawDeck = instanced(DECK_VS, DECK_FS, deckMesh(), [3, 3], [], context.TRIANGLES);
    drawPods = instanced(POD_VS, POD_FS, podMesh(), [3, 3, 2], [3, 2, 3, 4], context.TRIANGLES);
    drawCores = instanced(CORE_VS, CORE_FS, QUAD, [2], [4, 3, 4], context.TRIANGLE_STRIP);
    drawLines = instanced(LINE_VS, LINE_FS, lineMesh(), [2], [3, 3, 3, 2, 4, 4], context.TRIANGLE_STRIP);
    drawGlows = instanced(GLOW_VS, GLOW_FS, QUAD, [2], [4, 4, 2], context.TRIANGLE_STRIP);
    avatarProgram = compile(context, AVATAR_VS, AVATAR_FS);
    avatarVao = context.createVertexArray()!;
    context.bindVertexArray(avatarVao);
    context.bindBuffer(context.ARRAY_BUFFER, context.createBuffer());
    context.bufferData(context.ARRAY_BUFFER, QUAD, context.STATIC_DRAW);
    context.enableVertexAttribArray(0);
    context.vertexAttribPointer(0, 2, context.FLOAT, false, 0, 0);
    context.bindVertexArray(null);
  } catch (error) {
    console.error(error);
    return null;
  }
  const avatarPlace = context.getUniformLocation(avatarProgram, "uPlace");
  const avatarGlow = context.getUniformLocation(avatarProgram, "uGlow");
  const avatarAlpha = context.getUniformLocation(avatarProgram, "uAlpha");

  const textures = new Map<string, OrbitTexture>();
  let disposed = false;
  function upload(texture: WebGLTexture, source: TexImageSource) {
    context.bindTexture(context.TEXTURE_2D, texture);
    context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, true);
    context.pixelStorei(context.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    context.texImage2D(context.TEXTURE_2D, 0, context.RGBA, context.RGBA, context.UNSIGNED_BYTE, source);
    context.generateMipmap(context.TEXTURE_2D);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR_MIPMAP_LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
  }

  return {
    texture(url, fallback) {
      const known = textures.get(url);
      if (known) return known;
      const entry: OrbitTexture = { texture: context.createTexture()!, ready: false };
      textures.set(url, entry);
      context.bindTexture(context.TEXTURE_2D, entry.texture);
      context.texImage2D(context.TEXTURE_2D, 0, context.RGBA, 1, 1, 0, context.RGBA, context.UNSIGNED_BYTE, new Uint8Array(4));
      const image = new Image();
      image.decoding = "async";
      image.onload = () => {
        if (disposed) return;
        upload(entry.texture, image);
        entry.ready = true;
        onAsset();
      };
      image.onerror = () => {
        if (disposed) return;
        const drawn = document.createElement("canvas");
        drawn.width = drawn.height = 128;
        const pen = drawn.getContext("2d");
        if (pen) fallback(pen, 128);
        upload(entry.texture, drawn);
        entry.ready = true;
        onAsset();
      };
      image.src = url;
      return entry;
    },
    begin(frame) {
      const { camera } = frame;
      frameData.set(camera.viewProj, 0);
      frameData.set([...camera.right, camera.aspect / camera.focal], 16);
      frameData.set([...camera.up, 1 / camera.focal], 20);
      frameData.set([...camera.back, 0], 24);
      frameData.set([...camera.position, 0], 28);
      frameData.set([frame.width, frame.height, frame.deckRadius, frame.pitch], 32);
      frameData.set([...frame.background, 1], 36);
      frameData.set([...frame.deck, 1], 40);
      frameData.set([...frame.grid, 1], 44);
      frameData.set([...frame.border, 1], 48);
      const lights = frame.lights.slice(0, MAX_ORBIT_LIGHTS);
      lights.forEach((light, index) => {
        frameData.set([...light.position, 0], 52 + index * 4);
        frameData.set([...light.color, light.strength], 72 + index * 4);
      });
      frameData.set([lights.length, frame.time, frame.additive ? 1 : 0, frame.dpr], 92);
      context.bindBuffer(context.UNIFORM_BUFFER, frameBuffer);
      context.bufferSubData(context.UNIFORM_BUFFER, 0, frameData);
      context.viewport(0, 0, frame.width, frame.height);
      context.disable(context.CULL_FACE);
      context.disable(context.BLEND);
      context.disable(context.DEPTH_TEST);
      context.depthMask(true);
      context.clear(context.DEPTH_BUFFER_BIT);
      drawBackground();
      context.enable(context.DEPTH_TEST);
      context.depthFunc(context.LEQUAL);
      drawDeck(frameData, 0);
    },
    pods(batch) {
      context.disable(context.BLEND);
      context.depthMask(true);
      drawPods(batch.data, batch.count);
    },
    cores(batch) {
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      context.depthMask(true);
      drawCores(batch.data, batch.count);
    },
    avatars(list) {
      if (list.length === 0) return;
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      context.depthMask(true);
      context.useProgram(avatarProgram);
      context.bindVertexArray(avatarVao);
      context.activeTexture(context.TEXTURE0);
      for (const avatar of list) {
        context.bindTexture(context.TEXTURE_2D, avatar.texture);
        context.uniform4f(avatarPlace, avatar.position[0], avatar.position[1], avatar.position[2], avatar.size);
        context.uniform4f(avatarGlow, avatar.glow[0], avatar.glow[1], avatar.glow[2], avatar.glowStrength);
        context.uniform1f(avatarAlpha, avatar.alpha);
        context.drawArrays(context.TRIANGLE_STRIP, 0, 4);
      }
      context.bindVertexArray(null);
    },
    lines(batch) {
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      context.depthMask(false);
      drawLines(batch.data, batch.count);
      context.depthMask(true);
    },
    glows(batch) {
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      context.depthMask(false);
      drawGlows(batch.data, batch.count);
      context.depthMask(true);
    },
    dispose() {
      disposed = true;
      // Give the context back once the canvas has left the page; a canvas that stays is drawn on again.
      window.setTimeout(() => { if (!canvas.isConnected) context.getExtension("WEBGL_lose_context")?.loseContext(); }, 0);
    },
  };
}
