import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BallState, PocketDefinition, Vec3 } from '../core/types';
import { physToThree } from './coord';

export const THROAT = -0.068;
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

/** Open-ended stitched leather guide, a pair of stainless runners, retaining
 * wires, two hangers fixed to the apron and a rubber-covered end stop. */
export function runnerGeometry(p: PocketDefinition, halfWidth: number, radius: number) {
  const steel: THREE.BufferGeometry[] = [], rubber: THREE.BufferGeometry[] = [];
  const at = (s: number, lower = 0, lateral = 0) => physToThree(runnerPoint(p, halfWidth, s, lower, lateral));
  const wire = (points: THREE.Vector3[], r: number) =>
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), Math.max(12, points.length * 3), r, 10);
  const shell = new THREE.CylinderGeometry(p.dropRadius * 0.91, radius + 0.009, THROAT - EXIT, 48, 20, true);
  const positions = shell.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const f = 0.5 - positions.getY(i) / (THROAT - EXIT);
    positions.setXYZ(i, positions.getX(i) + p.dropCenter.x, THROAT - f * (THROAT - EXIT),
      positions.getZ(i) - sleeveY(p, halfWidth, f));
  }
  shell.computeVertexNormals();
  rubber.push(shell);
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
  return { metal: combine(steel), lining: combine(rubber) };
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
