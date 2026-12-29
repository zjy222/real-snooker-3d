import { describe, expect, it } from 'vitest';
import { DEFAULT_CUE_MASS } from '../src/core/constants';
import type { ShotInput } from '../src/core/types';
import {
  buildConnectPacket,
  buildPublishPacket,
  MqttPacketStreamParser,
} from '../src/net/mqttRelay';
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
  it('shares one toss, rejects early shots, and accepts only one decision from its winner', () => {
    const mgr = new SnookerRoomManager();
    const players = [new MockClient('a'), new MockClient('b')];
    mgr.handleMessage(players[0], { type: 'create_room', playerName: 'A' });
    const { roomCode, matchState: s } = players[0].lastOf('room_joined')!;
    mgr.handleMessage(players[1], { type: 'join_room', roomCode, playerName: 'B' });
    // Mock transports receive the live room state, so set up the last pot here.
    s.phase = 'playing';
    s.targetMode = 'clearance';
    s.scores = [50, 57];
    s.cueBallInHand = false;
    s.remainingPointsOnTable = 7;
    for (const b of s.balls) {
      if (b.id === 'cue' || b.id === 'black') Object.assign(b.pos, { x: 0, y: b.id === 'cue' ? -0.4725 : 0.28 });
      else b.status = 'potted';
    }
    const shot = makeShot({ aimAngle: Math.PI / 2, elevation: 0.028, tipOffsetY: -0.006, cueSpeed: 2 });
    mgr.handleMessage(players[0], { type: 'submit_shot', shot });
    const tied = players[0].lastOf('shot_committed')!.authoritativeState;
    expect(tied).toMatchObject({ phase: 'awaiting_black_choice', scores: [57, 57] });
    expect(players[1].lastOf('shot_committed')!.authoritativeState).toEqual(tied);
    const owner = players[tied.activePlayer], other = players[1 - tied.activePlayer];
    mgr.handleMessage(owner, { type: 'submit_shot', shot });
    mgr.handleMessage(owner, { type: 'place_cue_ball', pos: { x: -1.2, y: 0 } });
    expect(owner.inbox.filter(m => m.type === 'error')).toHaveLength(2);
    mgr.handleMessage(other, { type: 'black_choice', choice: 'play' });
    expect(other.lastOf('error')?.code).toBe('INVALID_ACTION');
    mgr.handleMessage(owner, { type: 'black_choice', choice: 'pass' });
    const next = other.lastOf('room_updated')!.matchState;
    expect(next).toMatchObject({ phase: 'respot_black', cueBallInHand: true, activePlayer: 1 - tied.activePlayer });
    expect(owner.lastOf('room_updated')!.matchState).toEqual(next);
    mgr.handleMessage(owner, { type: 'black_choice', choice: 'play' });
    expect(owner.inbox.filter(m => m.type === 'error')).toHaveLength(3);
  });

  it('shares format, individual tracks, gestures and alternate breaks across the series', () => {
    const mgr = new SnookerRoomManager();
    const a = new MockClient('a'), b = new MockClient('b');
    mgr.handleMessage(a, { type: 'create_room', playerName: 'A', format: 3, music: 2 });
    const { roomCode } = a.lastOf('room_joined')!;
    mgr.handleMessage(b, { type: 'join_room', roomCode, playerName: 'B', music: 3 });
    expect(b.lastOf('room_joined')!.matchState.tour).toMatchObject({format: 3, entries: [2, 3]});
    mgr.handleMessage(b, { type: 'salute', kind: 'tap' });
    expect(a.lastOf('salute')).toMatchObject({seat: 1, kind: 'tap'});
    mgr.handleMessage(a, { type: 'concede' });
    mgr.handleMessage(b, { type: 'request_rematch' });
    const state = a.lastOf('room_updated')!.matchState;
    expect(state.activePlayer).toBe(1);
    expect(state.tour?.frames).toEqual([0, 1]);
    expect(b.lastOf('room_updated')!.matchState).toEqual(state);
  });

  it('keeps eight-ball rooms isolated, authoritative and in the right mode after rematch', () => {
    const mgr = new SnookerRoomManager();
    const host = new MockClient('pool-host');
    const friend = new MockClient('pool-friend');
    mgr.handleMessage(host, { type: 'create_room', playerName: 'Host', game: 'eight' });
    const { roomCode, matchState } = host.lastOf('room_joined')!;
    expect(matchState.balls).toHaveLength(16);
    const join = { type: 'join_room', playerName: 'Guest', roomCode } as const;
    mgr.handleMessage(friend, join);
    expect(friend.lastOf('error')?.code).toBe('INVALID_ACTION');
    mgr.handleMessage(friend, { ...join, game: 'eight' });
    expect(friend.lastOf('room_joined')?.matchState.pool?.hand).toBe('head');
    const token = friend.lastOf('room_joined')!.reconnectToken;
    mgr.handleMessage(friend, { ...join, game: 'eight' });
    expect(friend.inbox.filter(msg => msg.type === 'room_joined')).toHaveLength(2);
    expect(friend.lastOf('room_joined')!.reconnectToken).toBe(token);
    mgr.handleMessage(host, { type: 'place_cue_ball', pos: { x: -1, y: 0 } });
    mgr.handleMessage(host, { type: 'submit_shot', shot: makeShot({ cueSpeed: .1 }) });
    const state = host.lastOf('shot_committed')!.authoritativeState;
    expect(state.preShotSnapshot!.balls[0].pos.x).toBe(-1);
    expect(state.pool?.choice).toBe('short');
    expect(friend.lastOf('shot_committed')!.authoritativeState).toEqual(state);
    mgr.handleMessage(friend, { type: 'foul_decision', decision: 'play_on' });
    expect(host.lastOf('room_updated')!.matchState.pool?.hand).toBe('table');
    mgr.handleMessage(host, { type: 'call_ball', ballId: 'p1' });
    expect(host.lastOf('error')?.code).toBe('NOT_YOUR_TURN');
    mgr.handleMessage(friend, { type: 'call_ball', ballId: 'p8' });
    expect(friend.lastOf('error')?.code).toBe('INVALID_ACTION');
    for (const ballId of ['p2', 'p1', null]) {
      mgr.handleMessage(friend, { type: 'call_ball', ballId });
      for (const client of [friend, host]) {
        expect(client.lastOf('room_updated')!.matchState.pool?.calledBallId).toBe(ballId ?? undefined);
      }
    }
    mgr.handleMessage(friend, { type: 'concede' });
    mgr.handleMessage(host, { type: 'request_rematch' });
    expect(friend.lastOf('room_updated')!.matchState.pool?.hand).toBe('head');
  });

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
      shot: makeShot({ aimAngle: 0.05, cueSpeed: 2.2, followThrough: 0.009 }),
    });

    const commit1 = p1.lastOf('shot_committed');
    const commit2 = p2.lastOf('shot_committed');
    expect(commit1).toBeDefined();
    expect(commit2).toEqual(commit1);
    expect(commit1!.shotSeq).toBe(1);
    expect(commit1!.shot.followThrough).toBe(0.009);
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

