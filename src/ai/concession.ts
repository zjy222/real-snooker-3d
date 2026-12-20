import { BALL_POINTS } from '../core/constants';
import type { SnookerMatchState } from '../rules/types';

export const DEFAULT_CONCEDE_MARGIN = 20;

/** Extra scoring visit available before the ordinary red/colour pairs or clearance. */
export function freeBallBonus(state: SnookerMatchState): number {
  if (!state.freeBallAvailable && state.freeBallId === null) return 0;
  if (state.targetMode === 'red') return 8;
  if (state.targetMode !== 'clearance') return 0;
  const values = state.balls
    .filter(ball => ball.status === 'on_table' && ball.color !== 'cue')
    .map(ball => ball.points);
  return values.length > 1 ? Math.min(...values) : 0;
}

export function onlyBlackRemains(state: SnookerMatchState): boolean {
  if (state.pool || state.targetMode !== 'clearance') return false;
  const objects = state.balls.filter(ball => ball.status === 'on_table' && ball.color !== 'cue');
  return objects.length === 1 && objects[0].color === 'black';
}

export function onlyPinkAndBlackRemain(state: SnookerMatchState): boolean {
  if (state.pool || state.targetMode !== 'clearance') return false;
  const objects = state.balls.filter(ball => ball.status === 'on_table' && ball.color !== 'cue');
  return objects.length === 2 && objects.some(ball => ball.color === 'pink') && objects.some(ball => ball.color === 'black');
}

export function shouldAIConcede(
  state: SnookerMatchState,
  margin = DEFAULT_CONCEDE_MARGIN,
  canHidePink: () => boolean = () => false,
): boolean {
  if (
    margin <= 0 || state.pool || state.tour?.format === 0 || state.activePlayer !== 1 ||
    state.pendingFoul || (state.phase !== 'playing' && state.phase !== 'ball_in_hand_d')
  ) return false;

  const deficit = state.scores[0] - state.scores[1];
  // The first score or foul on the last black ends the frame unless it ties.
  // Check this even when potting pink kept the AI at the table.
  if (onlyBlackRemains(state)) return deficit > BALL_POINTS.black;

  const bonus = freeBallBonus(state);
  const shortfall = deficit - state.remainingPointsOnTable - bonus;
  if (onlyPinkAndBlackRemain(state)) {
    // A foul on pink can cost seven if black is involved. Give a free ball
    // its full value and reassess after playing it, while the chase is viable.
    if (shortfall > 2 * BALL_POINTS.black) return true;
    if (shortfall <= BALL_POINTS.black || bonus > 0) return false;
    return !canHidePink();
  }

  if (state.currentBreak !== 0) return false;
  return shortfall >= margin;
}
