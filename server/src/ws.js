// WebSocket: empurra eventos novos e status das câmeras para o front em tempo real.
import { WebSocketServer } from 'ws';
import { verifyToken } from './auth.js';
import { go2rtcUpgrade } from './services/videoProxy.js';

let wss = null;

export function attachWs(server) {
  // noServer: o mesmo servidor também repassa o WebSocket do vídeo (/go2rtc/api/ws) ao go2rtc
  wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const p = String(req.url || '').split('?')[0];
    if (p === '/ws') wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    else if (p.startsWith('/go2rtc/')) go2rtcUpgrade(req, socket, head);
    else socket.destroy();
  });
  wss.on('connection', (socket, req) => {
    const token = new URL(req.url, 'http://x').searchParams.get('token');
    if (!verifyToken(token)) { socket.close(4001, 'nao autorizado'); return; }
    socket.send(JSON.stringify({ type: 'hello', ts: Date.now() }));
  });
}

export function broadcast(type, payload) {
  if (!wss) return;
  const msg = JSON.stringify({ type, ...payload });
  for (const c of wss.clients) if (c.readyState === 1) c.send(msg);
}
