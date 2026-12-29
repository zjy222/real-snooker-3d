import * as cup from '../src/match/competition';
import * as eight from '../src/eight/rules';
import { poolPhysics } from '../src/eight/ai';
import { BAULK_LINE_X, D_RADIUS } from '../src/core/constants';
import type { IPhysicsEngine } from '../src/core/types';
import type {
  ClientMessage,
  OnlinePlayerSummary,
  ServerMessage,
} from '../src/net/protocol';
import { defaultPhysicsEngine } from '../src/physics';
import {
  applyFoulDecision,
  chooseBlackOrder,
  concedeFrame,
  declareFreeBall,
  nominateColor,
  placeCueBallInD,
} from '../src/rules/snookerRules';
import type { PlayerIndex, SnookerMatchState } from '../src/rules/types';

export interface ClientTransport {
  readonly id: string;
  send(msg: ServerMessage): void;
}

interface SeatSession {
  seat: PlayerIndex;
  name: string;
  reconnectToken: string;
  client: ClientTransport | null;
}

interface RoomState {
  code: string;
  players: [SeatSession | null, SeatSession | null];
  matchState: SnookerMatchState;
  shotSeq: number;
  nextFrameStarter: PlayerIndex;
  lastActivityAt: number;
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const IDLE_TTL_MS = 30 * 60 * 1000;

function getRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function generateRoomCode(): string {
  const bytes = getRandomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return out;
}

function generateToken(): string {
  const bytes = getRandomBytes(16);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function sanitizeName(raw: string, fallback: string): string {
  const trimmed = raw.trim().slice(0, 16);
  return trimmed.length > 0 ? trimmed : fallback;
}

/**
 * Transport-agnostic, Server-Authoritative 1v1 Snooker Room Manager.
 * Runs the exact same AdvancedPhysicsEngine + WPBSA rules state machine on the server
 * so both clients stay 100% synchronized with tiny JSON payloads.
 */
export class SnookerRoomManager {
  private rooms = new Map<string, RoomState>();
  private clientToSeat = new Map<string, { roomCode: string; seat: PlayerIndex }>();
  private physics: IPhysicsEngine;

  constructor(physics: IPhysicsEngine = defaultPhysicsEngine) {
    this.physics = physics;
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  pruneIdleRooms(now = Date.now()): number {
    let removed = 0;
    for (const [code, room] of this.rooms) {
      const anyOnline = room.players[0]?.client !== null || room.players[1]?.client !== null;
      if (!anyOnline && now - room.lastActivityAt > IDLE_TTL_MS) {
        this.rooms.delete(code);
        removed++;
      }
    }
    return removed;
  }

  handleDisconnect(clientId: string): void {
    const binding = this.clientToSeat.get(clientId);
    if (!binding) return;
    this.clientToSeat.delete(clientId);

    const room = this.rooms.get(binding.roomCode);
    if (!room) return;
    const seatSession = room.players[binding.seat];
    if (seatSession && seatSession.client?.id === clientId) {
      seatSession.client = null;
      room.lastActivityAt = Date.now();
      this.broadcastRoomUpdated(room, `${seatSession.name} 暂时断线，等待重连...`);
    }
  }

  handleMessage(client: ClientTransport, msg: ClientMessage): void {
    if (msg.type === 'clock' || msg.type === 'submit_shot' || msg.type === 'place_cue_ball') {
      const id = this.clientToSeat.get(client.id);
      const room = id && this.rooms.get(id.roomCode);
      if (room?.matchState.tour?.format === 0) {
        const before = room.matchState;
        room.matchState = cup.expired(before, Date.now());
        if (before !== room.matchState) {
          this.broadcastRoomUpdated(
            room,
            room.matchState.winner !== null
              ? '比赛时间到'
              : room.matchState.tour?.blue
                ? '蓝球决胜'
                : '出杆超时 · 全台自由球',
          );
          return;
        }
      }
    }
    const binding = this.clientToSeat.get(client.id);
    if (binding && this.rooms.get(binding.roomCode)?.matchState.phase === 'awaiting_black_choice') {
      if (msg.type === 'aim_update') return;
      if (['submit_shot', 'place_cue_ball', 'nominate_color', 'declare_free_ball', 'call_ball'].includes(msg.type)) {
        client.send({ type: 'error', code: 'INVALID_ACTION', message: '请等待争黑出杆顺序确定' });
        return;
      }
    }
    switch (msg.type) {
      case 'black_choice': {
        const ctx = this.getRoomAndSeat(client);
        if (!ctx) return;
        const { room, seat } = ctx;
        const state = room.matchState;
        const next = chooseBlackOrder(state, seat, msg.choice);
        if (state === next) {
          client.send({ type: 'error', code: 'INVALID_ACTION', message: '当前不能选择争黑顺序' });
          return;
        }
        room.matchState = next;
        this.broadcastRoomUpdated(room, '争黑 · ' + room.players[next.activePlayer]!.name + ' 先打');
        return;
      }
      case 'clock':
        return;
      case 'salute': {
        const ctx = this.getRoomAndSeat(client);
        if (ctx && (msg.kind === 'tap' || msg.kind === 'sorry'))
          ctx.room.players[1 - ctx.seat]?.client?.send({ type: 'salute', kind: msg.kind, seat: ctx.seat });
        return;
      }
      case 'ping':
        client.send({ type: 'pong', ts: msg.ts });
        return;
      case 'create_room':
        this.handleCreateRoom(client, msg.playerName, msg.game === 'eight', msg.format, msg.music);
        return;
      case 'join_room':
        this.handleJoinRoom(
          client,
          msg.roomCode,
          msg.playerName,
          msg.game === 'eight',
          msg.reconnectToken,
          msg.music,
        );
        return;
      case 'aim_update':
        this.handleAimUpdate(client, msg);
        return;
      case 'call_ball':
        this.handleCallBall(client, msg.ballId);
        return;
      case 'place_cue_ball':
        this.handlePlaceCueBall(client, msg.pos);
        return;
      case 'nominate_color':
        this.handleNominateColor(client, msg.color);
        return;
      case 'declare_free_ball':
        this.handleDeclareFreeBall(client, msg.ballId);
        return;
      case 'submit_shot':
        this.handleSubmitShot(client, msg.shot);
        return;
      case 'foul_decision':
        this.handleFoulDecision(client, msg.decision);
        return;
      case 'concede':
        this.handleConcede(client);
        return;
      case 'request_rematch':
        this.handleRequestRematch(client);
        return;
      default:
        client.send({
          type: 'error',
          code: 'BAD_MESSAGE',
          message: '未知的客户端消息类型',
        });
    }
  }

  private handleCreateRoom(
    client: ClientTransport,
    playerName: string,
    pool: boolean,
    format?: number,
    music?: number,
  ): void {
    this.handleDisconnect(client.id);

    let code = generateRoomCode();
    while (this.rooms.has(code)) {
      code = generateRoomCode();
    }

    const token = generateToken();
    const host: SeatSession = {
      seat: 0,
      name: sanitizeName(playerName, '房主'),
      reconnectToken: token,
      client,
    };

    const room: RoomState = {
      code,
      players: [host, null],
      matchState: pool ? eight.newRack() : cup.startTour(cup.formatOf(format), 0, [cup.track(music), 0]),
      shotSeq: 0,
      nextFrameStarter: 1,
      lastActivityAt: Date.now(),
    };

    this.rooms.set(code, room);
    this.clientToSeat.set(client.id, { roomCode: code, seat: 0 });

    client.send({
      type: 'room_joined',
      serverNow: Date.now(),
      roomCode: code,
      seat: 0,
      reconnectToken: token,
      players: this.summarizePlayers(room),
      matchState: room.matchState,
    });
  }

  private handleJoinRoom(
    client: ClientTransport,
    rawCode: string,
    playerName: string,
    pool: boolean,
    reconnectToken?: string,
    music?: number,
  ): void {
    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (room && !!room.matchState.pool !== pool) {
      client.send({ type: 'error', code: 'INVALID_ACTION', message: '球种不匹配，请使用房主分享的链接进入' });
      return;
    }
    if (!room) {
      client.send({
        type: 'error',
        code: 'ROOM_NOT_FOUND',
        message: `未找到房间 ${code}，请检查房间号或让房主重新创建`,
      });
      return;
    }

    room.lastActivityAt = Date.now();

    // A lost join acknowledgement can cause a retry on a second relay.
    // Acknowledge the same transport without dropping its assigned seat.
    const current = this.clientToSeat.get(client.id);
    if (current?.roomCode === code) {
      const session = room.players[current.seat];
      if (session?.client === client) {
        client.send({
          type: 'room_joined',
          serverNow: Date.now(),
          roomCode: code,
          seat: current.seat,
          reconnectToken: session.reconnectToken,
          players: this.summarizePlayers(room),
          matchState: room.matchState,
        });
        return;
      }
    }
    this.handleDisconnect(client.id);

    // 1. Check reconnect token match first (seamless page-refresh recovery!)
    if (reconnectToken) {
      for (const seat of [0, 1] as const) {
        const existing = room.players[seat];
        if (existing && existing.reconnectToken === reconnectToken) {
          if (existing.client && existing.client.id !== client.id) {
            this.clientToSeat.delete(existing.client.id);
          }
          existing.client = client;
          this.clientToSeat.set(client.id, { roomCode: code, seat });
          client.send({
            type: 'room_joined',
            serverNow: Date.now(),
            roomCode: code,
            seat,
            reconnectToken: existing.reconnectToken,
            players: this.summarizePlayers(room),
            matchState: room.matchState,
          });
          this.broadcastRoomUpdated(room, `${existing.name} 已重新连接`, client.id);
          return;
        }
      }
    }

    // 2. Claim an empty seat (normally seat 1)
    let assignedSeat: PlayerIndex | null = null;
    if (room.players[0] === null) assignedSeat = 0;
    else if (room.players[1] === null) assignedSeat = 1;

    if (assignedSeat === null) {
      client.send({
        type: 'error',
        code: 'ROOM_FULL',
        message: `房间 ${code} 已满员（2/2）`,
      });
      return;
    }

    const token = generateToken();
    const session: SeatSession = {
      seat: assignedSeat,
      name: sanitizeName(playerName, assignedSeat === 0 ? '房主' : '挑战者'),
      reconnectToken: token,
      client,
    };
    room.players[assignedSeat] = session;
    if (room.matchState.tour) {
      room.matchState.tour.entries[assignedSeat] = cup.track(music);
      room.matchState.tour.ready = Date.now();
    }
    this.clientToSeat.set(client.id, { roomCode: code, seat: assignedSeat });

    client.send({
      type: 'room_joined',
      serverNow: Date.now(),
      roomCode: code,
      seat: assignedSeat,
      reconnectToken: token,
      players: this.summarizePlayers(room),
      matchState: room.matchState,
    });

    this.broadcastRoomUpdated(room, `${session.name} 加入房间，1v1 开局！`, client.id);
  }

  private getRoomAndSeat(client: ClientTransport): { room: RoomState; seat: PlayerIndex } | null {
    const binding = this.clientToSeat.get(client.id);
    if (!binding) {
      client.send({
        type: 'error',
        code: 'INVALID_ACTION',
        message: '你当前不在任何房间中',
      });
      return null;
    }
    const room = this.rooms.get(binding.roomCode);
    if (!room) {
      this.clientToSeat.delete(client.id);
      client.send({
        type: 'error',
        code: 'ROOM_NOT_FOUND',
        message: '房间已关闭',
      });
      return null;
    }
    room.lastActivityAt = Date.now();
    return { room, seat: binding.seat };
  }

  private handleAimUpdate(
    client: ClientTransport,
    msg: Extract<ClientMessage, { type: 'aim_update' }>,
  ): void {
    const ctx = this.getRoomAndSeat(client);
    if (!ctx) return;
    const { room, seat } = ctx;
    if (room.matchState.activePlayer !== seat) return;

    const opponent = room.players[seat === 0 ? 1 : 0];
    opponent?.client?.send({
      type: 'opponent_aim',
      seat,
      aimAngle: msg.aimAngle,
      elevation: msg.elevation,
      tipOffsetX: msg.tipOffsetX,
      tipOffsetY: msg.tipOffsetY,
      cuePullback: msg.cuePullback,
    });
  }

  private handleCallBall(client: ClientTransport, id: string | null): void {
    const ctx = this.getRoomAndSeat(client);
    if (!ctx) return;
    const { room, seat } = ctx;
    if (room.matchState.activePlayer !== seat) {
      client.send({ type: 'error', code: 'NOT_YOUR_TURN', message: '只能由击球方报球' });
      return;
    }
    const next = eight.callBall(room.matchState, id);
    if (next === room.matchState) {
      client.send({ type: 'error', code: 'INVALID_ACTION', message: '当前不能声明该目标球' });
      return;
    }
    room.matchState = next;
    this.broadcastRoomUpdated(room);
  }

  private handlePlaceCueBall(client: ClientTransport, pos: { x: number; y: number }): void {
    const ctx = this.getRoomAndSeat(client);
    if (!ctx) return;
    const { room, seat } = ctx;
    if (room.matchState.activePlayer !== seat) {
      client.send({ type: 'error', code: 'NOT_YOUR_TURN', message: '现在不是你的回合' });
      return;
    }
    const next = (
      room.matchState.pool
        ? eight.place
        : room.matchState.tour?.anywhere
          ? cup.placeAnywhere
          : placeCueBallInD
    )(room.matchState, pos);
    if (next !== room.matchState) {
      room.matchState = next;
      this.broadcastRoomUpdated(room);
    }
  }

  private handleNominateColor(
    client: ClientTransport,
    color: Extract<ClientMessage, { type: 'nominate_color' }>['color'],
  ): void {
    const ctx = this.getRoomAndSeat(client);
    if (!ctx) return;
    const { room, seat } = ctx;
    if (room.matchState.activePlayer !== seat) {
      client.send({ type: 'error', code: 'NOT_YOUR_TURN', message: '现在不是你的回合' });
      return;
    }
    if (room.matchState.pool) return;
    const next = nominateColor(room.matchState, color);
    if (next !== room.matchState) {
      room.matchState = next;
      this.broadcastRoomUpdated(room);
    }
  }

  private handleDeclareFreeBall(client: ClientTransport, ballId: string): void {
    const ctx = this.getRoomAndSeat(client);
    if (!ctx) return;
    const { room, seat } = ctx;
    if (room.matchState.activePlayer !== seat) {
      client.send({ type: 'error', code: 'NOT_YOUR_TURN', message: '现在不是你的回合' });
      return;
    }
    if (room.matchState.pool) return;
    const next = declareFreeBall(room.matchState, ballId);
    if (next !== room.matchState) {
      room.matchState = next;
      this.broadcastRoomUpdated(room, '已声明自由球');
    }
  }

  private handleSubmitShot(
    client: ClientTransport,
    shot: Extract<ClientMessage, { type: 'submit_shot' }>['shot'],
  ): void {
    const ctx = this.getRoomAndSeat(client);
    if (!ctx) return;
    const { room, seat } = ctx;

    if (!room.players[0] || !room.players[1]) {
      client.send({
        type: 'error',
        code: 'INVALID_ACTION',
        message: '等待对手加入后方可开球',
      });
      return;
    }

    const st = room.matchState;
    if (st.phase === 'awaiting_foul_decision' || st.phase === 'frame_over') {
      client.send({
        type: 'error',
        code: 'INVALID_ACTION',
        message: '当前阶段不可出杆',
      });
      return;
    }

    if (st.activePlayer !== seat) {
      client.send({
        type: 'error',
        code: 'NOT_YOUR_TURN',
        message: '现在是对手回合，请等待对手出杆',
      });
      return;
    }

    // Ensure cue ball is legally placed in D before evaluating
    this.ensureValidDPlacement(room);

    const simResult = (st.pool ? poolPhysics : this.physics).simulateShot(room.matchState.balls, shot);
    const evalRes = (st.pool ? eight.judge : cup.judge)(room.matchState, simResult);
    room.matchState = evalRes.nextState;
    if (room.matchState.phase !== 'awaiting_foul_decision' && room.matchState.phase !== 'frame_over') {
      this.ensureValidDPlacement(room);
    }

    room.shotSeq += 1;
    const committed: ServerMessage = {
      type: 'shot_committed',
      serverNow: Date.now(),
      shotSeq: room.shotSeq,
      strikerSeat: seat,
      shot,
      authoritativeState: room.matchState,
      refereeAnnouncement: evalRes.refereeAnnouncement,
    };

    for (const p of room.players) {
      p?.client?.send(committed);
    }
  }

  private handleFoulDecision(
    client: ClientTransport,
    decision: Extract<ClientMessage, { type: 'foul_decision' }>['decision'],
  ): void {
    const ctx = this.getRoomAndSeat(client);
    if (!ctx) return;
    const { room, seat } = ctx;
    const foul = room.matchState.pendingFoul;
    if (room.matchState.phase !== 'awaiting_foul_decision' || !foul) {
      client.send({
        type: 'error',
        code: 'INVALID_ACTION',
        message: '当前没有待处理的犯规裁决',
      });
      return;
    }
    if (foul.beneficiary !== seat) {
      client.send({
        type: 'error',
        code: 'NOT_YOUR_TURN',
        message: '只有无犯规方有权决定下一杆处理方式',
      });
      return;
    }

    const next = (room.matchState.pool ? eight.decide : applyFoulDecision)(room.matchState, decision);
    if (next === room.matchState) {
      client.send({
        type: 'error',
        code: 'INVALID_ACTION',
        message: '无效的犯规裁决选项',
      });
      return;
    }
    room.matchState = next;
    this.ensureValidDPlacement(room);

    const label =
      decision === 'reset_and_replay'
        ? '对手选择：复位重打 (Foul & a Miss)'
        : decision === 'force_opponent_play'
          ? '对手选择：让犯规方原地继续打'
          : '对手选择：自己继续击球';
    this.broadcastRoomUpdated(
      room,
      next.pool ? (next.phase === 'break_off' ? '重新开球' : '继续击球') : label,
    );
  }

  private handleConcede(client: ClientTransport): void {
    const ctx = this.getRoomAndSeat(client);
    if (!ctx) return;
    const { room, seat } = ctx;
    if (room.matchState.phase === 'frame_over') return;
    room.matchState = concedeFrame(room.matchState, seat);
    const name = room.players[seat]?.name ?? `P${seat + 1}`;
    this.broadcastRoomUpdated(room, `${name} 选择认输`);
  }

  private handleRequestRematch(client: ClientTransport): void {
    const ctx = this.getRoomAndSeat(client);
    if (!ctx) return;
    const { room } = ctx;
    if (room.matchState.phase !== 'frame_over') {
      client.send({
        type: 'error',
        code: 'INVALID_ACTION',
        message: '本局尚未结束',
      });
      return;
    }
    const starter = room.nextFrameStarter;
    room.nextFrameStarter = starter === 0 ? 1 : 0;
    room.matchState = room.matchState.pool ? eight.newRack(starter) : cup.nextFrame(room.matchState);
    room.shotSeq = 0;
    const starterName = room.players[starter]?.name ?? `P${starter + 1}`;
    this.broadcastRoomUpdated(room, `新开一局！由 ${starterName} 开球`);
  }

  private ensureValidDPlacement(room: RoomState): void {
    if (room.matchState.pool || room.matchState.tour?.anywhere || !room.matchState.cueBallInHand) return;
    const cue = room.matchState.balls.find((b) => b.id === 'cue');
    if (cue && cue.status === 'on_table' && this.physics.isValidDPosition(cue.pos, room.matchState.balls)) {
      if (room.matchState.phase === 'ball_in_hand_d') {
        room.matchState = placeCueBallInD(room.matchState, { x: cue.pos.x, y: cue.pos.y });
      }
      return;
    }

    const candidates = [
      { x: BAULK_LINE_X - 0.14, y: -0.11 },
      { x: BAULK_LINE_X - 0.14, y: 0.11 },
      { x: BAULK_LINE_X - 0.16, y: 0 },
      { x: BAULK_LINE_X - 0.08, y: -0.18 },
      { x: BAULK_LINE_X - 0.08, y: 0.18 },
    ];
    for (const pos of candidates) {
      const next = placeCueBallInD(room.matchState, pos);
      if (next !== room.matchState) {
        room.matchState = next;
        return;
      }
    }
    for (let r = 0.04; r <= D_RADIUS - 0.01; r += 0.03) {
      for (let a = Math.PI * 0.55; a <= Math.PI * 1.45; a += 0.25) {
        const next = placeCueBallInD(room.matchState, {
          x: BAULK_LINE_X + Math.cos(a) * r,
          y: Math.sin(a) * r,
        });
        if (next !== room.matchState) {
          room.matchState = next;
          return;
        }
      }
    }
  }

  private summarizePlayers(room: RoomState): [OnlinePlayerSummary | null, OnlinePlayerSummary | null] {
    return [
      room.players[0]
        ? {
            seat: 0,
            name: room.players[0].name,
            connected: room.players[0].client !== null,
          }
        : null,
      room.players[1]
        ? {
            seat: 1,
            name: room.players[1].name,
            connected: room.players[1].client !== null,
          }
        : null,
    ];
  }

  private broadcastRoomUpdated(room: RoomState, announcement?: string, excludeClientId?: string): void {
    const payload: ServerMessage = {
      type: 'room_updated',
      serverNow: Date.now(),
      roomCode: room.code,
      players: this.summarizePlayers(room),
      matchState: room.matchState,
      ...(announcement ? { announcement } : {}),
    };
    for (const p of room.players) {
      if (p?.client && p.client.id !== excludeClientId) {
        p.client.send(payload);
      }
    }
  }
}
