// Vídeo ao vivo pelo próprio servidor (mesma porta do site, ex.: 80).
// O navegador NUNCA fala direto com o go2rtc: ele fica preso em 127.0.0.1 no servidor e o Node
// repassa só o player (stream.html + js) e o WebSocket do vídeo (/api/ws, modo MSE).
// Autorização: ao pedir /api/cameras/:id/video (com login), o servidor grava um cookie curto
// "sv_video" válido só no caminho /go2rtc — o iframe e o WebSocket do player mandam ele sozinhos.
import http from 'node:http';
import net from 'node:net';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';

const COOKIE = 'sv_video';
const ARQUIVOS = /^\/(stream\.html|video-stream\.js|video-rtc\.js)$/; // player do go2rtc

export function emitirCookieVideo(res, user) {
  const t = jwt.sign({ v: 1, u: user?.id ?? null }, config.jwtSecret, { expiresIn: '12h' });
  res.append('Set-Cookie', `${COOKIE}=${t}; Path=/go2rtc; HttpOnly; SameSite=Lax; Max-Age=43200`);
}

function autorizado(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)sv_video=([^;]+)/);
  if (!m) return false;
  try { return jwt.verify(m[1], config.jwtSecret)?.v === 1; } catch { return false; }
}

function alvo() {
  const u = new URL(config.go2rtcUrl);
  return { host: u.hostname, port: Number(u.port) || 80 };
}

/** Express: app.use('/go2rtc', go2rtcHttp) — só GET dos arquivos do player. */
export function go2rtcHttp(req, res) {
  if (!autorizado(req)) return res.status(401).type('text').send('Sessão de vídeo expirada: recarregue a página.');
  const url = new URL(req.url, 'http://x');
  if (req.method !== 'GET' || !ARQUIVOS.test(url.pathname)) return res.status(403).type('text').send('Não permitido.');
  const { host, port } = alvo();
  const headers = { ...req.headers, host: `${host}:${port}` };
  delete headers.cookie;
  const up = http.request({ host, port, method: 'GET', path: url.pathname + url.search, headers, timeout: 8000 }, (r) => {
    res.writeHead(r.statusCode || 502, r.headers);
    r.pipe(res);
  });
  up.on('timeout', () => up.destroy(new Error('tempo esgotado')));
  up.on('error', (e) => {
    if (!res.headersSent) res.status(502).type('text').send(`go2rtc indisponível no servidor (${e.message}).`);
    else res.end();
  });
  up.end();
}

/** server.on('upgrade') para /go2rtc/api/ws — repassa o WebSocket do vídeo (MSE) ao go2rtc. */
export function go2rtcUpgrade(req, socket, head) {
  const negar = (cod, txt) => { socket.end(`HTTP/1.1 ${cod} ${txt}\r\nConnection: close\r\n\r\n`); };
  if (!autorizado(req)) return negar(401, 'Unauthorized');
  const url = new URL(req.url, 'http://x');
  const path = url.pathname.replace(/^\/go2rtc/, '');
  if (path !== '/api/ws') return negar(403, 'Forbidden');
  const { host, port } = alvo();
  const up = net.connect(port, host, () => {
    const headers = { ...req.headers, host: `${host}:${port}` };
    delete headers.cookie;
    delete headers.origin;
    let raw = `GET ${path}${url.search} HTTP/1.1\r\n`;
    for (const [k, v] of Object.entries(headers)) raw += `${k}: ${Array.isArray(v) ? v.join(', ') : v}\r\n`;
    up.write(raw + '\r\n');
    if (head?.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  const fim = () => { socket.destroy(); up.destroy(); };
  up.on('error', fim);
  socket.on('error', fim);
  up.on('close', () => socket.destroy());
  socket.on('close', () => up.destroy());
}
