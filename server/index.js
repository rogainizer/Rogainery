import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { GameServer } from './game.js';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

export function createApp(game = new GameServer()) {
  const server = createServer(async (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    } catch {
      response.writeHead(400).end('Invalid URL');
      return;
    }
    const target = path.resolve(dist, `.${pathname === '/' ? '/index.html' : pathname}`);
    if (!target.startsWith(dist + path.sep)) {
      response.writeHead(403).end('Forbidden');
      return;
    }
    try {
      const details = await stat(target);
      if (!details.isFile()) {
        response.writeHead(404).end('Not found');
        return;
      }
      response.writeHead(200, {
        'Content-Type': contentTypes[path.extname(target)] || 'application/octet-stream',
        'Content-Length': details.size,
        'X-Content-Type-Options': 'nosniff'
      });
      if (request.method === 'HEAD') response.end();
      else {
        const stream = createReadStream(target);
        stream.on('error', error => {
          console.error('Unable to serve file:', error);
          response.destroy(error);
        });
        stream.pipe(response);
      }
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') response.writeHead(404).end('Not found. Run npm run build first.');
      else {
        console.error('Unable to inspect requested file:', error);
        response.writeHead(500).end('Unable to serve the game.');
      }
    }
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 131072, perMessageDeflate: false });
  const heartbeat = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!socket.isAlive) socket.terminate();
      else {
        socket.isAlive = false;
        socket.ping();
      }
    }
  }, 30000);
  heartbeat.unref();
  server.on('upgrade', (request, socket, head) => {
    let origin;
    try {
      origin = new URL(request.headers.origin);
    } catch {
      socket.destroy();
      return;
    }
    if (request.url !== '/ws' || origin.protocol !== 'http:' || origin.host !== request.headers.host || sockets.clients.size >= 32) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, connection => sockets.emit('connection', connection, request));
  });
  sockets.on('connection', socket => {
    socket.isAlive = true;
    socket.on('pong', () => { socket.isAlive = true; });
    const peer = {
      player: null,
      send(message) {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
      }
    };
    let windowStart = Date.now();
    let messages = 0;
    socket.on('message', data => {
      const now = Date.now();
      if (now - windowStart >= 1000) {
        windowStart = now;
        messages = 0;
      }
      if (++messages > 40) {
        peer.send({ type: 'error', message: 'Too many messages; disconnected.' });
        socket.close(1008, 'Rate limit exceeded');
        return;
      }
      let message;
      try {
        message = JSON.parse(data.toString());
      } catch {
        peer.send({ type: 'error', message: 'Invalid message format.' });
        return;
      }
      game.handle(peer, message);
    });
    socket.on('close', () => game.disconnect(peer));
    socket.on('error', error => console.error('Multiplayer connection error:', error.message));
  });
  server.on('close', () => {
    clearInterval(heartbeat);
    sockets.close();
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  let host = '127.0.0.1';
  let port = 8787;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--host' && args[i + 1]) host = args[++i];
    else if (args[i] === '--port' && args[i + 1]) port = Number(args[++i]);
    else {
      console.error(`Unknown or incomplete option: ${args[i]}`);
      process.exit(1);
    }
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('Port must be an integer from 1 to 65535.');
    process.exit(1);
  }
  const server = createApp();
  server.on('error', error => {
    console.error('Unable to start multiplayer server:', error.message);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    console.log(`Rogainery server listening on ${host}:${port}. Open http://localhost:${port} on this computer.`);
  });
}
