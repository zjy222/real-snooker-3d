import type { IPhysicsEngine, PocketId, ShotInput, Vec2 } from '../core/types';
import type { ColorBall, FoulDecision, SnookerMatchState } from '../rules/types';

export type AIDifficulty = 'amateur' | 'club' | 'pro' | 'master';

export type AIShotIntent =
  | 'break_off'
  | 'pot'
  | 'safety'
  | 'snooker_escape'
  | 'free_ball';

export interface AIAction {
  shot: ShotInput;
  /** Required when targetMode === 'color' so the rules engine knows AI's nomination */
  nominatedColor?: ColorBall;
  /** Optional ballId if AI chooses to invoke an available Free Ball */
  freeBallId?: string;
  /** Optional placement inside the D when cueBallInHand is true */
  cueBallPlacement?: Vec2;
  intent: AIShotIntent;
  targetBallId?: string;
  /** Object intended to drop on a Chinese eight-ball combination. */
  calledBallId?: string;
  targetPocketId?: PocketId;
  /** The intended shot leaves no direct contact before execution error is applied. */
  plannedFullSnooker?: boolean;
  /** The projected snooker also denies a straightforward one-cushion escape. */
  plannedDifficultEscape?: boolean;
  /** Concise human-readable tactical summary shown in HUD while AI lines up */
  thoughtSummary: string;
}

export interface ISnookerAI {
  readonly name: string;

  /** Choose the best legal shot for state.activePlayer */
  chooseShot(
    state: SnookerMatchState,
    physics: IPhysicsEngine,
    difficulty: AIDifficulty,
    rngSeed?: number,
  ): AIAction;

  /** Decide how AI responds after the opponent commits a foul (or Foul & a Miss) */
  chooseFoulDecision(
    state: SnookerMatchState,
    physics: IPhysicsEngine,
    difficulty: AIDifficulty,
  ): FoulDecision;
}
