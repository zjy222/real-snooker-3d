import type { ShotInput, Vec2 } from '../core/types';
import type { BlackChoice, ColorBall, FoulDecision, PlayerIndex, SnookerMatchState } from '../rules/types';

export interface OnlinePlayerSummary {
  seat: PlayerIndex;
  name: string;
  connected: boolean;
}

export interface LiveAimPayload {
  aimAngle: number;
  elevation: number;
  tipOffsetX: number;
  tipOffsetY: number;
  cuePullback: number;
}

export type ClientMessage =
  | { type: 'create_room'; format?: number; music?: number; game?: 'snooker' | 'eight'; playerName: string }
  | {
      type: 'join_room';
      music?: number;
      game?: 'snooker' | 'eight';
      roomCode: string;
      playerName: string;
      reconnectToken?: string;
    }
  | ({ type: 'aim_update' } & LiveAimPayload)
  | { type: 'call_ball'; ballId: string | null }
  | { type: 'place_cue_ball'; pos: Vec2 }
  | { type: 'nominate_color'; color: ColorBall }
  | { type: 'declare_free_ball'; ballId: string }
  | { type: 'submit_shot'; shot: ShotInput }
  | { type: 'foul_decision'; decision: FoulDecision }
  | { type: 'black_choice'; choice: BlackChoice }
  | { type: 'salute'; kind: 'tap' | 'sorry' }
  | { type: 'clock' }
  | { type: 'concede' }
  | { type: 'request_rematch' }
  | { type: 'ping'; ts: number };

export type ServerMessage =
  | { type: 'salute'; kind: 'tap' | 'sorry'; seat: PlayerIndex }
  | {
      type: 'room_joined';
      serverNow?: number;
      roomCode: string;
      seat: PlayerIndex;
      reconnectToken: string;
      players: [OnlinePlayerSummary | null, OnlinePlayerSummary | null];
      matchState: SnookerMatchState;
    }
  | {
      type: 'room_updated';
      serverNow?: number;
      roomCode: string;
      players: [OnlinePlayerSummary | null, OnlinePlayerSummary | null];
      matchState: SnookerMatchState;
      announcement?: string;
    }
  | ({
      type: 'opponent_aim';
      seat: PlayerIndex;
    } & LiveAimPayload)
  | {
      type: 'shot_committed';
      serverNow?: number;
      shotSeq: number;
      strikerSeat: PlayerIndex;
      shot: ShotInput;
      authoritativeState: SnookerMatchState;
      refereeAnnouncement: string;
    }
  | {
      type: 'error';
      code: 'ROOM_NOT_FOUND' | 'ROOM_FULL' | 'NOT_YOUR_TURN' | 'INVALID_ACTION' | 'BAD_MESSAGE';
      message: string;
    }
  | { type: 'pong'; ts: number };
