import { describe, expect, it } from 'vitest';
import { DEFAULT_CUE_MASS } from '../src/core/constants';
import type { ShotInput } from '../src/core/types';
import type { ServerMessage } from '../src/net/protocol';
import { SnookerRoomManager, type ClientTransport } from '../server/roomManager';

class MockClient implements ClientTransport {
  readonly id: string;
  readonly inbox: ServerMessage[] = [];

  constructor(id: string) {
    this.id = id;
  }

  send(msg: ServerMessage): void {
    this.inbox.push(msg);
  }

  lastOf<T extends ServerMessage['type']>(
    type: T,
  ): Extract<ServerMessage, { type: T }> | undefined {
    for (let i = this.inbox.length - 1; i >= 0; i--) {
      if (this.inbox[i].type === type) {
        return this.inbox[i] as Extract<ServerMessage, { type: T }>;
      }
    }
    return undefined;
  }
}

function makeShot(overrides: Partial<ShotInput> = {}): ShotInput {
  return {
    aimAngle: 0,
    elevation: 0.04,
    tipOffsetX: 0,
    tipOffsetY: 0,
    cueSpeed: 1.5,
    cueMass: DEFAULT_CUE_MASS,
    chalkLevel: 1,
    lateralErrorRad: 0,
    ...overrides,
  };
}

