// WebSocket: empurra eventos novos e status das câmeras para o front em tempo real.
import { WebSocketServer } from 'ws';
import { verifyToken, acessoDo } from './auth.js';
import { go2rtcUpgrade } from './services/videoProxy.js';
import { entrou, saiu, pagina, perfilConexao } from './services/presenca.js';
import { paginaMudou } from './services/triagem.js';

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
    // usuário desativado cai; o nome do perfil vai para a lista de quem está online
    acessoDo(user.id).then((a) => { if (!a?.ativo) socket.close(4001, 'nao autorizado'); else perfilConexao(socket, a.perfil_nome); }).catch(() => {});
    socket.userId = user.id;
    entrou(socket, user, req);
    avisarPresenca();
    socket.on('message', (m) => {
      try {
        const j = JSON.parse(String(m).slice(0, 500));
        if (j.type === 'pagina') { pagina(socket, j.path); paginaMudou(socket, user, String(j.path || '').slice(0, 60)); }
      } catch { /* ignora */ }
    });
    socket.on('close', () => { saiu(socket); paginaMudou(socket, user, null); avisarPresenca(); });
    socket.send(JSON.stringify({ type: 'hello', ts: Date.now() }));
  });
}

// entrou/saiu alguém: avisa as telas para atualizar o contador (agrupado em 2 s)
let tPresenca = null;
function avisarPresenca() {
  if (tPresenca) return;
  tPresenca = setTimeout(() => { tPresenca = null; broadcast('presenca', {}); }, 2000);
}

/** Só para as telas abertas de um usuário (ex.: registro entregue ao agente na triagem ao vivo). */
export function enviarPara(userId, type, payload) {
  if (!wss) return;
  const msg = JSON.stringify({ type, ...payload });
  for (const c of wss.clients) if (c.readyState === 1 && c.userId === userId) c.send(msg);
}

export function broadcast(type, payload) {
  if (!wss) return;
  const msg = JSON.stringify({ type, ...payload });
  for (const c of wss.clients) if (c.readyState === 1) c.send(msg);
}
