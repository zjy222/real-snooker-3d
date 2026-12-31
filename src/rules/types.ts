import type { BallColor, BallState } from '../core/types';

export type PlayerIndex = 0 | 1;
export type ColorBall = Exclude<BallColor, 'cue' | 'red'>;
export type TargetMode = 'red' | 'color' | 'clearance';

export type FramePhase =
  | 'break_off'
  | 'playing'
  | 'ball_in_hand_d'
  | 'awaiting_foul_decision'
  | 'awaiting_black_choice'
  | 'respot_black'
  | 'frame_over';

export type FrameEndReason = 'final_black_potted' | 'final_black_foul' | 'concession' | 'shootout' | 'simulation';
export type FoulDecision = 'play_on' | 'force_opponent_play' | 'reset_and_replay';
export type BlackChoice = 'play' | 'pass';
export type FoulReason =
  | 'uncalled_combination'
  | 'short_break'
  | 'no_rail'
  | 'behind_string'
  | 'no_ball_hit'
  | 'wrong_ball_first'
  | 'wrong_ball_potted'
  | 'in_off'
  | 'off_table'
  | 'double_hit'
  | 'push_shot'
  | 'snookered_by_free_ball';

export interface FoulDetail {
  offender: PlayerIndex;
  beneficiary: PlayerIndex;
  reasons: FoulReason[];
  offendingBallIds: string[];
  penaltyPoints: number;
  isMiss: boolean;
}

/** Position and rule state at impact, before any scoring or penalty. */
export interface PreShotSnapshot {
  balls: BallState[];
  scores: [number, number];
  currentBreak: number;
  highestBreak: [number, number];
  activePlayer: PlayerIndex;
  phase: 'break_off' | 'playing' | 'respot_black';
  targetMode: TargetMode;
  nominatedColor: BallColor | null;
  cueBallInHand: boolean;
  freeBallAvailable: boolean;
  freeBallId: string | null;
}

export interface SnookerMatchState extends Omit<PreShotSnapshot, 'phase'> {
  tour?: import('../match/competition').Tour;
  pool?: {
    groups: [import('../eight/equipment').Group | null, import('../eight/equipment').Group | null];
    hand: 'head' | 'table' | null;
    warning: boolean;
    calledBallId?: string;
    choice?: 'short' | 'eight';
    ending?: string;
  };
  phase: FramePhase;
  preShotSnapshot: PreShotSnapshot | null;
  pendingFoul: FoulDetail | null;
  remainingPointsOnTable: number;
  winner: PlayerIndex | null;
  endReason: FrameEndReason | null;
}

export interface ShotEvaluation {
  nextState: SnookerMatchState;
  /** Pot points for the striker, or penalty points for the other player. */
  pointsAwarded: number;
  pointsRecipient: PlayerIndex | null;
  foul?: FoulDetail;
  refereeAnnouncement: string;
}
