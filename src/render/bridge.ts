import type { BallState, TableGeometry, Vec3 } from '../core/types';

export type BridgePose = {
  x: number;
  z: number;
  base: number;
  lift: number;
  angle: number;
  kind: 'open' | 'rail' | 'raised' | 'masse';
};

// The arm and all five fingertips must be clear, not just the V under the shaft.
// Offsets are measured in the unpitched cue frame of the authored hand.
const footprint = [
  [-0.125, -0.122, 0.035],
  [-0.079, -0.087, 0.037],
  [-0.04, -0.046, 0.044],
  [0, -0.038, 0.043],
  [0.01, 0.012, 0.018],
  [0.037, -0.012, 0.016],
  [0.081, -0.006, 0.012],
  [0.083, -0.049, 0.016],
  [0.064, -0.091, 0.015],
  [0.036, -0.12, 0.012],
  [0.02, -0.077, 0.027],
  [-0.009, -0.077, 0.026],
];

export function findBridge(
  table: TableGeometry,
  balls: readonly BallState[],
  contact: Vec3,
  angle: number,
  pitch: number,
): BridgePose | null {
  const ux = Math.cos(angle),
    uy = Math.sin(angle);
  const ideal =
    pitch > 0.52 ? 0.044 / Math.sin(pitch) : Math.min(0.263, 0.055 / Math.max(0.001, Math.sin(pitch)));
  for (const delta of [0, 0.027, -0.027, 0.06, -0.062, 0.094, -0.096, -0.125, -0.15, -0.175, -0.2]) {
    const d = ideal + delta;
    if (d < (pitch > 0.52 ? 0.044 : 0.088)) continue;
    const along = d * Math.cos(pitch);
    const x = contact.x - ux * along,
      y = contact.y - uy * along;
    const edge = Math.max(Math.abs(x) - table.halfLength, Math.abs(y) - table.halfWidth);
    if (edge > 0.129 || table.pockets.some((p) => Math.hypot(p.dropCenter.x - x, p.dropCenter.y - y) < 0.102))
      continue;
    const rail = edge > -0.035;
    const base = rail ? 0.044 : 0;
    const h = contact.z + d * Math.sin(pitch) - base;
    if (h < 0.01 || h > 0.175) continue;
    const kind = pitch > 0.52 ? 'masse' : rail ? 'rail' : h > 0.059 ? 'raised' : 'open';
    const turn = kind === 'masse' ? 0.72 : 0;
    const yaw = angle + turn,
      c = Math.cos(yaw),
      s = Math.sin(yaw);
    const blocked = footprint.some(([f, r, radius]) => {
      const forward = f > 0 && kind === 'masse' ? f * 0.3 : f;
      const px = x + forward * c + r * s,
        py = y + forward * s - r * c;
      if (!rail && (Math.abs(px) + radius > table.halfLength || Math.abs(py) + radius > table.halfWidth))
        return true;
      return balls.some(
        (b) =>
          b.status === 'on_table' &&
          !(b.id === 'cue' && kind === 'masse' && h > 0.069 && r > -0.06) &&
          (px - b.pos.x) ** 2 + (py - b.pos.y) ** 2 < (table.ballRadius + radius + 0.005) ** 2,
      );
    });
    if (!blocked) return { x, z: -y, angle: yaw, base, kind, lift: h - 0.035 };
  }
  // On especially crowded layouts, keep the aiming area unobstructed.
  return null;
}
