import { clamp, cross, dot, ease, unit, type NetworkCap, type NetworkScene, type NetworkSpot, type Vec } from "./agent-floor-network-scene";

// The eye of the network view. The sphere faces the viewer: a drag turns it a little and it comes back, zooming
// keeps what is under the pointer under it, and it sways slowly when left alone. To look at a peak the eye leaves
// its place in front of the sphere and comes down beside the peak, low enough to see it stand against the horizon,
// then circles it slowly. No page and no drawing here: numbers in, numbers out.

type Turn = [number, number, number, number];
interface Pose { q: Turn; at: Vec; axis: Vec }
interface Rest { yaw: number; pitch: number; zoom: number; panX: number; panY: number }

export interface NetworkCamera {
  viewProj: Float32Array;
  eye: Vec;
  right: Vec;
  up: Vec;
  back: Vec;
  focal: number;
  aspect: number;
  shift: [number, number];
  /** The part of the picture that nothing lies over. */
  room: [number, number];
  base: number;
  radius: number;
  /** Where the sphere stands in the picture and how large, for the ground behind it. */
  centre: Vec;
  width: number;
  height: number;
}

const FOV = (26 * Math.PI) / 180;
const NEAR_FOV = (42 * Math.PI) / 180;
const REST: Rest = { yaw: 0, pitch: 0, zoom: 1, panX: 0, panY: 0 };
/** How far round from the eye a peak stands, in radians: less looks down on it, more hides its foot. */
const LEAN = 0.74;
const FLIGHT_SECONDS = 1.7;
const MAX_YAW = 0.3;
const MAX_PITCH = 0.25;

const mixed = (a: number, b: number, t: number) => a + (b - a) * t;
/** A turn is four numbers, a quaternion. */
const turnBy = (axis: Vec, angle: number): Turn => {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};
/** First `a`, then `b`. */
const then = (b: Turn, a: Turn): Turn => [
  b[3] * a[0] + b[0] * a[3] + b[1] * a[2] - b[2] * a[1],
  b[3] * a[1] - b[0] * a[2] + b[1] * a[3] + b[2] * a[0],
  b[3] * a[2] + b[0] * a[1] - b[1] * a[0] + b[2] * a[3],
  b[3] * a[3] - b[0] * a[0] - b[1] * a[1] - b[2] * a[2],
];
function between(a: Turn, b: Turn, t: number): Turn {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const to = d < 0 ? b.map((v) => -v) : b;
  d = Math.min(1, Math.abs(d));
  const angle = Math.acos(d);
  const [p, q] = angle < 1e-3 ? [1 - t, t] : [Math.sin((1 - t) * angle) / Math.sin(angle), Math.sin(t * angle) / Math.sin(angle)];
  const out = a.map((v, i) => v * p + to[i] * q);
  const l = Math.hypot(...out);
  return out.map((v) => v / l) as Turn;
}
/** The world's direction that a direction of the picture stands for, under a turn. */
function outOf(q: Turn, v: Vec): Vec {
  const u: Vec = [-q[0], -q[1], -q[2]];
  const c = cross(u, v).map((x) => 2 * x) as Vec;
  const e = cross(u, c);
  return v.map((x, i) => x + q[3] * c[i] + e[i]) as Vec;
}
/** The least turn that sets `axis` upright in the picture, leaning away from the eye. */
function upright(axis: Vec): Turn {
  const aim: Vec = [0, Math.sin(LEAN), Math.cos(LEAN)];
  const around = cross(axis, aim);
  return turnBy(unit(around), Math.atan2(Math.hypot(...around), dot(axis, aim)));
}

