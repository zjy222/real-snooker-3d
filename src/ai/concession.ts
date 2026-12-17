import type { SnookerMatchState } from '../rules/types';

export const DEFAULT_CONCEDE_MARGIN = 20;

/** Extra scoring visit available before the ordinary red/colour pairs or clearance. */
function freeBallBonus(state: SnookerMatchState): number {
  if (!state.freeBallAvailable && state.freeBallId === null) return 0;
  if (state.targetMode === 'red') return 8;
  if (state.targetMode !== 'clearance') return 0;
  const values = state.balls
    .filter(ball => ball.status === 'on_table' && ball.color !== 'cue')
    .map(ball => ball.points);
  return values.length > 1 ? Math.min(...values) : 0;
}

/** Only consider conceding at the start of the computer's visit, after any foul decision. */
export function shouldAIConcede(state: SnookerMatchState, margin = DEFAULT_CONCEDE_MARGIN): boolean {
  if (margin <= 0 || state.activePlayer !== 1 || state.currentBreak !== 0 || state.pendingFoul ||
      (state.phase !== 'playing' && state.phase !== 'ball_in_hand_d')) return false;
  const deficit = state.scores[0] - state.scores[1];
  return deficit - state.remainingPointsOnTable - freeBallBonus(state) >= margin;
}
