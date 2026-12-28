import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BallState, PocketDefinition, Vec3 } from '../core/types';
import { physToThree } from './coord';

// Start the lacing directly under the 36 mm slate.
export const THROAT = -0.043;
export const EXIT = -0.19;
const BEND = 0.124;
const SLOPE = 0.056;
const ARC = BEND * (Math.PI / 2 - SLOPE);
const END = ARC + 0.317;
const CAPACITY = 6;

export function direction(p: PocketDefinition) {
  return -Math.sign(p.dropCenter.x) || Math.sign(p.dropCenter.y);
}

// Keep the path underneath the long apron, clear of the turned legs.
export function runnerY(p: PocketDefinition, halfWidth: number) {
  return Math.sign(p.dropCenter.y) * (halfWidth + 0.132);
}

export function sleeveY(p: PocketDefinition, halfWidth: number, fraction: number) {
  const f = Math.min(1, Math.max(0, fraction));
  return p.dropCenter.y + (runnerY(p, halfWidth) - p.dropCenter.y) * f * f * (3 - 2 * f);
}

export function slotDistance(index: number, radius: number) {
  return END - 2 * radius * index;
}

/** Arc length in metres, measured from the open end of the sleeve. The ball and
 * both supporting wires share a centreline, including the tangent at the bend. */
export function runnerPoint(p: PocketDefinition, halfWidth: number, s: number, lower = 0, lateral = 0): Vec3 {
  const theta = Math.min(ARC, s) / BEND;
  const run = Math.max(0, s - ARC);
  return {
    x: p.dropCenter.x + direction(p) * (BEND - (BEND + lower) * Math.cos(theta) + run * Math.cos(SLOPE)),
    y: runnerY(p, halfWidth) + Math.sign(p.dropCenter.y) * lateral,
    z: EXIT - (BEND + lower) * Math.sin(theta) - run * Math.sin(SLOPE),
  };
}

function combine(parts: THREE.BufferGeometry[]) {
  const geometry = mergeGeometries(parts);
  parts.forEach(part => part.dispose());
  return geometry;
}

/** Open ring net. Opposing cords meet at every other node of a staggered
 * grid. The metal throat and the runner ring stay fixed as the middle flexes. */
function ringNet(p: PocketDefinition, halfWidth: number, rim: number, detailed: boolean) {
  const parts: THREE.BufferGeometry[] = [];
  const columns = 12, rows = 12, pitch = Math.PI / columns;
  const head = p.dropRadius * 0.92;
  const offset = runnerY(p, halfWidth) - p.dropCenter.y;
  const point = (angle: number, f: number, bias = 0, lift = 0) => {
    const free = Math.sin(Math.PI * f);
    const r = head + (rim - head) * f + bias + free * (0.0025 + 0.001 * Math.sin(3 * angle + 5 * f));
    // A sloping channel needs more room along the inward/outward axis,
    // particularly under a corner where the runner is further from the mouth.
    const ry = r + 0.1 * Math.abs(offset) * free * free;
    return new THREE.Vector3(
      p.dropCenter.x + r * Math.cos(angle),
      THROAT + (EXIT - THROAT) * f + lift,
      -sleeveY(p, halfWidth, f) + ry * Math.sin(angle),
    );
  };
  const cord = (points: THREE.Vector3[], segments: number, radius = 0.00123) => {
    parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), segments, radius, detailed ? 5 : 4));
  };
  // The same knot location is used by both courses. Slight variation in
  // the tension keeps the diamonds from looking like a wire fence.
  const knot = (i: number, j: number, side: number) => {
    const a = i * pitch;
    const f = j / rows;
    const slack = Math.sin(f * Math.PI);
    return point(a + 0.023 * Math.sin(7 * a + j) * slack, f,
      side * 0.00085 * Math.cos(Math.PI * j) * slack,
      0.00135 * Math.cos(5 * a - j) * slack);
  };
  for (let i = 0; i < columns; i++) {
    const a = 2 * i * pitch;
    for (const side of [-1, 1]) {
      const course = Array.from({ length: rows + 1 }, (_, j) => knot(2 * i + j * side, j, side));
      cord(course, detailed ? rows * 3 : rows, detailed ? 0.00123 : 0.0014);
    }
    if (!detailed) continue;
    for (let j = 1; j < rows; j++) {
      const k = 2 * i + j % 2;
      const pos = knot(k, j, 0);
      parts.push(new THREE.SphereGeometry(0.00205, 6, 4)
        .scale(1.2, 0.83, 1).rotateY(-k * pitch).translate(pos.x, pos.y, pos.z));
    }
    // Loops pass over the upper binding and under the steel exit ring.
    for (const end of [0, 1]) {
      const sign = end ? -1 : 1;
      const wrap = end ? 0.0036 : 0.0043;
      const join = knot(i * 2 + 1, end ? rows - 1 : 1, 0);
      cord([join, point(a + pitch * 0.55, end, wrap), point(a, end, wrap, sign * 0.001),
        point(a, end, 0, sign * wrap), point(a, end, -wrap),
        knot(i * 2 - 1, end ? rows - 1 : 1, 0)], 13, 0.00112);
    }
  }
  // One continuous cotton whipping around the lower ring, leaving its bore clear.
  if (detailed) {
    const turns = 84;
    cord(Array.from({ length: turns * 6 + 1 }, (_, i) => {
      const angle = i * Math.PI / 3;
      return point(angle / turns, 1, 0.003 * Math.cos(angle), 0.003 * Math.sin(angle));
    }), turns * 6, 0.0011);
  } else {
    parts.push(new THREE.TorusGeometry(rim, 0.004, 5, 32).rotateX(Math.PI / 2)
      .translate(p.dropCenter.x, EXIT, -runnerY(p, halfWidth)));
  }

  const net = combine(parts);
  const pos = net.getAttribute('position');
  const flex = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
  const shade = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
  for (let i = 0; i < pos.count; i++) {
    const f = THREE.MathUtils.clamp((THROAT - pos.getY(i)) / (THROAT - EXIT), 0, 1);
    const free = THREE.MathUtils.smoothstep(f, 0.05, 0.48) * (1 - THREE.MathUtils.smoothstep(f, 0.52, 0.95));
    const x = pos.getX(i) - p.dropCenter.x, z = pos.getZ(i) + sleeveY(p, halfWidth, f);
    flex.setXYZ(i, free * 0.066 * x, -free * 0.0028, free * 0.066 * z);
    // The apron shields the back of the net from the table lights.
    const outside = THREE.MathUtils.smoothstep(-Math.sign(offset) * z, -0.036, 0.024);
    const light = (0.24 + 0.76 * THREE.MathUtils.smoothstep(f, 0, 0.62)) * (0.25 + 0.75 * outside);
    shade.setXYZ(i, light, light, light);
  }
  net.setAttribute('color', shade);
  if (detailed) {
    net.morphTargetsRelative = true;
    net.morphAttributes.position = [flex];
  }
  return net;
}