export function createNetworkView(still: boolean) {
  const view = { ...REST, dragging: false, idle: 0, goal: null as { from: Rest; to: Rest; t: number } | null, calm: 1, swayAt: 0, card: 0 };
  const flight = { on: false, raw: 0, amount: 0, t: 1, from: null as Pose | null, to: null as Pose | null, near: 1, orbit: 0, swing: 0 };
  let camera: NetworkCamera | null = null;

  function poseNow(): Pose {
    const { from, to } = flight as { from: Pose; to: Pose };
    const k = ease(flight.t);
    return {
      q: between(from.q, to.q, k),
      at: from.at.map((v, i) => mixed(v, to.at[i], k)) as Vec,
      axis: unit(from.axis.map((v, i) => mixed(v, to.axis[i], k)) as Vec),
    };
  }
  function go(to: Partial<Rest>) {
    view.goal = { from: { yaw: view.yaw, pitch: view.pitch, zoom: view.zoom, panX: view.panX, panY: view.panY }, to: { ...REST, ...to }, t: 0 };
  }

  return {
    view,
    flight,
    get camera() { return camera; },
    go,
    /** Down beside a peak that stands `high` over its foot. */
    flyTo(foot: Vec, high: number) {
      const axis = unit(foot);
      const next: Pose = { q: upright(axis), axis, at: foot.map((v, i) => v + axis[i] * high * 0.42) as Vec };
      const passing = flight.to !== null && (flight.on || flight.raw > 0.02);
      flight.from = passing ? poseNow() : next;
      flight.to = next;
      flight.t = passing ? 0 : 1;
      flight.on = true;
      flight.near = 1;
      if (!passing) { flight.orbit = 0; flight.swing = 0; }
      go({});
    },
    land() { flight.on = false; },
    /** Brings a dial up close: the picture is enlarged and moved, hardly turned, so nothing comes to lie over anything else. */
    nearTo(cap: NetworkCap) {
      if (!camera) return;
      const { room, base } = camera;
      const small = Math.min(room[0], room[1]);
      const zoom = clamp((0.2 * small) / (Math.sin(cap.reach) * base), 1.25, 2.1);
      const yaw = clamp(Math.atan2(cap.centre[0], cap.centre[2]), -MAX_YAW, MAX_YAW);
      const pitch = clamp(Math.asin(cap.centre[1]), -MAX_PITCH, MAX_PITCH);
      const back: Vec = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
      const right: Vec = [Math.cos(yaw), 0, -Math.sin(yaw)];
      const up = cross(back, right);
      const [x, y] = [dot(cap.centre, right), dot(cap.centre, up)];
      const far = Math.hypot(x, y) || 1;
      // A little off the middle, on its own side: that leaves the agents it is joined to in the picture.
      const aside = 0.05 * small;
      go({ zoom, yaw, pitch, panX: (x / far) * aside - x * base * zoom * 1.08, panY: (-y / far) * aside + y * base * zoom * 1.08 });
    },
    drag(dx: number, dy: number) {
      // Beside a peak a drag circles it; zoomed in it moves the picture; at its own size it turns the sphere a little.
      if (flight.on) flight.orbit += dx * 0.006;
      else if (view.zoom > 1.05) { view.panX += dx; view.panY += dy; }
      else {
        view.yaw = clamp(view.yaw - dx * 0.003, -MAX_YAW, MAX_YAW);
        view.pitch = clamp(view.pitch + dy * 0.003, -MAX_PITCH, MAX_PITCH);
      }
      view.goal = null;
      view.idle = 0;
    },
    /** The arrow keys: `x` and `y` are -1, 0 or 1. The sphere then stays turned for a while. */
    nudge(x: number, y: number) {
      if (flight.on) { flight.orbit += x * 0.15; return; }
      view.goal = null;
      if (view.zoom > 1.05) { view.panX += x * 40; view.panY += y * 40; return; }
      view.yaw = clamp(view.yaw + x * 0.1, -MAX_YAW, MAX_YAW);
      view.pitch = clamp(view.pitch + y * 0.08, -MAX_PITCH, MAX_PITCH);
      view.idle = -4;
    },
    zoomBy(factor: number, x?: number, y?: number) {
      if (!camera) return;
      if (flight.on) { flight.near = clamp(flight.near * factor, 0.55, 1.5); return; }
      const next = clamp(view.zoom * factor, 0.85, 2.6);
      const [cx, cy] = [(x ?? camera.room[0] / 2 + view.panX) - camera.room[0] / 2, (y ?? camera.room[1] / 2 + view.panY) - camera.room[1] / 2];
      view.panX = cx - (cx - view.panX) * (next / view.zoom);
      view.panY = cy - (cy - view.panY) * (next / view.zoom);
      view.zoom = next;
      view.goal = null;
      view.idle = 0;
    },
    /** One frame on. `resting` says nothing is under the pointer or held; `aside` is what the card takes off the room while it is there. */
    frame(R: number, width: number, height: number, free: [number, number], dt: number, resting: boolean, aside: number): NetworkCamera {
      flight.raw = still ? (flight.on ? 1 : 0) : clamp(flight.raw + ((flight.on ? 1 : -1) * dt) / FLIGHT_SECONDS, 0, 1);
      flight.t = still ? 1 : Math.min(1, flight.t + dt / FLIGHT_SECONDS);
      const air = ease(ease(flight.raw));
      flight.amount = air;
      if (!view.dragging) flight.swing += dt;
      if (view.goal) {
        // Going somewhere: over a set time, slow at both ends.
        const goal = view.goal;
        goal.t = still ? 1 : Math.min(1, goal.t + dt / 0.7);
        for (const key of Object.keys(REST) as (keyof Rest)[]) view[key] = mixed(goal.from[key], goal.to[key], ease(goal.t));
        if (goal.t >= 1) view.goal = null;
      } else if (!view.dragging) {
        view.idle += dt;
        // Let go, the sphere turns back to face the viewer.
        if (resting && view.idle > 1.2) {
          const k = still ? 1 : 1 - Math.exp(-dt * 2.4);
          view.yaw -= view.yaw * k;
          view.pitch -= view.pitch * k;
        }
      }
      // The sway slows to a stop while something is under the pointer or held, and picks up again from where it was.
      view.calm += ((resting && !view.dragging && !still ? 1 : 0) - view.calm) * Math.min(1, dt * 1.5);
      view.swayAt += dt * view.calm;
      // Zoomed in on something, it holds nearly still.
      const swing = still ? 0 : clamp(1.6 - view.zoom, 0.25, 1);
      const yaw = view.yaw + 0.16 * swing * Math.sin(view.swayAt * 0.33);
      const pitch = view.pitch + 0.06 * swing * Math.sin(view.swayAt * 0.21 + 1.3);

      view.card += (aside - view.card) * (still ? 1 : Math.min(1, dt * 3.2));
      const room: [number, number] = [Math.max(80, free[0] - view.card), Math.max(80, free[1])];
      const base = Math.min(room[0] * 0.35, room[1] * 0.335);
      // Near a peak the lens is wider, so that what is close looks close.
      const focal = 1 / Math.tan(mixed(FOV, NEAR_FOV, air) / 2);
      // From one peak to the next it draws back on the way.
      const hop = 1 - 0.3 * Math.sin(Math.PI * ease(flight.t)) * air;
      const radius = Math.exp(mixed(Math.log(base * view.zoom), Math.log(0.68 * Math.min(room[1], room[0] * 1.15) * flight.near), air)) * hop;
      // At its own size there is nowhere to move to; zoomed in the sphere can be moved by most of its size.
      const most = base * view.zoom * 0.9 * clamp((view.zoom - 0.95) / 0.3, 0, 1);
      view.panX = clamp(view.panX, -most, most);
      view.panY = clamp(view.panY, -most, most);
      const distance = (R * (height / 2) * focal) / radius;
      let turn = then(turnBy([1, 0, 0], pitch), turnBy([0, 1, 0], -yaw));
      const pose = air > 0 ? poseNow() : null;
      // It circles the peak: that is what shows how it stands.
      if (pose) turn = between(turn, then(pose.q, turnBy(pose.axis, flight.orbit + (still ? 0 : 0.22 * Math.sin(flight.swing * 0.3)))), air);
      const [right, up, back] = [outOf(turn, [1, 0, 0]), outOf(turn, [0, 1, 0]), outOf(turn, [0, 0, 1])];
      const eye = back.map((v) => v * distance) as Vec;
      const aspect = width / height;
      const [near, far] = [Math.max(0.05 * R, distance - R * 2), distance + R * 2];
      const world = [right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, -dot(right, eye), -dot(up, eye), -dot(back, eye), 1];
      const shift: [number, number] = [room[0] / width - 1 + (2 * view.panX) / width, 1 - room[1] / height - (2 * view.panY) / height];
      if (pose) {
        // The peak is kept in one place of the room, beside the card, and brought there early, so it never leaves the picture on the way.
        const depth = distance - dot(back, pose.at);
        const sure = 1 - (1 - air) ** 4;
        const aim = [room[0] / width - 1, 1 - (room[1] * 1.12) / height];
        shift[0] = mixed(shift[0], aim[0] - ((focal / aspect) * dot(right, pose.at)) / depth, sure);
        shift[1] = mixed(shift[1], aim[1] - (focal * dot(up, pose.at)) / depth, sure);
      }
      const m = new Float32Array(16);
      for (let c = 0; c < 4; c += 1) {
        const [x, y, z, w] = [world[c * 4], world[c * 4 + 1], world[c * 4 + 2], world[c * 4 + 3]];
        const clipW = -z;
        m[c * 4] = (focal / aspect) * x + shift[0] * clipW;
        m[c * 4 + 1] = focal * y + shift[1] * clipW;
        m[c * 4 + 2] = ((far + near) / (near - far)) * z + ((2 * far * near) / (near - far)) * w;
        m[c * 4 + 3] = clipW;
      }
      camera = {
        viewProj: m, eye, right, up, back, focal, aspect, shift, room, base, radius, width, height,
        centre: [(shift[0] + 1) / 2, (shift[1] + 1) / 2, (focal * R) / Math.sqrt(distance * distance - R * R) / 2],
      };
      return camera;
    },
  };
}
export type NetworkView = ReturnType<typeof createNetworkView>;

