import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SnookerOnlineClient, type OnlineClientCallbacks } from '../src/net/onlineClient';
import type { ServerMessage } from '../src/net/protocol';

// Run the real room manager and both clients with a controllable QoS 0 relay.
const relay = vi.hoisted(() => {
  const sockets = new Set<Socket>();
  const sent: string[] = [];
  const drop = new Set<string>();
  class Socket {
    url = '';
    topic = '';
    receive?: (topic: string, payload: string) => void;
    disconnected?: () => void;
    async connect(url: string) { this.url = url; sockets.add(this); }
    async subscribe(topic: string) { this.topic = topic; }
    onMessage(cb: Socket['receive']) { this.receive = cb; }
    onClose(cb: Socket['disconnected']) { this.disconnected = cb; }
    close() { sockets.delete(this); }
    loseConnection() { this.close(); this.disconnected?.(); }
    publish(topic: string, payload: string) {
      if (!sockets.has(this)) return false;
      const { type } = JSON.parse(payload);
      sent.push(type);
      if (drop.has(type)) return true;
      for (const s of sockets) {
        if (s.url === this.url && (s.topic === topic ||
            (s.topic.endsWith('+') && topic.startsWith(s.topic.slice(0, -1))))) {
          queueMicrotask(() => s.receive?.(topic, payload));
        }
      }
      return true;
    }
  }
  return { sockets, sent, drop, Socket };
});
vi.mock('../src/net/mqttRelay', () => ({ MqttWssClient: relay.Socket }));
vi.mock('peerjs', () => ({ default: class {} }));

const shot = { aimAngle: 0, elevation: 0.04, tipOffsetX: 0, tipOffsetY: 0,
  cueSpeed: 0.15, cueMass: 0.52, chalkLevel: 1, lateralErrorRad: 0 };
const tick = (ms = 1) => vi.advanceTimersByTimeAsync(ms);

function client() {
  const joined: Extract<ServerMessage, { type: 'room_joined' }>[] = [];
  const callbacks: OnlineClientCallbacks = {
    onRoomJoined: msg => joined.push(msg),
    onRoomUpdated: vi.fn(), onStatusChange: vi.fn(), onOpponentAim: vi.fn(),
    onServerError: vi.fn(), onShotCommitted: vi.fn(),
  };
  return { net: new SnookerOnlineClient(callbacks), joined, callbacks };
}

describe('好友联机中继恢复', () => {
  let host: ReturnType<typeof client>;
  let guest: ReturnType<typeof client>;
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('location', { hostname: 'game.example' });
    vi.stubEnv('VITE_WS_URL', '');
    host = client();
    guest = client();
    host.net.createRoom('host');
    await tick();
    guest.net.joinRoom(host.net.getRoomCode()!, 'guest');
    await tick();
    expect(guest.net.getSeat()).toBe(1);
    relay.sent.length = 0;
  });
  afterEach(() => {
    guest.net.disconnect();
    host.net.disconnect();
    relay.sockets.clear();
    relay.drop.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('漏收开球判罚时自动补回比分和犯规选择，不重复播放击球', async () => {
    relay.drop.add('shot_committed');
    host.net.sendShot(shot);
    await tick(2600);
    expect(guest.joined[1].matchState).toMatchObject({ phase: 'awaiting_foul_decision', activePlayer: 1 });
    expect(guest.joined[1].matchState.scores[1]).toBeGreaterThan(0);
    expect(guest.callbacks.onShotCommitted).not.toHaveBeenCalled();
    await tick(5000);
    expect(guest.joined).toHaveLength(2);
  });

  it('击球请求丢失时仅重取局面，同步请求也丢失时继续重试', async () => {
    host.net.sendShot(shot);
    await tick();
    guest.net.sendFoulDecision('play_on');
    await tick();
    relay.drop.add('submit_shot');
    relay.drop.add('join_room');
    guest.net.sendShot(shot);
    await tick(4600);
    relay.drop.clear();
    await tick(4600);
    expect(guest.joined[1].matchState).toMatchObject({ phase: 'playing', activePlayer: 1 });
    expect(relay.sent.filter(t => t === 'submit_shot')).toHaveLength(1);
    guest.net.sendShot(shot);
    await tick();
    expect(host.callbacks.onShotCommitted).toHaveBeenCalledTimes(2);
  });

  it('漏收换局状态时可手动同步，连续点击不会重复入座', async () => {
    relay.drop.add('room_updated');
    host.net.sendConcede();
    await tick();
    expect(guest.net.requestSync()).toBe(true);
    expect(guest.net.requestSync()).toBe(false);
    await tick();
    expect(guest.joined[1].matchState.phase).toBe('frame_over');
    expect(guest.joined[1].reconnectToken).toBe(guest.joined[0].reconnectToken);
    expect(host.joined).toHaveLength(1);
  });

  it('朋友已出杆但判球回执丢失时，取回房主结果且只计一次罚分', async () => {
    host.net.sendShot(shot);
    await tick();
    guest.net.sendFoulDecision('play_on');
    await tick();
    relay.drop.add('shot_committed');
    guest.net.sendShot(shot);
    await tick(5000);
    expect(guest.joined[1].matchState).toMatchObject({ activePlayer: 0, phase: 'awaiting_foul_decision' });
    expect(guest.joined[1].matchState.scores).toEqual([4, 4]);
    expect(host.callbacks.onShotCommitted).toHaveBeenCalledTimes(2);
    expect(relay.sent.filter(t => t === 'submit_shot')).toHaveLength(1);
  });

  it('房主中继重连后保留对局并补发断线期间的结果', async () => {
    const room = host.net.getRoomCode();
    for (const s of [...relay.sockets]) if (s.topic.includes('/c2h/')) s.loseConnection();
    expect(host.net.getStatus()).toBe('connecting');
    await tick(1700);
    expect(host.net.getStatus()).toBe('connected');
    expect(host.net.getRoomCode()).toBe(room);
    host.net.sendShot(shot);
    await tick(2600);
    expect(guest.joined[1].matchState.phase).toBe('awaiting_foul_decision');
  });

  it('连接中断和心跳超时均可恢复原座位，离房后停止重连', async () => {
    const socket = [...relay.sockets].find(s => s.topic.includes('/h2c/'))!;
    socket.loseConnection();
    await tick();
    expect(guest.joined[1].seat).toBe(1);
    relay.drop.add('pong');
    await tick(13000);
    expect(guest.joined[2].reconnectToken).toBe(guest.joined[0].reconnectToken);
    expect(guest.net.getStatus()).toBe('connected');
    guest.net.disconnect();
    await tick(20000);
    expect(guest.joined).toHaveLength(3);
    expect(guest.net.getRoomCode()).toBeNull();
  });
});
