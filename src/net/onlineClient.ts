import Peer, { type DataConnection } from 'peerjs';
import { SnookerRoomManager, type ClientTransport } from '../../server/roomManager';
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
const PEER_PREFIX = 'realsnooker3d-v1-';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export function resolveWebSocketUrl(): string | null {
  const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_WS_URL;
  if (envUrl && envUrl.trim().length > 0) {
    return envUrl.trim();
  }
  const host = window.location.hostname;
  const isLocal =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.startsWith('192.168.') ||
    host.startsWith('10.');
  if (isLocal) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }
  // On static free hosts (Vercel / Cloudflare Pages / GitHub Pages / HF Static),
  // automatically use Zero-Server PeerJS P2P mode!
  return null;
}

/**
 * Dual-Mode Online 1v1 Client:
 * 1. Dedicated WebSocket Server mode (when VITE_WS_URL is set or running locally with npm start)
 * 2. Zero-Server Host-Authoritative PeerJS P2P mode (automatic on static free hosts like Vercel
 *    or GitHub Pages — zero backend server, zero credit card, zero cold start!).
 */
export class SnookerOnlineClient {
  private ws: WebSocket | null = null;
  private peer: Peer | null = null;
  private hostManager: SnookerRoomManager | null = null;
  private hostLocalTransport: ClientTransport | null = null;
  private peerConns = new Map<string, DataConnection>();
  private guestConn: DataConnection | null = null;
  private mode: 'none' | 'ws' | 'p2p_host' | 'p2p_guest' = 'none';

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
    const cleanName = playerName.trim() || '房主';
    const wsUrl = resolveWebSocketUrl();
    if (wsUrl) {
      this.connectWebSocket(wsUrl, { type: 'create_room', playerName: cleanName }, () => {
        // Automatic fallback to Zero-Server P2P if local WS server isn't running!
        this.startP2PHost(cleanName);
      });
    } else {
      this.startP2PHost(cleanName);
    }
  }

  joinRoom(roomCode: string, playerName: string): void {
    const code = roomCode.trim().toUpperCase();
    const cleanName = playerName.trim() || '挑战者';
    const savedToken = this.loadStoredToken(code) ?? undefined;
    const wsUrl = resolveWebSocketUrl();

    if (wsUrl) {
      this.connectWebSocket(
        wsUrl,
        { type: 'join_room', roomCode: code, playerName: cleanName, reconnectToken: savedToken },
        () => {
          this.startP2PGuest(code, cleanName, savedToken);
        },
      );
    } else {
      this.startP2PGuest(code, cleanName, savedToken);
    }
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

    for (const conn of this.peerConns.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.peerConns.clear();

    if (this.guestConn) {
      try {
        this.guestConn.close();
      } catch {
        // ignore
      }
      this.guestConn = null;
    }

    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }

    this.hostManager = null;
    this.hostLocalTransport = null;
    this.mode = 'none';
    this.roomCode = null;
    this.seat = null;
    this.setStatus('disconnected');
  }

  sendAimUpdate(payload: LiveAimPayload): void {
    const now = performance.now();
    if (now - this.lastAimSentMs < 65) return;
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

  // ==================== Mode 1: WebSocket Server ====================

  private connectWebSocket(
    url: string,
    initialMsg: ClientMessage,
    onInitialConnectFailure: () => void,
  ): void {
    this.disconnect();
    this.mode = 'ws';
    this.setStatus('connecting', '连接联机房间服务中...');

    let opened = false;
    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        opened = true;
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
          // ignore
        }
      };

      ws.onerror = () => {
        if (!opened) {
          ws.onclose = null;
          ws.close();
          this.ws = null;
          onInitialConnectFailure();
        } else {
          this.setStatus('error', '联机连接异常断开');
        }
      };

      ws.onclose = () => {
        window.clearInterval(this.pingTimer);
        this.pingTimer = 0;
        if (!opened) {
          onInitialConnectFailure();
        } else if (this.status !== 'error') {
          this.setStatus('disconnected', '连接已断开');
        }
      };
    } catch {
      onInitialConnectFailure();
    }
  }

  // ==================== Mode 2: Zero-Server PeerJS Host ====================

  private startP2PHost(playerName: string): void {
    this.disconnect();
    this.mode = 'p2p_host';
    this.setStatus('connecting', '正在创建免服务器 P2P 好友房...');

    const mgr = new SnookerRoomManager();
    this.hostManager = mgr;

    let initialJoined: Extract<ServerMessage, { type: 'room_joined' }> | null = null;
    const hostTransport: ClientTransport = {
      id: 'local_host',
      send: (msg: ServerMessage) => {
        if (msg.type === 'room_joined' && !initialJoined) {
          initialJoined = msg;
          return;
        }
        // Async microtask keeps host UI event ordering identical to network clients
        queueMicrotask(() => this.handleMessage(msg));
      },
    };
    this.hostLocalTransport = hostTransport;
    mgr.handleMessage(hostTransport, { type: 'create_room', playerName });

    if (!initialJoined) {
      this.setStatus('error', '创建本地房间失败');
      return;
    }

    const joinedSnapshot = initialJoined as Extract<ServerMessage, { type: 'room_joined' }>;
    const peerId = `${PEER_PREFIX}${joinedSnapshot.roomCode}`;

    const peer = new Peer(peerId, {
      config: { iceServers: ICE_SERVERS },
    });
    this.peer = peer;

    peer.on('open', () => {
      this.setStatus('connected');
      this.handleMessage(joinedSnapshot);
    });

    peer.on('connection', (conn) => {
      const clientId = `peer_${conn.peer}_${Date.now()}`;
      this.peerConns.set(clientId, conn);

      const remoteTransport: ClientTransport = {
        id: clientId,
        send: (msg: ServerMessage) => {
          if (conn.open) {
            conn.send(JSON.stringify(msg));
          }
        },
      };

      conn.on('data', (raw) => {
        try {
          const parsed = (
            typeof raw === 'string' ? JSON.parse(raw) : raw
          ) as ClientMessage;
          mgr.handleMessage(remoteTransport, parsed);
        } catch {
          // ignore malformed payload
        }
      });

      conn.on('close', () => {
        this.peerConns.delete(clientId);
        mgr.handleDisconnect(clientId);
      });

      conn.on('error', () => {
        this.peerConns.delete(clientId);
        mgr.handleDisconnect(clientId);
      });
    });

    peer.on('error', (err) => {
      this.setStatus('error', `P2P 建房失败：${err.message || err.type}`);
    });
  }

  // ==================== Mode 3: Zero-Server PeerJS Guest ====================

  private startP2PGuest(
    roomCode: string,
    playerName: string,
    reconnectToken?: string,
  ): void {
    this.disconnect();
    this.mode = 'p2p_guest';
    this.setStatus('connecting', `正在连接房主房间 ${roomCode}...`);

    const peer = new Peer({
      config: { iceServers: ICE_SERVERS },
    });
    this.peer = peer;

    peer.on('open', () => {
      const hostPeerId = `${PEER_PREFIX}${roomCode}`;
      const conn = peer.connect(hostPeerId, { reliable: true });
      this.guestConn = conn;

      const connectTimeout = window.setTimeout(() => {
        if (!conn.open) {
          this.setStatus(
            'error',
            `连接房间 ${roomCode} 超时（请确认房主页面仍处于打开状态，或让房主重新建房）`,
          );
        }
      }, 12000);

      conn.on('open', () => {
        window.clearTimeout(connectTimeout);
        this.setStatus('connected');
        this.send({
          type: 'join_room',
          roomCode,
          playerName,
          reconnectToken,
        });
      });

      conn.on('data', (raw) => {
        try {
          const msg = (
            typeof raw === 'string' ? JSON.parse(raw) : raw
          ) as ServerMessage;
          this.handleMessage(msg);
        } catch {
          // ignore
        }
      });

      conn.on('close', () => {
        window.clearTimeout(connectTimeout);
        this.setStatus('disconnected', '与房主的连接已断开');
      });

      conn.on('error', (err) => {
        window.clearTimeout(connectTimeout);
        this.setStatus('error', `连接房主失败：${err.message}`);
      });
    });

    peer.on('error', (err) => {
      if (err.type === 'peer-unavailable') {
        this.setStatus('error', `未找到房间 ${roomCode}（可能房主已关闭页面）`);
      } else {
        this.setStatus('error', `P2P 连接异常：${err.message || err.type}`);
      }
    });
  }

  // ==================== Shared Message Dispatch ====================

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
    if (this.mode === 'ws') {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(msg));
      }
      return;
    }
    if (this.mode === 'p2p_host') {
      if (this.hostManager && this.hostLocalTransport) {
        this.hostManager.handleMessage(this.hostLocalTransport, msg);
      }
      return;
    }
    if (this.mode === 'p2p_guest') {
      if (this.guestConn && this.guestConn.open) {
        this.guestConn.send(JSON.stringify(msg));
      }
    }
  }

  private setStatus(status: OnlineConnectionStatus, detail?: string): void {
    this.status = status;
    this.callbacks.onStatusChange(status, detail);
  }

  private saveStoredToken(code: string, token: string): void {
    try {
      sessionStorage.setItem(`${TOKEN_STORAGE_PREFIX}${code}`, token);
    } catch {
      // ignore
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
