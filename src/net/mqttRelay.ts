const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function encodeRemainingLength(length: number): number[] {
  const bytes: number[] = [];
  let x = Math.max(0, Math.floor(length));
  do {
    let encodedByte = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encodedByte |= 128;
    bytes.push(encodedByte);
  } while (x > 0);
  return bytes;
}

export function decodeRemainingLength(
  buf: Uint8Array,
  offset: number,
): { value: number; bytes: number } | null {
  let multiplier = 1;
  let value = 0;
  let bytes = 0;
  while (true) {
    if (offset + bytes >= buf.length) return null;
    const encodedByte = buf[offset + bytes];
    bytes++;
    value += (encodedByte & 127) * multiplier;
    if (bytes > 4) {
      throw new Error('Malformed MQTT remaining length');
    }
    if ((encodedByte & 128) === 0) {
      return { value, bytes };
    }
    multiplier *= 128;
  }
}

export function encodeUtf8String(str: string): Uint8Array {
  const encoded = textEncoder.encode(str);
  const out = new Uint8Array(2 + encoded.length);
  out[0] = (encoded.length >> 8) & 0xff;
  out[1] = encoded.length & 0xff;
  out.set(encoded, 2);
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function framePacket(headerByte: number, body: Uint8Array): Uint8Array {
  const rem = encodeRemainingLength(body.length);
  const out = new Uint8Array(1 + rem.length + body.length);
  out[0] = headerByte;
  for (let i = 0; i < rem.length; i++) out[1 + i] = rem[i];
  out.set(body, 1 + rem.length);
  return out;
}

export function buildConnectPacket(clientId: string, keepAliveSec = 60): Uint8Array {
  const protoName = encodeUtf8String('MQTT');
  const varHeader = concatBytes(
    protoName,
    new Uint8Array([
      0x04, // MQTT 3.1.1
      0x02, // Clean Session
      (keepAliveSec >> 8) & 0xff,
      keepAliveSec & 0xff,
    ]),
  );
  const payload = encodeUtf8String(clientId);
  return framePacket(0x10, concatBytes(varHeader, payload));
}

export function buildSubscribePacket(packetId: number, topic: string): Uint8Array {
  const pid = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
  const topicBytes = encodeUtf8String(topic);
  const qos = new Uint8Array([0x00]);
  return framePacket(0x82, concatBytes(pid, topicBytes, qos));
}

export function buildPublishPacket(topic: string, payload: string): Uint8Array {
  const topicBytes = encodeUtf8String(topic);
  const payloadBytes = textEncoder.encode(payload);
  return framePacket(0x30, concatBytes(topicBytes, payloadBytes));
}

export function buildPingReqPacket(): Uint8Array {
  return new Uint8Array([0xc0, 0x00]);
}

export function buildDisconnectPacket(): Uint8Array {
  return new Uint8Array([0xe0, 0x00]);
}

export interface ParsedMqttPacket {
  type: 'connack' | 'suback' | 'publish' | 'pingresp' | 'other';
  returnCode?: number;
  packetId?: number;
  topic?: string;
  payload?: string;
}

export class MqttPacketStreamParser {
  private buffer: Uint8Array = new Uint8Array(0);

  push(chunk: Uint8Array): ParsedMqttPacket[] {
    this.buffer = this.buffer.length === 0 ? chunk : concatBytes(this.buffer, chunk);
    const packets: ParsedMqttPacket[] = [];

    while (this.buffer.length >= 2) {
      const firstByte = this.buffer[0];
      const rem = decodeRemainingLength(this.buffer, 1);
      if (!rem) break;

      const totalLen = 1 + rem.bytes + rem.value;
      if (this.buffer.length < totalLen) break;

      const bodyStart = 1 + rem.bytes;
      const body = this.buffer.subarray(bodyStart, totalLen);
      this.buffer = this.buffer.subarray(totalLen);

      const packetType = (firstByte >> 4) & 0x0f;
      if (packetType === 2 && body.length >= 2) {
        packets.push({ type: 'connack', returnCode: body[1] });
      } else if (packetType === 9 && body.length >= 2) {
        packets.push({ type: 'suback', packetId: (body[0] << 8) | body[1], returnCode: body[2] });
      } else if (packetType === 13) {
        packets.push({ type: 'pingresp' });
      } else if (packetType === 3 && body.length >= 2) {
        const topicLen = (body[0] << 8) | body[1];
        let offset = 2 + topicLen;
        if (offset <= body.length) {
          const topic = textDecoder.decode(body.subarray(2, offset));
          const qos = (firstByte >> 1) & 0x03;
          if (qos > 0) offset += 2;
          const payload =
            offset <= body.length ? textDecoder.decode(body.subarray(offset)) : '';
          packets.push({ type: 'publish', topic, payload });
        } else {
          packets.push({ type: 'other' });
        }
      } else {
        packets.push({ type: 'other' });
      }
    }

    return packets;
  }
}

/**
 * Lightweight MQTT 3.1.1 client over browser TLS WebSocket (WSS).
 * Enables zero-server bidirectional pub/sub through TCP 443/8084/8884 even when UDP P2P is blocked.
 */
export class MqttWssClient {
  private ws: WebSocket | null = null;
  private parser = new MqttPacketStreamParser();
  private nextPacketId = 1;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  private messageHandlers = new Set<(topic: string, payload: string) => void>();
  private closeHandlers = new Set<() => void>();
  private connackResolver: ((err?: Error) => void) | null = null;
  private subackResolvers = new Map<number, (err?: Error) => void>();

  connect(url: string, clientId: string, timeoutMs = 5500): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new Error('MQTT client already closed'));
        return;
      }

      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.connackResolver = null;
          this.forceCloseSocket();
          reject(new Error(`Relay connect timeout (${url})`));
        }
      }, timeoutMs);

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.connackResolver = null;
        if (err) {
          this.forceCloseSocket();
          reject(err);
        } else {
          resolve();
        }
      };

      this.connackResolver = finish;

      try {
        const ws = new WebSocket(url, 'mqtt');
        ws.binaryType = 'arraybuffer';
        this.ws = ws;

        ws.addEventListener('open', () => {
          if (this.closed || ws.readyState !== 1) return;
          ws.send(buildConnectPacket(clientId, 45));
        });

        ws.addEventListener('message', async (ev) => {
          if (this.closed) return;
          let bytes: Uint8Array | null = null;
          if (ev.data instanceof ArrayBuffer) {
            bytes = new Uint8Array(ev.data);
          } else if (ArrayBuffer.isView(ev.data)) {
            bytes = new Uint8Array(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength);
          } else if (typeof Blob !== 'undefined' && ev.data instanceof Blob) {
            bytes = new Uint8Array(await ev.data.arrayBuffer());
          }
          if (!bytes) return;

          const packets = this.parser.push(bytes);
          for (const pkt of packets) {
            if (pkt.type === 'connack' && this.connackResolver) {
              if (pkt.returnCode === 0) {
                this.startKeepAlive();
                this.connackResolver();
              } else {
                this.connackResolver(new Error(`MQTT CONNACK rejected (${pkt.returnCode})`));
              }
            } else if (pkt.type === 'suback' && pkt.packetId !== undefined) {
              const res = this.subackResolvers.get(pkt.packetId);
              if (res) {
                this.subackResolvers.delete(pkt.packetId);
                res(pkt.returnCode === 0 ? undefined : new Error('MQTT subscription refused'));
              }
            } else if (pkt.type === 'publish' && pkt.topic !== undefined) {
              for (const handler of this.messageHandlers) {
                handler(pkt.topic, pkt.payload ?? '');
              }
            }
          }
        });

        ws.addEventListener('error', () => {
          finish(new Error(`Relay WebSocket error (${url})`));
        });

        ws.addEventListener('close', () => {
          this.stopKeepAlive();
          for (const res of this.subackResolvers.values()) {
            res(new Error('Relay connection closed'));
          }
          this.subackResolvers.clear();
          if (!settled) {
            finish(new Error(`Relay closed during handshake (${url})`));
          } else if (!this.closed) {
            for (const handler of this.closeHandlers) {
              handler();
            }
          }
        });
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  subscribe(topic: string, timeoutMs = 4500): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== 1 || this.closed) {
        reject(new Error('MQTT socket not open'));
        return;
      }
      const pid = this.nextPacketId++;
      if (this.nextPacketId > 65535) this.nextPacketId = 1;

      const timer = setTimeout(() => {
        if (this.subackResolvers.delete(pid)) {
          reject(new Error(`MQTT SUBSCRIBE timeout (${topic})`));
        }
      }, timeoutMs);

      this.subackResolvers.set(pid, (err) => {
        clearTimeout(timer);
        if (err) reject(err);
        else resolve();
      });

      this.ws.send(buildSubscribePacket(pid, topic));
    });
  }

  publish(topic: string, payload: string): boolean {
    if (!this.ws || this.ws.readyState !== 1 || this.closed) return false;
    this.ws.send(buildPublishPacket(topic, payload));
    return true;
  }

  onMessage(handler: (topic: string, payload: string) => void): void {
    this.messageHandlers.add(handler);
  }

  onClose(handler: () => void): void {
    this.closeHandlers.add(handler);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stopKeepAlive();
    try {
      if (this.ws && this.ws.readyState === 1) {
        this.ws.send(buildDisconnectPacket());
      }
    } catch {
      // ignore
    }
    this.forceCloseSocket();
  }

  private startKeepAlive(): void {
    this.stopKeepAlive();
    this.pingTimer = setInterval(() => {
      try {
        if (this.ws && this.ws.readyState === 1 && !this.closed) {
          this.ws.send(buildPingReqPacket());
        }
      } catch {
        // ignore
      }
    }, 25000);
  }

  private stopKeepAlive(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private forceCloseSocket(): void {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