/** Open cotton guide, a pair of stainless runners, retaining
 * wires, two hangers fixed to the apron and a rubber-covered end stop. */
export function runnerGeometry(p: PocketDefinition, halfWidth: number, radius: number) {
  const steel: THREE.BufferGeometry[] = [], rubber: THREE.BufferGeometry[] = [];
  const at = (s: number, lower = 0, lateral = 0) => physToThree(runnerPoint(p, halfWidth, s, lower, lateral));
  const wire = (points: THREE.Vector3[], r: number) =>
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), Math.max(12, points.length * 3), r, 10);
  const wireR = 0.0036, spread = 0.018;
  const depth = Math.sqrt((radius + wireR) ** 2 - spread ** 2);
  const stop = END + radius + 0.005;
  const rim = radius + 0.009;
  steel.push(new THREE.TorusGeometry(rim, 0.0025, 8, 48).rotateX(Math.PI / 2)
    .translate(p.dropCenter.x, EXIT, -runnerY(p, halfWidth)));
  for (const side of [-1, 1]) {
    for (const [height, width, r] of [[depth, spread, wireR], [-0.002, rim, 0.0028]]) {
      const line = Array.from({length: 21}, (_, i) => at(ARC * i / 20, height, width * side));
      line.push(at(stop, height, side * width));
      steel.push(wire(line, r));
    }
    // Tie the load-bearing rods into the exit ring.
    const attach = at(0, depth, side * spread);
    steel.push(wire([attach, attach.clone().add(new THREE.Vector3(-direction(p) * 0.009, 0, 0))], 0.0035));
    steel.push(wire([at(stop, depth, side * spread), at(stop, 0.016, side * rim),
      at(stop, -0.002, side * rim)], wireR));
  }
  steel.push(wire([at(stop, -0.002, -rim), at(stop, -0.002, rim)], wireR));
  rubber.push(wire([at(stop, -0.002, -0.025), at(stop, -0.002, 0.025)], 0.005));
  for (const s of [ARC + 0.024, END - 0.022]) {
    const anchor = at(s, 0, -rim);
    anchor.y = -0.248;
    const outer = at(s, -0.002, rim);
    const bottom = at(s, depth + 0.006, 0);
    steel.push(wire([anchor, at(s, 0.009, -rim), at(s, depth + 0.004, -0.026),
      bottom, at(s, depth + 0.004, 0.026), outer], 0.0036));
    steel.push(new THREE.CylinderGeometry(0.012, 0.01, 0.008, 20).translate(anchor.x, anchor.y, anchor.z));
  }
  return {
    metal: combine(steel), lining: combine(rubber),
    net: ringNet(p, halfWidth, rim, true), distantNet: ringNet(p, halfWidth, rim, false),
  };
}

/** Short lockstitches sit below the top lip of the leather, away from the ball path. */
export function leatherSeam(radius: number, angle: number) {
  const parts = [];
  const arc = Math.PI - 0.16;
  for (let i = 0; i < 26; i++) {
    const a = angle + arc * ((i + 0.5) / 26 - 0.5);
    parts.push(new THREE.CylinderGeometry(0.00052, 0.00052, 0.0039, 5)
      .rotateX(Math.PI / 2).rotateY(a).translate(radius * Math.cos(a), 0, -radius * Math.sin(a)));
  }
  const seam = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return seam;
}

/** Derived display state only. Legal respots, restores and undos override the catch order. */
export class RunnerLoad {
  private contents = new Map<string, string[]>();
  clear() { this.contents.clear(); }
  catch(id: string, pocket: string) {
    const list = this.contents.get(pocket) ?? [];
    if (!list.includes(id)) list.push(id);
    this.contents.set(pocket, list);
  }
  sync(balls: readonly BallState[]) {
    const sunk = balls.filter(b => b.id !== 'cue' && b.status === 'potted' && b.pocketedIn);
    for (const [pocket, list] of this.contents)
      this.contents.set(pocket, list.filter(id => sunk.some(b => b.id === id && b.pocketedIn === pocket)));
    for (const ball of sunk) this.catch(ball.id, ball.pocketedIn!);
  }
  visible(pocket: string) {
    // Older balls beyond the runner's physical capacity pass out of view below the table.
    return this.contents.get(pocket)?.slice(-CAPACITY) ?? [];
  }
}
