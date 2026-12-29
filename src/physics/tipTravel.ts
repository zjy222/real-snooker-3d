import type { BallState, ShotInput } from '../core/types';

export const MAX_TIP_TRAVEL = 0.036;
export const TIP_WINDOW = 0.05;
export const TIP_RELEASE = 0.0016;
export const TIP_ELEVATION_LIMIT = 0.21;

// Only collect extra mouse reports if a ball is in reach. This is a broad
// phase: the engine still has to detect both contacts independently.
export function closeDelivery(
  balls: readonly BallState[],
  shot: Pick<ShotInput, 'aimAngle' | 'elevation' | 'lateralErrorRad'>,
  radius: number,
): boolean {
  if (shot.elevation >= TIP_ELEVATION_LIMIT) return false;
  const cue = balls.find(b => b.id === 'cue' && b.status === 'on_table');
  if (!cue) return false;
  const heading = shot.aimAngle + shot.lateralErrorRad;
  const ux = Math.cos(heading), uy = Math.sin(heading);
  const reach = 2 * radius + MAX_TIP_TRAVEL;
  return balls.some(b => {
    if (b === cue || b.status !== 'on_table') return false;
    const x = b.pos.x - cue.pos.x, y = b.pos.y - cue.pos.y;
    return x * x + y * y <= reach * reach && x * ux + y * uy > 0 &&
      Math.abs(x * uy - y * ux) <= 2 * radius;
  });
}

// Input is hand travel at the delivery speed. The cue slows on impact, so
// the tip covers less distance in that time. A reversal cannot undo the
// initial compression pulse or any contact that already occurred.
export function followEnd(shot: ShotInput, trackingSpeed: number, followSpeed: number): number {
  const limit = Math.min(TIP_WINDOW, TIP_RELEASE +
    Math.max(0, MAX_TIP_TRAVEL - trackingSpeed * TIP_RELEASE) / followSpeed);
  const travel = shot.followThrough;
  if (travel === undefined || !Number.isFinite(travel) || travel < 0) return limit;
  return Math.min(limit, Math.max(TIP_RELEASE, travel / shot.cueSpeed));
}
