import { BALL_RADIUS, HALF_LENGTH, HALF_WIDTH } from '../core/constants';
import type { BallState } from '../core/types';

export type RestType = 'none' | 'cross' | 'spider';

export interface CueClearanceInfo {
  /** Minimum physically non-clipping cue elevation angle (radians) */
  minElevation: number;
  /** Whether a ball or cushion is forcing elevated cueing */
  obstructedBy: 'none' | 'ball' | 'cushion';
  /** Whether the cue ball is too far from rails for a hand bridge */
  restType: RestType;
}

/**
 * Computes physical cue clearance behind the cue ball along -aimAngle:
 * 1. Prevents the 3D cue shaft from clipping through obstructing balls or the cushion rail.
 * 2. Detects when the cue ball sits in the middle of the 12-foot table requiring a mechanical Rest/Spider.
 */
export function computeCueClearance(
  balls: readonly BallState[],
  aimAngle: number,
  tipOffsetY: number,
): CueClearanceInfo {
  const cue = balls.find((b) => b.id === 'cue' && b.status === 'on_table');
  if (!cue) {
    return { minElevation: 0.035, obstructedBy: 'none', restType: 'none' };
  }

  const ux = Math.cos(aimAngle);
  const uy = Math.sin(aimAngle);
  // Shaft goes backward along (-ux, -uy)
  const bx = -ux;
  const by = -uy;

  const tipZ = BALL_RADIUS + tipOffsetY;
  const shaftRadius = 0.008;
  let minElev = 0.035; // ~2 deg natural stance
  let obstructedBy: 'none' | 'ball' | 'cushion' = 'none';

  // 1. Check obstructing balls behind cue ball
  let bridgingOverBall = false;
  for (const other of balls) {
    if (other.id === 'cue' || other.status !== 'on_table') continue;
    const dx = other.pos.x - cue.pos.x;
    const dy = other.pos.y - cue.pos.y;
    const backDist = dx * bx + dy * by;
    if (backDist <= 0.02 || backDist > 1.15) continue;

    const lateralDist = Math.abs(dx * -by + dy * bx);
    if (lateralDist < BALL_RADIUS + shaftRadius + 0.006) {
      const clearHeight = 2 * BALL_RADIUS + shaftRadius + 0.006 - tipZ;
      if (clearHeight > 0) {
        const req = Math.atan2(clearHeight, Math.max(0.05, backDist - BALL_RADIUS * 0.6));
        if (req > minElev) {
          minElev = Math.min(0.75, req);
          obstructedBy = 'ball';
          bridgingOverBall = true;
        }
      }
    }
  }

  // 2. Check proximity to table cushion rail behind cue ball
  const railTopZ = 0.056;
  const distToRailX = bx > 1e-4 ? (HALF_LENGTH - cue.pos.x) / bx : bx < -1e-4 ? (-HALF_LENGTH - cue.pos.x) / bx : Infinity;
  const distToRailY = by > 1e-4 ? (HALF_WIDTH - cue.pos.y) / by : by < -1e-4 ? (-HALF_WIDTH - cue.pos.y) / by : Infinity;
  const distToRail = Math.min(distToRailX, distToRailY);

  if (distToRail > 0.01 && distToRail < 0.36) {
    const clearHeight = railTopZ + shaftRadius - tipZ;
    if (clearHeight > 0) {
      const req = Math.atan2(clearHeight, Math.max(0.055, distToRail));
      if (req > minElev) {
        minElev = Math.min(0.62, req);
        if (obstructedBy === 'none') obstructedBy = 'cushion';
      }
    }
  }

  // 3. Determine whether a mechanical Rest is needed (cue ball far from all 4 edges on 12ft table)
  const distNearestEdge = Math.min(
    HALF_LENGTH - Math.abs(cue.pos.x),
    HALF_WIDTH - Math.abs(cue.pos.y),
  );
  let restType: RestType = 'none';
  if (distNearestEdge > 0.60) {
    restType = bridgingOverBall ? 'spider' : 'cross';
  }

  return { minElevation: minElev, obstructedBy, restType };
}
