import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import type { ClientMessage, ServerMessage } from '../src/net/protocol';
import { SnookerRoomManager, type ClientTransport } from './roomManager';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const DIST_DIR = resolve(process.cwd(), 'dist');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
};

const manager = new SnookerRoomManager();

function tryServeStatic(urlPath: string, res: import('node:http').ServerResponse): boolean {
  if (!existsSync(DIST_DIR)) return false;

  const cleanPath = decodeURIComponent(urlPath.split('?')[0]);
  const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
  const candidate = resolve(DIST_DIR, normalize(rel));

  // Prevent directory traversal outside dist/
  if (!candidate.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }

  let filePath = candidate;
  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    // SPA fallback to index.html so /?room=XXXXXX always loads the game
    filePath = join(DIST_DIR, 'index.html');
    if (!existsSync(filePath)) return false;
  }

  const ext = extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = cleanPath.startsWith('/assets/')
    ? 'public, max-age=31536000, immutable'
    : 'no-cache';

  const body = readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
  });
  res.end(body);
  return true;
}

const httpServer = createServer((req, res) => {
  const reqUrl = req.url || '/';
  const pathname = reqUrl.split('?')[0];

  if (pathname === '/health') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(
      JSON.stringify({
        ok: true,
        service: 'real-snooker-3d-server',
        activeRooms: manager.getRoomCount(),
      }),
    );
    return;
  }

  if (tryServeStatic(reqUrl, res)) {
    return;
  }

  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(
    JSON.stringify({
      ok: true,
      service: 'real-snooker-3d-server',
      hint: 'Run npm run build to serve frontend dist/ directly, or connect via /ws',
      activeRooms: manager.getRoomCount(),
    }),
  );
});

const wss = new WebSocketServer({ noServer: true });

httpServer.on('upgrade', (request, socket, head) => {
  const pathname = (request.url || '/').split('?')[0];
  if (pathname !== '/ws' && pathname !== '/') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request);
  });
});

wss.on('connection', (ws: WebSocket) => {
  const clientId = randomUUID();
  const transport: ClientTransport = {
    id: clientId,
    send(msg: ServerMessage) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    },
  };

  ws.on('message', (raw) => {
    try {
      const parsed = JSON.parse(String(raw)) as ClientMessage;
      if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
        transport.send({
          type: 'error',
          code: 'BAD_MESSAGE',
          message: '消息格式错误',
        });
        return;
      }
      manager.handleMessage(transport, parsed);
    } catch {
      transport.send({
        type: 'error',
        code: 'BAD_MESSAGE',
        message: 'JSON 解析失败',
      });
    }
  });

  ws.on('close', () => {
    manager.handleDisconnect(clientId);
  });

  ws.on('error', () => {
    manager.handleDisconnect(clientId);
  });
});

const pruneInterval = setInterval(() => {
  manager.pruneIdleRooms();
}, 5 * 60 * 1000);

httpServer.listen(PORT, HOST, () => {
  const mode = existsSync(join(DIST_DIR, 'index.html'))
    ? 'All-in-One (Frontend dist/ + WebSocket /ws)'
    : 'WebSocket-only (/ws)';
  console.log(`[Snooker Server] ${mode} listening on http://${HOST}:${PORT}`);
});

process.on('SIGINT', () => {
  clearInterval(pruneInterval);
  wss.close();
  httpServer.close(() => process.exit(0));
});