describe('Zero-Server MQTT-over-WSS Packet Codec & Streaming Parser', () => {
  it('1. encodes & decodes multi-byte Remaining Length and UTF-8 Chinese + 4KB payloads losslessly', () => {
    const parser = new MqttPacketStreamParser();
    const largeSummary = '斯诺克冠军测试—'.repeat(280); // > 4 KB UTF-8 JSON payload
    const payload = JSON.stringify({
      type: 'room_updated',
      announcement: largeSummary,
      players: [{ name: '奥沙利文·测试' }, { name: '丁俊晖·好友' }],
    });
    const topic = 'realsnooker3d/v1/room/ABC123/h2c/guest_1';
    const packet = buildPublishPacket(topic, payload);
    expect(packet.length).toBeGreaterThan(4096);

    const parsed = parser.push(packet);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].type).toBe('publish');
    expect(parsed[0].topic).toBe(topic);
    expect(parsed[0].payload).toBe(payload);
  });

  it('2. reassembles fragmented frames and splits coalesced multi-packet frames', () => {
    const parser = new MqttPacketStreamParser();
    const connack = new Uint8Array([0x20, 0x02, 0x00, 0x00]);
    expect(new MqttPacketStreamParser().push(new Uint8Array([0x90, 3, 0, 1, 128]))[0].returnCode).toBe(128);
    const suback = new Uint8Array([0x90, 0x03, 0x00, 0x01, 0x00]);
    const pub = buildPublishPacket('realsnooker3d/v1/room/XYZ999/c2h/g1', '{"type":"ping","ts":42}');
    const connectPkt = buildConnectPacket('test_client');
    expect(connectPkt[0]).toBe(0x10);

    // Feed coalesced CONNACK + SUBACK + first half of PUBLISH
    const combined = new Uint8Array(connack.length + suback.length + pub.length);
    combined.set(connack, 0);
    combined.set(suback, connack.length);
    combined.set(pub, connack.length + suback.length);

    const cut = connack.length + suback.length + 9;
    const part1 = parser.push(combined.subarray(0, cut));
    expect(part1.map((p) => p.type)).toEqual(['connack', 'suback']);

    const part2 = parser.push(combined.subarray(cut));
    expect(part2).toHaveLength(1);
    expect(part2[0]).toEqual({
      type: 'publish',
      topic: 'realsnooker3d/v1/room/XYZ999/c2h/g1',
      payload: '{"type":"ping","ts":42}',
    });
  });
});
