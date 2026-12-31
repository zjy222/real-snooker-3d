import Peer, { type DataConnection } from 'peerjs';
import { SnookerRoomManager, type ClientTransport } from '../../server/roomManager';
import type { ShotInput, Vec2 } from '../core/types';
import type { BlackChoice, ColorBall, FoulDecision, PlayerIndex, SnookerMatchState } from '../rules/types';
import { MqttWssClient } from './mqttRelay';
import type {
  ClientMessage,
  LiveAimPayload,
  OnlinePlayerSummary,
  ServerMessage,
} from './protocol';

export type OnlineConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface OnlineClientCallbacks {
  onStatusChange: (status: OnlineConnectionStatus, detail?: string) => void;
  onSalute?: (kind:'tap'|'sorry', seat: 0|1)=>void;
  onRoomJoined: (msg: Extract<ServerMessage, { type: 'room_joined' }>) => void;
  onRoomUpdated: (msg: Extract<ServerMessage, { type: 'room_updated' }>) => void;
  onOpponentAim: (msg: Extract<ServerMessage, { type: 'opponent_aim' }>) => void;
  onShotCommitted: (msg: Extract<ServerMessage, { type: 'shot_committed' }>) => void;
  onServerError: (code: string, message: string) => void;
}

const TOKEN_STORAGE_PREFIX = 'real_snooker_token_';
const PEER_PREFIX = 'realsnooker3d-v1-';
const RELAY_TOPIC_PREFIX = 'realsnooker3d/v1/room';

export const RELAY_BROKERS: readonly string[] = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];

export const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.chat.bilibili.com:3478' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:openrelay.metered.ca:80' },
  {
    urls: 'turn:openrelay.metered.ca:443?transport=tcp',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: 'turn:openrelay.metered.ca:80',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: 'turn:openrelay.metered.ca:443',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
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
  // automatically use Zero-Server WSS Relay (with China STUN / TURN / PeerJS fallback)!
  return null;
}

/**
 * Multi-Transport Online 1v1 Client:
 * 1. Dedicated WebSocket Server mode (when VITE_WS_URL is set or running locally with npm start)
 * 2. Zero-Server WSS Relay mode (MQTT 3.1.1 over TLS WebSocket — penetrates symmetric NAT, mobile
 *    4G/5G, campus networks, and non-UDP proxies seamlessly without any backend server)
 * 3. PeerJS WebRTC P2P mode (with China STUN + TCP/443 TURN relay) as automatic fallback.
 */
export class SnookerOnlineClient {
  private ws: WebSocket | null = null;
  private hostRelays = new Set<MqttWssClient>();
  private relayClient: MqttWssClient | null = null;
  private relayRoomCode: string | null = null;
  private relayGuestId: string | null = null;
  private relayTransports = new Map<string, ClientTransport>();
  private relayHostReplyReady = false;

  private peer: Peer | null = null;
  private hostManager: SnookerRoomManager | null = null;
  private hostLocalTransport: ClientTransport | null = null;
  private peerConns = new Map<string, DataConnection>();
  private guestConn: DataConnection | null = null;
  private mode: 'none' | 'ws' | 'relay_host' | 'relay_guest' | 'p2p_host' | 'p2p_guest' =
    'none';

  private status: OnlineConnectionStatus = 'disconnected';
  private callbacks: OnlineClientCallbacks;

  private roomCode: string | null = null;
  private seat: PlayerIndex | null = null;
  private lastAimSentMs = 0;
  private lastAim: LiveAimPayload | null = null;
  private pingTimer = 0;
  private replyTimer = 0;
  private waitingForShot = false;
  private lastSync = 0;
  private relayRevision = 0;
  private lastPong = 0;
  private timers = new Set<number>();
  private sessionSeq = 0;

