// Quem está usando o sistema agora + carga do servidor, para o selo "online" do topo.
// "Online" = navegador com a tela aberta (WebSocket conectado). Fechou a aba, sai da conta.
import os from 'node:os';
import fs from 'node:fs';
import http from 'node:http';
import { config } from '../config.js';
import { gravacoesAtivas } from './gravacao.js';

const conexoes = new Map(); // socket → { id, usuario, nome, perfil, ip, desde, pagina, ultimo }

export function entrou(socket, user, req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim().replace(/^::ffff:/, '');
  conexoes.set(socket, { id: user.id, usuario: user.usuario, nome: user.nome, perfil: user.perfil, ip, sid: user.sid || null, desde: Date.now(), pagina: null, ultimo: Date.now() });
}
export function saiu(socket) { conexoes.delete(socket); }
export function perfilConexao(socket, perfil) { const c = conexoes.get(socket); if (c) c.perfil = perfil; }
export function pagina(socket, p) {
  const c = conexoes.get(socket);
  if (c) { c.pagina = String(p || '').slice(0, 60); c.ultimo = Date.now(); }
}

// ---------- carga do servidor (amostra a cada 5 s) ----------
const carga = { cpu: null, mem: null, tx: null, rx: null, picoTx: 0, picoRx: 0, hist: [] };
let antCpu = null;
let antRede = null;

function lerCpu() {
  let idle = 0; let total = 0;
  for (const c of os.cpus()) { for (const v of Object.values(c.times)) total += v; idle += c.times.idle; }
  return { idle, total };
}
function lerRede() {
  try { // Linux: soma todas as interfaces menos a loopback
    const linhas = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2);
    let rx = 0; let tx = 0;
    for (const l of linhas) {
      const [nome, resto] = l.split(':');
      if (!resto || nome.trim() === 'lo') continue;
      const n = resto.trim().split(/\s+/).map(Number);
      rx += n[0]; tx += n[8];
    }
    return { rx, tx, t: Date.now() };
  } catch { return null; }
}
function amostrar() {
  const c = lerCpu();
  if (antCpu) { const dt = c.total - antCpu.total; carga.cpu = dt > 0 ? Math.round(100 * (1 - (c.idle - antCpu.idle) / dt)) : carga.cpu; }
  antCpu = c;
  carga.mem = Math.round(100 * (1 - os.freemem() / os.totalmem()));
  const r = lerRede();
  if (r && antRede) {
    const s = (r.t - antRede.t) / 1000;
    carga.tx = Math.max(0, ((r.tx - antRede.tx) * 8) / s); // bits/s saindo do servidor (vídeo e telas para os usuários)
    carga.rx = Math.max(0, ((r.rx - antRede.rx) * 8) / s); // bits/s chegando (câmeras, túnel)
  }
  antRede = r;
  carga.hist.push({ t: Date.now(), tx: carga.tx || 0, rx: carga.rx || 0 });
  while (carga.hist.length > 60) carga.hist.shift(); // 5 min
  carga.picoTx = Math.max(...carga.hist.map((h) => h.tx));
  carga.picoRx = Math.max(...carga.hist.map((h) => h.rx));
}
amostrar();
setInterval(amostrar, 5000).unref();

/** Última amostra de CPU, memória e rede (para a telemetria). */
export const cargaAtual = () => ({ cpu: carga.cpu, mem: carga.mem, tx: carga.tx, rx: carga.rx });

// ---------- quem está vendo vídeo (consumidores no go2rtc) ----------
let video = { em: 0, n: null };
function lerVideo() {
  if (Date.now() - video.em < 5000) return Promise.resolve(video.n);
  return new Promise((ok) => {
    const r = http.get(`${config.go2rtcUrl}/api/streams`, { timeout: 2000 }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => {
        try {
          const j = JSON.parse(b);
          let n = 0;
          for (const s of Object.values(j || {})) n += (s?.consumers || []).length;
          video = { em: Date.now(), n: Math.max(0, n - gravacoesAtivas().length) }; // gravação também é consumidor
        } catch { video = { em: Date.now(), n: null }; }
        ok(video.n);
      });
    });
    r.on('timeout', () => r.destroy());
    r.on('error', () => { video = { em: Date.now(), n: null }; ok(null); });
  });
}

export async function resumo(user) {
  const lista = [...conexoes.values()];
  const porUsuario = new Map();
  for (const c of lista) {
    const u = porUsuario.get(c.usuario) || { usuario: c.usuario, nome: c.nome, perfil: c.perfil, ips: new Set(), abas: 0, desde: c.desde, paginas: new Set(), sids: new Set() };
    if (c.sid) u.sids.add(c.sid);
    u.abas += 1; u.ips.add(c.ip); u.desde = Math.min(u.desde, c.desde); if (c.pagina) u.paginas.add(c.pagina);
    porUsuario.set(c.usuario, u);
  }
  const vendoVideo = await lerVideo();
  const usoRede = config.redeLimiteMbps && carga.tx != null ? Math.round((carga.tx / (config.redeLimiteMbps * 1e6)) * 100) : null;
  const motivos = [];
  let nivel = 'ok';
  const peso = { ok: 0, warn: 1, bad: 2 };
  const marca = (n, m) => { motivos.push(m); if (peso[n] > peso[nivel]) nivel = n; };
  if (carga.cpu >= 90) marca('bad', `CPU em ${carga.cpu}%`); else if (carga.cpu >= 70) marca('warn', `CPU em ${carga.cpu}%`);
  if (carga.mem >= 92) marca('bad', `memória em ${carga.mem}%`); else if (carga.mem >= 85) marca('warn', `memória em ${carga.mem}%`);
  if (usoRede != null) { if (usoRede >= 90) marca('bad', `rede em ${usoRede}% do link`); else if (usoRede >= 70) marca('warn', `rede em ${usoRede}% do link`); }
  if (porUsuario.size >= config.presencaAlertaUsuarios) marca('warn', `${porUsuario.size} ${porUsuario.size === 1 ? 'usuário' : 'usuários'} online`);
  return {
    usuarios: porUsuario.size,
    abas: lista.length,
    vendo_video: vendoVideo,
    gravando: gravacoesAtivas().length,
    servidor: {
      cpu: carga.cpu, mem: carga.mem, nucleos: os.cpus().length, mem_total: os.totalmem(), carga_1m: +os.loadavg()[0].toFixed(2),
      rede_tx: carga.tx, rede_rx: carga.rx, pico_tx: carga.picoTx, pico_rx: carga.picoRx, rede_limite_mbps: config.redeLimiteMbps || null, rede_uso: usoRede,
    },
    nivel, motivos, alerta_usuarios: config.presencaAlertaUsuarios,
    // a lista com nomes e IPs só para administrador
    lista: user?.admin || user?.permissoes?.usuarios
      ? [...porUsuario.values()].sort((a, b) => a.desde - b.desde).map((u) => ({ ...u, ips: [...u.ips], paginas: [...u.paginas], sids: [...u.sids] }))
      : undefined,
  };
}