/** Where a point of the scene lands in the picture. */
export function projectNetworkPoint(cam: NetworkCamera, p: Vec): NetworkSpot {
  const m = cam.viewProj;
  const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  return {
    x: ((m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w / 2 + 0.5) * cam.width,
    y: (0.5 - (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w / 2) * cam.height,
    scale: ((cam.height / 2) * cam.focal) / w,
  };
}

/** The dial a point of the picture lies on, if any: where the line of sight through it meets the sphere. */
export function networkDialAt(cam: NetworkCamera, scene: Pick<NetworkScene, "R" | "caps">, x: number, y: number): NetworkCap | null {
  const [nx, ny] = [(x / cam.width) * 2 - 1 - cam.shift[0], 1 - (y / cam.height) * 2 - cam.shift[1]];
  const d = [0, 1, 2].map((i) => (cam.right[i] * nx * cam.aspect) / cam.focal + (cam.up[i] * ny) / cam.focal - cam.back[i]) as Vec;
  const [a, b, c] = [dot(d, d), 2 * dot(cam.eye, d), dot(cam.eye, cam.eye) - scene.R * scene.R];
  if (b * b - 4 * a * c < 0) return null;
  const t = (-b - Math.sqrt(b * b - 4 * a * c)) / (2 * a);
  const p = unit(cam.eye.map((v, i) => v + d[i] * t) as Vec);
  return scene.caps.find((cap) => Math.acos(clamp(dot(p, cap.centre), -1, 1)) < cap.reach + 0.05) ?? null;
}
