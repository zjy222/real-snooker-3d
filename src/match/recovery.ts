import type { AIAction, AIDifficulty } from '../ai/types';
import type { Style } from '../ai/tacticalAI';
import type { Layout } from '../practice/studio';
import type { PlayerIndex, SnookerMatchState } from '../rules/types';

type TableRecovery =
  | {
      mode: 'ai' | 'local_1v1';
      saved: SnookerMatchState;
      difficulty: AIDifficulty;
      style: Style;
      nextBreaker: PlayerIndex;
      plannedShot?: AIAction;
    }
  | { mode: 'practice'; layout: Layout };

export type Recovery = TableRecovery & { pace?: import('../physics/cloth').Pace };

// Keep the snapshot on this history entry only. A fresh visit, copied URL,
// other tab or manual save must never inherit the current table.
export function checkpoint(data: Recovery | null): void {
  try {
    history.replaceState(data ? { fcTableV1: data } : {}, '');
  } catch {
    // Browsers may restrict history writes. Keep the game and leave warning usable.
  }
}

export function readRecovery(value: unknown, game: string | null): Recovery | null {
  const data = (value as { fcTableV1?: Recovery } | null)?.fcTableV1;
  if (!data || (game !== 'snooker' && game !== 'eight')) return null;
  if (data.mode === 'practice') {
    const balls = data.layout?.balls;
    return game === 'snooker' && Array.isArray(balls) && balls.some((b) => b?.id === 'cue') ? data : null;
  }
  if (data.mode !== 'ai' && data.mode !== 'local_1v1') return null;
  const s = data.saved;
  if (
    !s ||
    !!s.pool !== (game === 'eight') ||
    !Array.isArray(s.balls) ||
    !s.balls.some((b) => b?.id === 'cue')
  )
    return null;
  return data;
}
