import {
  Quaternion,
  Vector3,
  type CylinderGeometry,
  type Material,
  type Mesh,
  type Object3D,
  type PerspectiveCamera,
} from 'three';
import type { BallState, TableGeometry, Vec3 } from '../core/types';
import { physToThree } from './coord';

/** The rendered brass and tapered shaft stand higher than the collision
 * nose. Pivot the visible shaft around its fixed contact point, leaving
 * the stroke controller, simulation and on-screen elevation unchanged. */
export function shaftPitch(table: TableGeometry, contact: Vec3, ux: number, uy: number, pitch: number) {
  const span = (p: number, direction: number, half: number) =>
    Math.abs(direction) < 1e-6 ? Infinity : (half + Math.sign(direction) * p) / Math.abs(direction);
  const distance = Math.min(span(contact.x, ux, table.halfLength), span(contact.y, uy, table.halfWidth));
  if (distance > 1.5 || pitch > 0.5) return pitch;
  const radius = Math.min(0.015, 0.0055 + 0.0066 * Math.max(0, distance));
  const required = Math.atan2(0.050 + radius - contact.z, Math.max(0.065, distance));
  const blend = Math.min(1, (1.5 - distance) / 0.08);
  return pitch + blend * Math.max(0, Math.min(0.095, required - pitch));
}

export type CueSection = Mesh<CylinderGeometry, Material>;

/** In cue-local coordinates the tip faces +X and the butt extends toward -X. */
export function coversBall(
  eye: Vec3,
  ball: Vec3,
  near: number,
  ballRadius: number,
  sections: readonly CueSection[],
): boolean {
  const depth = ball.x - eye.x;
  if (depth <= near + ballRadius) return false;
  const dy = ball.y - eye.y;
  const dz = ball.z - eye.z;
  const lateralSq = dy * dy + dz * dz;
  const closest = lateralSq > 0 ? -(eye.y * dy + eye.z * dz) / lateralSq : 0;
  const coneRadius = (ballRadius * depth) / (depth - ballRadius);

  for (const part of sections) {
    const { height, radiusBottom, radiusTop } = part.geometry.parameters;
    const back = part.position.x - height / 2;
    // The closest visible slice has the largest apparent diameter. A long
    // pullback can bring the butt behind the camera or inside its near plane.
    const start = Math.max(back, eye.x + near);
    const end = Math.min(back + height, ball.x);
    if (start >= end) continue;
    // Check both the widest apparent slice and where an oblique sightline
    // passes closest to the axis. The full projected disk must be covered.
    const crossing = Math.min(end, eye.x + closest * depth);
    const taper = (radiusTop - radiusBottom) / height;
    for (let i = 0; i < (crossing > start ? 2 : 1); i++) {
      const x = i === 0 ? start : crossing;
      const radius = radiusBottom + (x - back) * taper;
      const t = (x - eye.x) / depth;
      if (Math.hypot(eye.y + dy * t, eye.z + dz * t) + coneRadius * t <= radius) return true;
    }
  }
  return false;
}

export class CueSightline {
  private readonly inverse = new Quaternion();
  private readonly eye = new Vector3();
  private readonly point = new Vector3();
  private readonly forward = new Vector3();

  constructor(
    private readonly stick: Object3D,
    readonly sections: readonly CueSection[],
    private readonly radius: number,
  ) {}

  blocked(camera: PerspectiveCamera, cue: Vec3, balls: readonly BallState[], aimAngle: number): boolean {
    const { stick, sections, radius, inverse, eye, point, forward } = this;
    const { near } = camera;
    inverse.copy(stick.quaternion).invert();
    eye.subVectors(camera.position, stick.position).applyQuaternion(inverse);
    physToThree(cue, point).sub(stick.position).applyQuaternion(inverse);
    if (coversBall(eye, point, near, radius, sections)) return true;

    // Test the near line even when aiming into open space.
    const ux = Math.cos(aimAngle);
    const uy = Math.sin(aimAngle);
    forward.set(ux, 0, -uy).applyQuaternion(inverse);
    if (
      coversBall(eye, point.addScaledVector(forward, 0.55), near, radius, sections) &&
      coversBall(eye, point.addScaledVector(forward, 0.45), near, radius, sections)
    )
      return true;

    // A distant ball can disappear behind the shaft while the near line stays
    // clear. Use the actual balls, independent of aim aids and shot predictions.
    for (const ball of balls) {
      if (ball.id === 'cue' || ball.status !== 'on_table') continue;
      if ((ball.pos.x - cue.x) * ux + (ball.pos.y - cue.y) * uy <= 0) continue;
      physToThree(ball.pos, point).sub(stick.position).applyQuaternion(inverse);
      if (coversBall(eye, point, near, radius, sections)) return true;
    }
    return false;
  }
}