  constructor(callbacks: OnlineClientCallbacks, private readonly game: 'snooker' | 'eight' = 'snooker') {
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

  format=1;
  music=0;
  salute(kind:'tap'|'sorry'){this.send({type:'salute',kind})}
  checkClock(){this.send({type:'clock'})}

  createRoom(playerName: string): void {
    const cleanName = playerName.trim() || '房主';
    const wsUrl = resolveWebSocketUrl();
    if (wsUrl) {
      this.connectWebSocket(wsUrl, { type:'create_room',format:this.format,music:this.music, game:this.game, playerName: cleanName }, () => {
        void this.startRelayHost(cleanName);
      });
    } else {
      void this.startRelayHost(cleanName);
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
        { type:'join_room',music:this.music, game:this.game, roomCode: code, playerName: cleanName, reconnectToken: savedToken },
        () => {
          void this.startRelayGuest(code, cleanName, savedToken);
        },
      );
    } else {
      void this.startRelayGuest(code, cleanName, savedToken);
    }
  }

  disconnect(): void {
    this.sessionSeq++;
    this.clearReplyTimer();
    this.lastSync = this.relayRevision = 0;
    window.clearInterval(this.pingTimer);
    this.pingTimer = 0;
    this.clearManagedTimers();

    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }

    if (this.relayClient) {
      if (this.mode === 'relay_guest' && this.relayRoomCode && this.relayGuestId) {
        this.relayClient.publish(
          `${RELAY_TOPIC_PREFIX}/${this.relayRoomCode}/c2h/${this.relayGuestId}`,
          JSON.stringify({ type: '__bye__' }),
        );
      }
      this.relayClient.close();
      this.relayClient = null;
    }
    this.relayRoomCode = null;
    this.relayGuestId = null;
    for (const relay of this.hostRelays) relay.close();
    this.hostRelays.clear();
    this.lastAim = null;
    this.relayTransports.clear();
    this.relayHostReplyReady = false;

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
    const relay = this.mode === 'relay_host' || this.mode === 'relay_guest';
    const elapsed = now - this.lastAimSentMs;
    if (elapsed < (relay ? 105 : 65)) return;
    // Leave capacity for rulings on shared brokers, especially while stationary.
    const prev = this.lastAim;
    if (relay && prev && elapsed < 1000 && payload.aimAngle === prev.aimAngle &&
        payload.elevation === prev.elevation && payload.tipOffsetX === prev.tipOffsetX &&
        payload.tipOffsetY === prev.tipOffsetY && payload.cuePullback === prev.cuePullback) return;
    this.lastAim = { ...payload };
    this.lastAimSentMs = now;
    this.send({ type: 'aim_update', ...payload });
  }

  sendCallBall(ballId: string | null): void {
    this.send({ type: 'call_ball', ballId });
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

  // A repeat join on the same transport only requests a fresh snapshot.
  // Never retry the stroke itself: it may already have been scored.
  requestSync(): boolean {
    if (!this.roomCode || this.status !== 'connected') return false;
    const now = Date.now();
    if (this.lastSync && now - this.lastSync < 1500) return false;
    this.lastSync = now;
    this.expectReply(this.waitingForShot);
    this.send({ type: 'join_room', roomCode: this.roomCode, game: this.game, playerName: '朋友' });
    return true;
  }

  private clearReplyTimer() {
    window.clearTimeout(this.replyTimer);
    this.replyTimer = 0;
    this.waitingForShot = false;
  }

  private expectReply(shot: boolean) {
    if (this.waitingForShot && !shot && this.replyTimer) return;
    this.clearReplyTimer();
    this.waitingForShot = shot;
    this.replyTimer = window.setTimeout(() => {
      this.replyTimer = 0;
      this.requestSync();
    }, 4500);
  }

  sendBlackChoice(choice: BlackChoice): void {
    this.send({ type: 'black_choice', choice });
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

  private addTimer(fn: () => void, ms: number): number {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
    return id;
  }

  private clearManagedTimers(): void {
    for (const id of this.timers) {
      window.clearTimeout(id);
    }
    this.timers.clear();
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

  // ==================== Mode 2: Zero-Server WSS Relay Host ====================

  // A first WebSocket handshake can time out during a cold page load. Retry
  // with a fresh socket before giving up a route shared by both players.
  private async openRelay(url: string, id: string, topic: string, seq: number): Promise<MqttWssClient | null> {
    for (let attempt = 0; attempt < 2 && seq === this.sessionSeq; attempt++) {
      const client = new MqttWssClient();
      try {
        await client.connect(url, id, attempt ? 8000 : 5500);
        if (seq === this.sessionSeq) await client.subscribe(topic, 4500);
        if (seq === this.sessionSeq) return client;
      } catch {
        // A closed socket cannot be reused.
      }
      client.close();
    }
    return null;
  }

  private async startRelayHost(playerName: string): Promise<void> {
    this.disconnect();
    const seq = this.sessionSeq;
    this.mode = 'relay_host';
    this.setStatus('connecting', '正在连接云中继创建免服务器好友房...');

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
        queueMicrotask(() => {
          if (seq === this.sessionSeq) {
            this.handleMessage(msg);
          }
        });
      },
    };
    this.hostLocalTransport = hostTransport;
    mgr.handleMessage(hostTransport, { type:'create_room',format:this.format,music:this.music, game:this.game, playerName });

    if (!initialJoined) {
      this.setStatus('error', '创建本地房间失败');
      return;
    }

    const joinedSnapshot = initialJoined as Extract<ServerMessage, { type: 'room_joined' }>;
    const roomCode = joinedSnapshot.roomCode;
    this.relayRoomCode = roomCode;
    const c2hPrefix = `${RELAY_TOPIC_PREFIX}/${roomCode}/c2h/`;

    // Host and guest may reach different brokers. Listen on both and only
    // send a reply on the route the guest actually used.
    let ready = false;
    const routes = new Map<string, MqttWssClient>();
    const listen = async (brokerUrl: string, retry = false): Promise<void> => {
      const hostMqttId = `snk_h_${roomCode}_${Math.random().toString(36).slice(2, 8)}`;
      const client = await this.openRelay(brokerUrl, hostMqttId, c2hPrefix + '+', seq);
      if (!client) {
        if (retry && seq === this.sessionSeq) this.addTimer(() => void listen(brokerUrl, true), 4000);
        return;
      }
      try {
        this.hostRelays.add(client);
        if (ready && this.status !== 'connected') {
          this.setStatus('connected', '中继已恢复');
          this.requestSync();
        }

        client.onMessage((topic, payload) => {
          if (seq !== this.sessionSeq || !topic.startsWith(c2hPrefix)) return;
          const guestId = topic.slice(c2hPrefix.length);
          if (!guestId || guestId.includes('/')) return;

          try {
            const parsed = JSON.parse(payload) as ClientMessage | { type: '__bye__' };
            if (parsed.type === '__bye__') {
              if (routes.get(guestId) !== client) return;
              mgr.handleDisconnect(guestId);
              this.relayTransports.delete(guestId);
              routes.delete(guestId);
              return;
            }

            const previous = routes.get(guestId);
            if (parsed.type === 'join_room' ||
                (parsed.type === 'ping' && previous && !this.hostRelays.has(previous))) {
              routes.set(guestId, client);
            }
            if (routes.get(guestId) !== client) return;
            let remoteTransport = this.relayTransports.get(guestId);
            if (!remoteTransport) {
              // MQTT QoS 0 can lose a ruling while aim updates keep arriving.
              // This counter survives frame changes and broker switches.
              let revision = 0;
              remoteTransport = {
                id: guestId,
                send: (msg: ServerMessage) => {
                  if (msg.type === 'shot_committed' || msg.type === 'room_updated') revision++;
                  routes.get(guestId)?.publish(
                    `${RELAY_TOPIC_PREFIX}/${roomCode}/h2c/${guestId}`,
                    JSON.stringify(msg.type === 'opponent_aim' ? msg : { ...msg, revision }),
                  );
                },
              };
              this.relayTransports.set(guestId, remoteTransport);
            }
            mgr.handleMessage(remoteTransport, parsed);
          } catch {
            // ignore malformed payload
          }
        });

        client.onClose(() => {
          if (seq !== this.sessionSeq || this.mode !== 'relay_host') return;
          this.hostRelays.delete(client);
          if (!this.hostRelays.size) this.setStatus('connecting', '中继断开，正在恢复原房间');
          this.addTimer(() => void listen(brokerUrl, true), 1500);
        });

        if (!ready) {
          ready = true;
          this.setStatus('connected');
          this.handleMessage(joinedSnapshot);
        }
      } catch {
        client.close();
      }
    };
    await Promise.all(RELAY_BROKERS.map(url => listen(url)));

    if (seq !== this.sessionSeq || ready) return;
    // All WSS relay brokers failed -> fall back cleanly to PeerJS P2P
    this.startP2PHost(playerName);
  }

  // ==================== Mode 3: Zero-Server WSS Relay Guest ====================

  private async startRelayGuest(
    roomCode: string,
    playerName: string,
    reconnectToken?: string,
    recovery?: { guestId: string; route: number },
  ): Promise<void> {
    if (recovery) {
      // Keep the original subscription identity and seat. Sending __bye__
      // here could detach a seat that is already active on the other route.
      this.sessionSeq++;
      this.clearManagedTimers();
      this.clearReplyTimer();
      window.clearInterval(this.pingTimer);
      this.relayClient?.close();
      this.relayClient = null;
    } else this.disconnect();
    const seq = this.sessionSeq;
    this.mode = 'relay_guest';
    this.relayRoomCode = roomCode;
    const guestId = recovery?.guestId ?? `g_${Math.random().toString(36).slice(2, 9)}_${Date.now().toString(36)}`;
    this.relayGuestId = guestId;
    this.relayHostReplyReady = false;

    const c2hTopic = `${RELAY_TOPIC_PREFIX}/${roomCode}/c2h/${guestId}`;
    const h2cTopic = `${RELAY_TOPIC_PREFIX}/${roomCode}/h2c/${guestId}`;

    for (let idx = 0; idx < RELAY_BROKERS.length; idx++) {
      if (seq !== this.sessionSeq) return;
      const route = ((recovery?.route ?? 0) + idx) % RELAY_BROKERS.length;
      const brokerUrl = RELAY_BROKERS[route];
      const reconnect = () => {
        if (seq !== this.sessionSeq) return;
        void this.startRelayGuest(roomCode, playerName, this.loadStoredToken(roomCode) ?? reconnectToken,
          { guestId, route: route + 1 });
      };
      this.setStatus(
        'connecting',
        recovery ? '正在重连原房间，恢复球局…' : idx === 0
          ? `正在通过云中继连接房间 ${roomCode}...`
          : `主线路无响应，正在切换备用中继连接房间 ${roomCode}...`,
      );

      const guestMqttId = `snk_g_${roomCode}_${Math.random().toString(36).slice(2, 8)}`;
      const client = await this.openRelay(brokerUrl, guestMqttId, h2cTopic, seq);
      if (!client) continue;
      try {
        this.relayClient = client;

        const replyMatched = await new Promise<'ok' | 'timeout'>((resolve) => {
          let finished = false;
          const finish = (outcome: 'ok' | 'timeout') => {
            if (finished) return;
            finished = true;
            this.clearManagedTimers();
            resolve(outcome);
          };

          client.onMessage((topic, payload) => {
            if (seq !== this.sessionSeq || this.relayClient !== client || topic !== h2cTopic) return;
            let msg: ServerMessage & { revision?: number };
            try { msg = JSON.parse(payload); } catch { return; }
            if (!msg || typeof msg.type !== 'string') return;
            if (!this.relayHostReplyReady) {
              if (msg.type === 'error') {
                this.setStatus('error', msg.message);
                this.handleMessage(msg);
                finish('ok');
                return;
              }
              if (msg.type !== 'room_joined') return;
              this.relayHostReplyReady = true;
              this.setStatus('connected');
              finish('ok');
            }
            if (msg.type === 'pong') {
              this.lastPong = Date.now();
              if (msg.revision !== undefined && msg.revision > this.relayRevision) this.requestSync();
              return;
            }
            const snapshot = msg.type === 'room_joined' || msg.type === 'room_updated' || msg.type === 'shot_committed';
            if (snapshot && msg.revision !== undefined && (msg.revision < this.relayRevision ||
                (msg.revision === this.relayRevision && msg.type !== 'room_joined'))) return;
            this.handleMessage(msg);
            if (snapshot && msg.revision !== undefined) this.relayRevision = msg.revision;
          });

          client.onClose(() => {
            if (seq !== this.sessionSeq || this.relayClient !== client) return;
            if (!this.relayHostReplyReady) {
              finish('timeout');
            } else if (this.mode === 'relay_guest') {
              if (this.roomCode) reconnect();
              else this.setStatus('disconnected', '与房主的云中继连接已断开');
            }
          });

          const joinPayload = JSON.stringify({
            type:'join_room',music:this.music, game:this.game,
            roomCode,
            playerName,
            reconnectToken,
          } satisfies ClientMessage);

          client.publish(c2hTopic, joinPayload);

          // Retry join_room once at +2.2s in case of transient publish drop
          this.addTimer(() => {
            if (seq === this.sessionSeq && !this.relayHostReplyReady) {
              client.publish(c2hTopic, joinPayload);
            }
          }, 2200);

          const waitMs = idx === 0 ? 5500 : 6500;
          this.addTimer(() => finish('timeout'), waitMs);
        });

        if (seq !== this.sessionSeq) {
          client.close();
          return;
        }

        if (replyMatched === 'ok') {
          if (!this.relayHostReplyReady) {
            this.relayClient = null;
            client.close();
            return;
          }
          this.lastPong = Date.now();
          this.pingTimer = window.setInterval(() => {
            if (seq !== this.sessionSeq) return;
            const now = Date.now();
            if (now - this.lastPong > 12000) reconnect();
            else this.send({ type: 'ping', ts: now });
          }, 2500);
          return;
        }

        // No reply from host on this broker; clean up before trying secondary or P2P
        this.relayClient = null;
        client.close();
      } catch {
        client.close();
      }
    }

    if (seq !== this.sessionSeq) return;
    if (recovery) {
      this.addTimer(() => void this.startRelayGuest(roomCode, playerName, reconnectToken, recovery), 3500);
      return;
    }
    // Neither WSS relay broker got a host reply -> fall back to upgraded PeerJS P2P
    this.startP2PGuest(roomCode, playerName, reconnectToken);
  }

  // ==================== Mode 4: PeerJS Host Fallback ====================

  private startP2PHost(playerName: string): void {
    this.disconnect();
    const seq = this.sessionSeq;
    this.mode = 'p2p_host';
    this.setStatus('connecting', '云中继不可用，正在尝试 P2P 直连建房...');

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
        queueMicrotask(() => {
          if (seq === this.sessionSeq) {
            this.handleMessage(msg);
          }
        });
      },
    };
    this.hostLocalTransport = hostTransport;
    mgr.handleMessage(hostTransport, { type:'create_room',format:this.format,music:this.music, game:this.game, playerName });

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
      if (seq !== this.sessionSeq) return;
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
      if (seq !== this.sessionSeq) return;
      this.setStatus('error', `P2P 建房失败：${err.message || err.type}`);
    });
  }

  // ==================== Mode 5: PeerJS Guest Fallback ====================

  private startP2PGuest(
    roomCode: string,
    playerName: string,
    reconnectToken?: string,
  ): void {
    this.disconnect();
    const seq = this.sessionSeq;
    this.mode = 'p2p_guest';
    this.setStatus('connecting', `正在尝试 STUN/TURN 穿透连接房间 ${roomCode}...`);

    const peer = new Peer({
      config: { iceServers: ICE_SERVERS },
    });
    this.peer = peer;

    peer.on('open', () => {
      if (seq !== this.sessionSeq) return;
      const hostPeerId = `${PEER_PREFIX}${roomCode}`;
      const conn = peer.connect(hostPeerId, { reliable: true });
      this.guestConn = conn;

      const connectTimeout = this.addTimer(() => {
        if (seq === this.sessionSeq && !conn.open) {
          this.setStatus(
            'error',
            `连接房间 ${roomCode} 超时（请确认房主页面仍处于打开状态，并让双方刷新页面后重建房间）`,
          );
        }
      }, 18000);

      conn.on('open', () => {
        if (seq !== this.sessionSeq) return;
        window.clearTimeout(connectTimeout);
        this.timers.delete(connectTimeout);
        this.setStatus('connected');
        this.send({
          type:'join_room',music:this.music, game:this.game,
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
        this.timers.delete(connectTimeout);
        if (seq === this.sessionSeq) {
          this.setStatus('disconnected', '与房主的连接已断开');
        }
      });

      conn.on('error', (err) => {
        window.clearTimeout(connectTimeout);
        this.timers.delete(connectTimeout);
        if (seq === this.sessionSeq) {
          this.setStatus('error', `连接房主失败：${err.message}`);
        }
      });
    });

    peer.on('error', (err) => {
      if (seq !== this.sessionSeq) return;
      if (err.type === 'peer-unavailable') {
        this.setStatus(
          'error',
          `未找到房间 ${roomCode}（可能房主已关闭页面，或对方尚未刷新至最新版本）`,
        );
      } else {
        this.setStatus('error', `P2P 连接异常：${err.message || err.type}`);
      }
    });
  }

  // ==================== Shared Message Dispatch ====================

  clockOffset = 0;
  private handleMessage(msg: ServerMessage): void {
    if (msg.type === 'room_joined' || msg.type === 'shot_committed' || msg.type === 'error' ||
        (msg.type === 'room_updated' && !this.waitingForShot)) this.clearReplyTimer();
    if (msg.type === 'room_joined') this.clockOffset = 0;
    if ('serverNow' in msg && Number.isFinite(msg.serverNow)) {
      const diff = msg.serverNow! - Date.now();
      // Ignore ordinary one-way latency. Correct mismatched device clocks.
      if (Math.abs(diff - this.clockOffset) > 1500) this.clockOffset = diff;
    }
    switch (msg.type) {
      case 'salute': this.callbacks.onSalute?.(msg.kind,msg.seat); break;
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
    if (this.roomCode && ['submit_shot', 'black_choice', 'foul_decision', 'place_cue_ball',
      'declare_free_ball', 'nominate_color', 'call_ball', 'request_rematch', 'concede'].includes(msg.type)) {
      this.expectReply(msg.type === 'submit_shot');
    }
    if (this.mode === 'ws') {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(msg));
      }
      return;
    }
    if (this.mode === 'relay_host') {
      if (this.hostManager && this.hostLocalTransport) {
        this.hostManager.handleMessage(this.hostLocalTransport, msg);
      }
      return;
    }
    if (this.mode === 'relay_guest') {
      if (this.relayClient && this.relayRoomCode && this.relayGuestId) {
        this.relayClient.publish(
          `${RELAY_TOPIC_PREFIX}/${this.relayRoomCode}/c2h/${this.relayGuestId}`,
          JSON.stringify(msg),
        );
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
