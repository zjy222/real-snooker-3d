import type { ShotInput, Vec2 } from '../core/types';
import type { ColorBall, FoulDecision, PlayerIndex, SnookerMatchState } from '../rules/types';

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
  | { type: 'create_room'; game?: 'snooker' | 'eight'; playerName: string }
  | {
      type: 'join_room';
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
  | { type: 'concede' }
  | { type: 'request_rematch' }
  | { type: 'ping'; ts: number };

export type ServerMessage =
  | {
      type: 'room_joined';
      roomCode: string;
      seat: PlayerIndex;
      reconnectToken: string;
      players: [OnlinePlayerSummary | null, OnlinePlayerSummary | null];
      matchState: SnookerMatchState;
    }
  | {
      type: 'room_updated';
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
      shotSeq: number;
      strikerSeat: PlayerIndex;
      shot: ShotInput;
      authoritativeState: SnookerMatchState;
      refereeAnnouncement: string;
    }
  | {
      type: 'error';
      code:
        | 'ROOM_NOT_FOUND'
        | 'ROOM_FULL'
        | 'NOT_YOUR_TURN'
        | 'INVALID_ACTION'
        | 'BAD_MESSAGE';
      message: string;
    }
  | { type: 'pong'; ts: number };