describe('Authoritative 1v1 Online Snooker RoomManager (Sprint 4)', () => {
  it('1. creates a room, lets friend join, and initializes a 147-point frame', () => {
    const mgr = new SnookerRoomManager();
    const p1 = new MockClient('c1');
    const p2 = new MockClient('c2');

    mgr.handleMessage(p1, { type: 'create_room', playerName: '房主' });
    const joined1 = p1.lastOf('room_joined')!;
    expect(joined1).toBeDefined();
    expect(joined1.seat).toBe(0);
    expect(joined1.roomCode).toHaveLength(6);
    expect(joined1.matchState.remainingPointsOnTable).toBe(147);

    mgr.handleMessage(p2, {
      type: 'join_room',
      roomCode: joined1.roomCode,
      playerName: '朋友',
    });
    const joined2 = p2.lastOf('room_joined')!;
    expect(joined2.seat).toBe(1);
    expect(joined2.players[0]?.name).toBe('房主');
    expect(joined2.players[1]?.name).toBe('朋友');
    expect(p1.lastOf('room_updated')?.players[1]?.connected).toBe(true);
  });

  it('2. rejects out-of-turn shot submissions with NOT_YOUR_TURN', () => {
    const mgr = new SnookerRoomManager();
    const p1 = new MockClient('c1');
    const p2 = new MockClient('c2');
    mgr.handleMessage(p1, { type: 'create_room', playerName: 'P1' });
    const code = p1.lastOf('room_joined')!.roomCode;
    mgr.handleMessage(p2, { type: 'join_room', roomCode: code, playerName: 'P2' });

    mgr.handleMessage(p2, { type: 'submit_shot', shot: makeShot() });
    const err = p2.lastOf('error');
    expect(err?.code).toBe('NOT_YOUR_TURN');
  });

  it('3. simulates valid shot authoritatively and broadcasts identical shot_committed to both seats', () => {
    const mgr = new SnookerRoomManager();
    const p1 = new MockClient('c1');
    const p2 = new MockClient('c2');
    mgr.handleMessage(p1, { type: 'create_room', playerName: 'P1' });
    const code = p1.lastOf('room_joined')!.roomCode;
    mgr.handleMessage(p2, { type: 'join_room', roomCode: code, playerName: 'P2' });

    // Classic break-off shot aimed straight into red triangle
    mgr.handleMessage(p1, {
      type: 'submit_shot',
      shot: makeShot({ aimAngle: 0.05, cueSpeed: 2.2 }),
    });

    const commit1 = p1.lastOf('shot_committed');
    const commit2 = p2.lastOf('shot_committed');
    expect(commit1).toBeDefined();
    expect(commit2).toEqual(commit1);
    expect(commit1!.shotSeq).toBe(1);
    expect(commit1!.strikerSeat).toBe(0);
  });

  it('4. enforces Foul & a Miss decision ownership and supports reset_and_replay', () => {
    const mgr = new SnookerRoomManager();
    const p1 = new MockClient('c1');
    const p2 = new MockClient('c2');
    mgr.handleMessage(p1, { type: 'create_room', playerName: 'P1' });
    const code = p1.lastOf('room_joined')!.roomCode;
    mgr.handleMessage(p2, { type: 'join_room', roomCode: code, playerName: 'P2' });

    // Intentional air-shot backward into baulk cushion -> Foul & a Miss!
    mgr.handleMessage(p1, {
      type: 'submit_shot',
      shot: makeShot({ aimAngle: Math.PI, cueSpeed: 0.8 }),
    });
    const commit = p1.lastOf('shot_committed')!;
    expect(commit.authoritativeState.phase).toBe('awaiting_foul_decision');
    expect(commit.authoritativeState.pendingFoul?.isMiss).toBe(true);

    // Offender (P1) cannot submit foul decision
    mgr.handleMessage(p1, { type: 'foul_decision', decision: 'play_on' });
    expect(p1.lastOf('error')?.code).toBe('NOT_YOUR_TURN');

    // Beneficiary (P2) demands reset_and_replay!
    mgr.handleMessage(p2, { type: 'foul_decision', decision: 'reset_and_replay' });
    const updated = p1.lastOf('room_updated')!;
    expect(updated.matchState.activePlayer).toBe(0);
    expect(updated.matchState.scores).toEqual([0, 4]);
    expect(updated.matchState.phase).toBe('break_off');
  });

  it('5. restores seat and authoritative score seamlessly on reconnectToken rejoin', () => {
    const mgr = new SnookerRoomManager();
    const p1 = new MockClient('c1');
    const p2 = new MockClient('c2');
    mgr.handleMessage(p1, { type: 'create_room', playerName: '房主' });
    const joined1 = p1.lastOf('room_joined')!;
    mgr.handleMessage(p2, { type: 'join_room', roomCode: joined1.roomCode, playerName: '朋友' });
    const joined2 = p2.lastOf('room_joined')!;

    // P2 disconnects (e.g. refreshes browser)
    mgr.handleDisconnect(p2.id);
    expect(p1.lastOf('room_updated')?.players[1]?.connected).toBe(false);

    // P2 reconnects with saved token
    const p2Reconnected = new MockClient('c2_new');
    mgr.handleMessage(p2Reconnected, {
      type: 'join_room',
      roomCode: joined1.roomCode,
      playerName: '朋友',
      reconnectToken: joined2.reconnectToken,
    });
    const rejoined = p2Reconnected.lastOf('room_joined')!;
    expect(rejoined.seat).toBe(1);
    expect(rejoined.players[1]?.connected).toBe(true);
  });

  it('6. forwards live aim_update ONLY to the opponent, never echoed back to striker', () => {
    const mgr = new SnookerRoomManager();
    const p1 = new MockClient('c1');
    const p2 = new MockClient('c2');
    mgr.handleMessage(p1, { type: 'create_room', playerName: 'P1' });
    const code = p1.lastOf('room_joined')!.roomCode;
    mgr.handleMessage(p2, { type: 'join_room', roomCode: code, playerName: 'P2' });

    mgr.handleMessage(p1, {
      type: 'aim_update',
      aimAngle: 0.42,
      elevation: 0.05,
      tipOffsetX: 0.002,
      tipOffsetY: -0.005,
      cuePullback: 0.14,
    });

    expect(p1.lastOf('opponent_aim')).toBeUndefined();
    const oppAim = p2.lastOf('opponent_aim');
    expect(oppAim?.seat).toBe(0);
    expect(oppAim?.aimAngle).toBeCloseTo(0.42, 5);
    expect(oppAim?.cuePullback).toBeCloseTo(0.14, 5);
  });

  it('7. handles concession and alternates break starter on request_rematch', () => {
    const mgr = new SnookerRoomManager();
    const p1 = new MockClient('c1');
    const p2 = new MockClient('c2');
    mgr.handleMessage(p1, { type: 'create_room', playerName: 'P1' });
    const code = p1.lastOf('room_joined')!.roomCode;
    mgr.handleMessage(p2, { type: 'join_room', roomCode: code, playerName: 'P2' });

    mgr.handleMessage(p1, { type: 'concede' });
    const ended = p2.lastOf('room_updated')!;
    expect(ended.matchState.phase).toBe('frame_over');
    expect(ended.matchState.winner).toBe(1);

    mgr.handleMessage(p2, { type: 'request_rematch' });
    const restarted = p1.lastOf('room_updated')!;
    expect(restarted.matchState.phase).toBe('break_off');
    expect(restarted.matchState.activePlayer).toBe(1); // Alternated starter!
    expect(restarted.matchState.scores).toEqual([0, 0]);
  });
});
