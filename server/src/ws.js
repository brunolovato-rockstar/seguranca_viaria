// WebSocket: empurra eventos novos e status das câmeras para o front em tempo real.
import { WebSocketServer } from 'ws';
import { verifyToken } from './auth.js';
import { go2rtcUpgrade } from './services/videoProxy.js';
import { entrou, saiu, pagina } from './services/presenca.js';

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
    const user = verifyToken(token);
    if (!user) { socket.close(4001, 'nao autorizado'); return; }
    entrou(socket, user, req);
    avisarPresenca();
    socket.on('message', (m) => {
      try { const j = JSON.parse(String(m).slice(0, 500)); if (j.type === 'pagina') pagina(socket, j.path); } catch { /* ignora */ }
    });
    socket.on('close', () => { saiu(socket); avisarPresenca(); });
    socket.send(JSON.stringify({ type: 'hello', ts: Date.now() }));
  });
}

// entrou/saiu alguém: avisa as telas para atualizar o contador (agrupado em 2 s)
let tPresenca = null;
function avisarPresenca() {
  if (tPresenca) return;
  tPresenca = setTimeout(() => { tPresenca = null; broadcast('presenca', {}); }, 2000);
}

export function broadcast(type, payload) {
  if (!wss) return;
  const msg = JSON.stringify({ type, ...payload });
  for (const c of wss.clients) if (c.readyState === 1) c.send(msg);
}
