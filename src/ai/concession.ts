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

/** Check the live colours, even after the end-of-frame score has been settled. */
export function finalColourOn(state: SnookerMatchState): 'blue' | 'pink' | 'black' | null {
  if (state.pool || state.targetMode !== 'clearance') return null;
  const colours = state.balls.filter(ball => ball.status === 'on_table' && ball.color !== 'cue').map(ball => ball.color);
  if (!colours.includes('black')) return null;
  if (colours.length === 1) return 'black';
  if (!colours.includes('pink')) return null;
  if (colours.length === 2) return 'pink';
  return colours.length === 3 && colours.includes('blue') ? 'blue' : null;
}

export function onlyBlackRemains(state: SnookerMatchState): boolean {
  return finalColourOn(state) === 'black';
}

export function onlyPinkAndBlackRemain(state: SnookerMatchState): boolean {
  return finalColourOn(state) === 'pink';
}

export function shouldAIConcede(
  state: SnookerMatchState,
  margin = DEFAULT_CONCEDE_MARGIN,
  canLaySnooker: (requireDifficultEscape: boolean) => boolean = () => false,
): boolean {
  if (
    margin <= 0 || state.pool || state.tour?.format === 0 || state.activePlayer !== 1 ||
    state.pendingFoul || (state.phase !== 'playing' && state.phase !== 'ball_in_hand_d')
  ) return false;

  const deficit = state.scores[0] - state.scores[1];
  const on = finalColourOn(state);
  // The first score or foul on the last black ends the frame unless it ties.
  // Check this even when potting pink kept the AI at the table.
  if (on === 'black') return deficit > BALL_POINTS.black;

  const bonus = freeBallBonus(state);
  const shortfall = deficit - state.remainingPointsOnTable - bonus;
  if (on === 'blue' || on === 'pink') {
    // A foul involving black can cost seven, so this is a lower bound.
    const fouls = Math.ceil(shortfall / BALL_POINTS.black);
    if (fouls > (on === 'blue' ? 3 : 2) || shortfall >= margin) return true;
    // Play the free ball first and reassess the resulting position.
    if (fouls <= 1 || bonus > 0) return false;
    return !canLaySnooker(fouls === 3);
  }

  if (state.currentBreak !== 0) return false;
  return shortfall >= margin;
}
