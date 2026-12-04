import type { ShotInput, Vec2 } from '../core/types';
import type { ColorBall, FoulDecision, PlayerIndex, SnookerMatchState } from '../rules/types';
import type {
  ClientMessage,
  LiveAimPayload,
  OnlinePlayerSummary,
  ServerMessage,
} from './protocol';

export type OnlineConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface OnlineClientCallbacks {
  onStatusChange: (status: OnlineConnectionStatus, detail?: string) => void;
  onRoomJoined: (msg: Extract<ServerMessage, { type: 'room_joined' }>) => void;
  onRoomUpdated: (msg: Extract<ServerMessage, { type: 'room_updated' }>) => void;
  onOpponentAim: (msg: Extract<ServerMessage, { type: 'opponent_aim' }>) => void;
  onShotCommitted: (msg: Extract<ServerMessage, { type: 'shot_committed' }>) => void;
  onServerError: (code: string, message: string) => void;
}

const TOKEN_STORAGE_PREFIX = 'real_snooker_token_';

export function resolveWebSocketUrl(): string {
  const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_WS_URL;
  if (envUrl && envUrl.trim().length > 0) {
    return envUrl.trim();
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export class SnookerOnlineClient {
  private ws: WebSocket | null = null;
  private status: OnlineConnectionStatus = 'disconnected';
  private callbacks: OnlineClientCallbacks;

  private roomCode: string | null = null;
  private seat: PlayerIndex | null = null;
  private lastAimSentMs = 0;
  private pingTimer = 0;

  constructor(callbacks: OnlineClientCallbacks) {
    this.callbacks = callbacks;
  }

  getStatus(): OnlineConnectionStatus {
    return this.status;
  }

  getRoomCode(): string | null {
    return this.roomCode;
  }

  getSeat(): PlayerIndex | null {
    return this.seat;
  }

  createRoom(playerName: string): void {
    this.connectAndSend({ type: 'create_room', playerName: playerName.trim() || '房主' });
  }

  joinRoom(roomCode: string, playerName: string): void {
    const code = roomCode.trim().toUpperCase();
    const savedToken = this.loadStoredToken(code) ?? undefined;
    this.connectAndSend({
      type: 'join_room',
      roomCode: code,
      playerName: playerName.trim() || '挑战者',
      reconnectToken: savedToken,
    });
  }

  disconnect(): void {
    window.clearInterval(this.pingTimer);
    this.pingTimer = 0;
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    this.roomCode = null;
    this.seat = null;
    this.setStatus('disconnected');
  }

  sendAimUpdate(payload: LiveAimPayload): void {
    const now = performance.now();
    if (now - this.lastAimSentMs < 65) return; // ~15 Hz throttle
    this.lastAimSentMs = now;
    this.send({ type: 'aim_update', ...payload });
  }

  sendPlaceCueBall(pos: Vec2): void {
    this.send({ type: 'place_cue_ball', pos });
  }

  sendNominateColor(color: ColorBall): void {
    this.send({ type: 'nominate_color', color });
  }

  sendDeclareFreeBall(ballId: string): void {
    this.send({ type: 'declare_free_ball', ballId });
  }

  sendShot(shot: ShotInput): void {
    this.send({ type: 'submit_shot', shot });
  }

  sendFoulDecision(decision: FoulDecision): void {
    this.send({ type: 'foul_decision', decision });
  }

  sendConcede(): void {
    this.send({ type: 'concede' });
  }

  sendRematch(): void {
    this.send({ type: 'request_rematch' });
  }

  private connectAndSend(initialMsg: ClientMessage): void {
    this.disconnect();
    const url = resolveWebSocketUrl();
    this.setStatus('connecting', `连接中 ${url}`);

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.setStatus('connected');
        this.send(initialMsg);
        this.pingTimer = window.setInterval(() => {
          this.send({ type: 'ping', ts: Date.now() });
        }, 20000);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as ServerMessage;
          this.handleMessage(msg);
        } catch {
          // ignore malformed frames
        }
      };

      ws.onerror = () => {
        this.setStatus('error', '无法连接联机服务器（请先启动 npm run server 或配置 VITE_WS_URL）');
      };

      ws.onclose = () => {
        window.clearInterval(this.pingTimer);
        this.pingTimer = 0;
        if (this.status !== 'error') {
          this.setStatus('disconnected', '连接已断开');
        }
      };
    } catch {
      this.setStatus('error', 'WebSocket 初始化失败');
    }
  }

  private handleMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'room_joined':
        this.roomCode = msg.roomCode;
        this.seat = msg.seat;
        this.saveStoredToken(msg.roomCode, msg.reconnectToken);
        this.callbacks.onRoomJoined(msg);
        break;
      case 'room_updated':
        this.callbacks.onRoomUpdated(msg);
        break;
      case 'opponent_aim':
        this.callbacks.onOpponentAim(msg);
        break;
      case 'shot_committed':
        this.callbacks.onShotCommitted(msg);
        break;
      case 'error':
        this.callbacks.onServerError(msg.code, msg.message);
        break;
      case 'pong':
        break;
    }
  }

  private send(msg: ClientMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  private setStatus(status: OnlineConnectionStatus, detail?: string): void {
    this.status = status;
    this.callbacks.onStatusChange(status, detail);
  }

  private saveStoredToken(code: string, token: string): void {
    try {
      sessionStorage.setItem(`${TOKEN_STORAGE_PREFIX}${code}`, token);
    } catch {
      // ignore storage restriction
    }
  }

  private loadStoredToken(code: string): string | null {
    try {
      return sessionStorage.getItem(`${TOKEN_STORAGE_PREFIX}${code}`);
    } catch {
      return null;
    }
  }
}

export type { OnlinePlayerSummary, SnookerMatchState };
