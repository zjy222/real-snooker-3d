import { SNOOKER_TABLE } from '../core/constants';
import type { BallState } from '../core/types';

export type RestType = 'none' | 'cross' | 'spider';
export const NATURAL_ELEVATION = 0.028; // ~1.6 deg natural pro bridge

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
 * 2. Keeps the cue sightline clean (restType = 'none') without floating cross-rest geometry.
 */
export function computeCueClearance(
  balls: readonly BallState[],
  aimAngle: number,
  tipOffsetY: number,
  table = SNOOKER_TABLE,
): CueClearanceInfo {
  const { ballRadius: BALL_RADIUS, halfLength: HALF_LENGTH, halfWidth: HALF_WIDTH } = table;
  const cue = balls.find((b) => b.id === 'cue' && b.status === 'on_table');
  if (!cue) {
    return { minElevation: NATURAL_ELEVATION, obstructedBy: 'none', restType: 'none' };
  }

  const ux = Math.cos(aimAngle);
  const uy = Math.sin(aimAngle);
  // Shaft goes backward along (-ux, -uy)
  const bx = -ux;
  const by = -uy;

  const tipZ = BALL_RADIUS + tipOffsetY;
  const shaftRadius = 0.0055;
  let minElev = NATURAL_ELEVATION;
  let obstructedBy: 'none' | 'ball' | 'cushion' = 'none';

  // 1. Check obstructing balls behind cue ball
  for (const other of balls) {
    if (other.id === 'cue' || other.status !== 'on_table') continue;
    const dx = other.pos.x - cue.pos.x;
    const dy = other.pos.y - cue.pos.y;
    const backDist = dx * bx + dy * by;
    if (backDist <= 0.02 || backDist > 1.05) continue;

    const lateralDist = Math.abs(dx * -by + dy * bx);
    const hitLimit = BALL_RADIUS + shaftRadius + 0.0015;
    if (lateralDist < hitLimit) {
      const sliceR = Math.sqrt(Math.max(0, hitLimit * hitLimit - lateralDist * lateralDist));
      const clearHeight = BALL_RADIUS + sliceR - tipZ;
      if (clearHeight > 0) {
        const horizSpan = Math.max(0.058, backDist - BALL_RADIUS * 0.25);
        const req = Math.atan2(clearHeight, horizSpan);
        if (req > minElev) {
          minElev = Math.min(0.45, req);
          obstructedBy = 'ball';
        }
      }
    }
  }

  // 2. Check proximity to table cushion rail behind cue ball
  const railTopZ = 0.045;
  const distToRailX = bx > 1e-4 ? (HALF_LENGTH - cue.pos.x) / bx : bx < -1e-4 ? (-HALF_LENGTH - cue.pos.x) / bx : Infinity;
  const distToRailY = by > 1e-4 ? (HALF_WIDTH - cue.pos.y) / by : by < -1e-4 ? (-HALF_WIDTH - cue.pos.y) / by : Infinity;
  const distToRail = Math.min(distToRailX, distToRailY);

  if (distToRail > 0.01 && distToRail < 0.34) {
    const clearHeight = railTopZ + shaftRadius - tipZ;
    if (clearHeight > 0) {
      const req = Math.atan2(clearHeight, Math.max(0.06, distToRail));
      if (req > minElev) {
        minElev = Math.min(0.32, req);
        if (obstructedBy === 'none') obstructedBy = 'cushion';
      }
    }
  }

  return { minElevation: minElev, obstructedBy, restType: 'none' };
}
