// Telemetria do servidor: uma amostra por minuto, guardada no banco (tabela telemetria) por N dias.
// Máquina (CPU, memória, rede, disco, atraso do Node), uso (usuários, vídeo, gravações) e fluxo de dados
// (eventos que chegam das câmeras, registros gravados, veículos SAT, requisições da API e tempo de resposta).
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { q, one } from '../db.js';
import { config } from '../config.js';
import { cargaAtual, resumo } from './presenca.js';
import { getStatus } from './cameraManager.js';

const RETENCAO_DIAS = Math.max(1, Number(process.env.TELEMETRIA_DIAS || 30));
const lag = monitorEventLoopDelay({ resolution: 10 }); // o p99 inclui a própria resolução: descontada na leitura
lag.enable();

// requisições da API no minuto (middleware)
let req = { n: 0, soma: 0, max: 0, erros: 0 };
export function medirRequisicoes(rq, res, next) {
  if (!rq.path.startsWith('/api/') && !rq.originalUrl.startsWith('/api/')) return next();
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    req.n += 1; req.soma += ms; req.max = Math.max(req.max, ms);
    if (res.statusCode >= 500) req.erros += 1;
  });
  return next();
}

let ultIds = null; // { brutos, eventos, sat } no minuto anterior
async function maxIds() {
  const [[b], [e], [s]] = await Promise.all([
    q('SELECT COALESCE(MAX(id),0) n FROM eventos_brutos'), q('SELECT COALESCE(MAX(id),0) n FROM eventos'),
    q('SELECT COALESCE(MAX(id),0) n FROM sat_passagens').catch(() => [{ n: 0 }]),
  ]);
  return { brutos: Number(b.n), eventos: Number(e.n), sat: Number(s.n) };
}

async function amostrar() {
  const em = new Date(); em.setSeconds(0, 0);
  const c = cargaAtual();
  const p = await resumo(null).catch(() => null);
  const st = Object.values(getStatus());
  const ids = await maxIds().catch(() => null);
  const dif = (k) => (ids && ultIds ? Math.max(0, ids[k] - ultIds[k]) : null);
  let livre = null;
  try { const d = fs.statfsSync(config.storageDir); livre = (d.bavail * d.bsize) / 1073741824; } catch { /* sem statfs */ }
  const r = req; req = { n: 0, soma: 0, max: 0, erros: 0 };
  const lagMs = Math.max(0, lag.percentile(99) / 1e6 - 10); lag.reset();
  await q(`INSERT INTO telemetria (em, cpu, mem, carga, rss_mb, rede_tx_kbps, rede_rx_kbps, disco_livre_gb, usuarios, abas, video, gravando,
             cams_online, cams_total, eventos, registros, sat, req, req_ms, req_ms_max, req_erros, lag_ms)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON DUPLICATE KEY UPDATE cpu=VALUES(cpu)`, [
    em, c.cpu, c.mem, +os.loadavg()[0].toFixed(2), Math.round(process.memoryUsage().rss / 1048576),
    c.tx == null ? null : Math.round(c.tx / 1000), c.rx == null ? null : Math.round(c.rx / 1000), livre == null ? null : +livre.toFixed(1),
    p?.usuarios ?? null, p?.abas ?? null, p?.vendo_video ?? null, p?.gravando ?? null,
    st.filter((s) => s?.estado === 'online').length, st.length, dif('brutos'), dif('eventos'), dif('sat'),
    r.n, r.n ? Math.round(r.soma / r.n) : null, r.n ? Math.round(r.max) : null, r.erros, Math.round(lagMs),
  ]);
  if (ids) ultIds = ids;
  await testarCameras(em).catch((e) => console.warn(`[telemetria] câmeras: ${e.message}`));
}

// ---------- câmeras: a câmera respondeu? em quanto tempo? ----------
// As câmeras ficam atrás do túnel Varco (porta local no servidor). Abrir a conexão TCP com a porta local só prova
// que o túnel está rodando; por isso o teste vai até a câmera: um pedido HTTP (qualquer resposta, até 401, conta)
// e um OPTIONS no RTSP. O tempo medido é ida e volta servidor → túnel → câmera.
const TIMEOUT = 5000;
function testarHttp(url) {
  return new Promise((ok) => {
    let u; try { u = new URL(url); } catch { ok({ ok: false, ms: null, erro: 'URL inválida' }); return; }
    const t0 = process.hrtime.bigint();
    const lib = u.protocol === 'https:' ? https : http;
    const r = lib.get(u, { timeout: TIMEOUT, agent: false, rejectUnauthorized: false }, (res) => {
      const ms = Math.round(Number(process.hrtime.bigint() - t0) / 1e6);
      res.destroy();
      ok({ ok: true, ms, status: res.statusCode });
    });
    r.on('timeout', () => { r.destroy(new Error('sem resposta em 5 s')); });
    r.on('error', (e) => ok({ ok: false, ms: null, erro: e.code || e.message }));
  });
}
function testarRtsp(url) {
  return new Promise((ok) => {
    let u; try { u = new URL(url); } catch { ok({ ok: false, ms: null, erro: 'URL inválida' }); return; }
    const t0 = process.hrtime.bigint();
    const sk = net.connect({ host: u.hostname, port: Number(u.port) || 554, timeout: TIMEOUT });
    let fim = false;
    const acabar = (r) => { if (fim) return; fim = true; sk.destroy(); ok(r); };
    sk.on('connect', () => sk.write(`OPTIONS rtsp://${u.host}${u.pathname} RTSP/1.0\r\nCSeq: 1\r\nUser-Agent: seguranca-viaria\r\n\r\n`));
    sk.on('data', (b) => {
      if (String(b).startsWith('RTSP/')) acabar({ ok: true, ms: Math.round(Number(process.hrtime.bigint() - t0) / 1e6) });
      else acabar({ ok: false, ms: null, erro: 'resposta não RTSP' });
    });
    sk.on('timeout', () => acabar({ ok: false, ms: null, erro: 'sem resposta em 5 s' }));
    sk.on('error', (e) => acabar({ ok: false, ms: null, erro: e.code || e.message }));
    sk.on('close', () => acabar({ ok: false, ms: null, erro: 'túnel fechou a conexão' }));
  });
}

async function testarCameras(em) {
  const cams = await q('SELECT id, codigo, url_base, rtsp_url, acesso FROM cameras WHERE ativo=1');
  const st = getStatus();
  await Promise.all(cams.map(async (c) => {
    // câmeras que só enviam (ITSCAM REST / SAT) podem não ter HTTP alcançável: o envio delas é o sinal de vida
    const h = c.url_base && !['itscam_rest', 'itscam_sat'].includes(c.acesso) ? await testarHttp(c.url_base) : null;
    const r = c.rtsp_url ? await testarRtsp(c.rtsp_url) : null;
    const s = st[c.id] || {};
    const ult = s.ultimoEvento ? Math.round((Date.now() - s.ultimoEvento) / 1000) : null;
    await q(`REPLACE INTO telemetria_cameras (em, camera_id, http_ok, http_ms, http_erro, rtsp_ok, rtsp_ms, rtsp_erro, estado, ultimo_evento_s)
             VALUES (?,?,?,?,?,?,?,?,?,?)`, [em, c.id, h ? (h.ok ? 1 : 0) : null, h?.ms ?? null, h?.erro ? String(h.erro).slice(0, 60) : null,
      r ? (r.ok ? 1 : 0) : null, r?.ms ?? null, r?.erro ? String(r.erro).slice(0, 60) : null, String(s.estado || '').slice(0, 30) || null, ult]);
  }));
}

async function limpar() {
  const r = await q('DELETE FROM telemetria WHERE em < DATE_SUB(NOW(), INTERVAL ? DAY) LIMIT 50000', [RETENCAO_DIAS]);
  await q('DELETE FROM telemetria_cameras WHERE em < DATE_SUB(NOW(), INTERVAL ? DAY) LIMIT 200000', [RETENCAO_DIAS]).catch(() => {});
  if (r.affectedRows) console.log(`[telemetria] ${r.affectedRows} amostra(s) com mais de ${RETENCAO_DIAS} dias apagada(s)`);
}

export function iniciarTelemetria() {
  maxIds().then((x) => { ultIds = x; }).catch(() => {});
  // alinha no começo de cada minuto
  const prox = 60000 - (Date.now() % 60000) + 500;
  setTimeout(() => {
    amostrar().catch((e) => console.warn(`[telemetria] ${e.message}`));
    setInterval(() => amostrar().catch((e) => console.warn(`[telemetria] ${e.message}`)), 60000).unref();
  }, prox).unref();
  limpar().catch(() => {});
  setInterval(() => limpar().catch(() => {}), 6 * 3600 * 1000).unref();
}

/** Série para a tela: 1 ponto/min até 26 h; acima disso, médias (e picos) de 5 ou 15 min. */
export async function serieTelemetria(de, ate) {
  const horas = (ate - de) / 3600000;
  const passo = horas <= 26 ? 60 : horas <= 8 * 24 ? 300 : 900;
  const rows = await q(`SELECT FLOOR(UNIX_TIMESTAMP(em)/${passo})*${passo} b,
      AVG(cpu) cpu, MAX(cpu) cpu_max, AVG(mem) mem, AVG(carga) carga, AVG(rss_mb) rss_mb,
      AVG(rede_tx_kbps) tx, MAX(rede_tx_kbps) tx_max, AVG(rede_rx_kbps) rx, MAX(rede_rx_kbps) rx_max, MIN(disco_livre_gb) disco,
      MAX(usuarios) usuarios, MAX(abas) abas, MAX(video) video, MAX(gravando) gravando, MIN(cams_online) cams_online, MAX(cams_total) cams_total,
      SUM(eventos) eventos, SUM(registros) registros, SUM(sat) sat, SUM(req) req,
      SUM(req * req_ms) / NULLIF(SUM(req),0) req_ms, MAX(req_ms_max) req_ms_max, SUM(req_erros) req_erros, MAX(lag_ms) lag_ms
    FROM telemetria WHERE em >= ? AND em <= ? GROUP BY b ORDER BY b`, [de, ate]);
  const n = (v, d = 0) => (v == null ? null : +Number(v).toFixed(d));
  const pts = rows.map((r) => ({
    t: Number(r.b) * 1000, cpu: n(r.cpu), cpu_max: n(r.cpu_max), mem: n(r.mem), carga: n(r.carga, 2), rss_mb: n(r.rss_mb),
    tx: n(r.tx), tx_max: n(r.tx_max), rx: n(r.rx), rx_max: n(r.rx_max), disco: n(r.disco, 1),
    usuarios: n(r.usuarios), abas: n(r.abas), video: n(r.video), gravando: n(r.gravando), cams_online: n(r.cams_online), cams_total: n(r.cams_total),
    eventos: n(r.eventos), registros: n(r.registros), sat: n(r.sat), req: n(r.req), req_ms: n(r.req_ms), req_ms_max: n(r.req_ms_max), req_erros: n(r.req_erros), lag_ms: n(r.lag_ms),
  }));
  // impacto dos usuários: médias por faixa de usuários online (sobre as amostras de 1 min)
  const imp = await q(`SELECT CASE WHEN usuarios IS NULL OR usuarios = 0 THEN '0' WHEN usuarios = 1 THEN '1' WHEN usuarios = 2 THEN '2'
                                   WHEN usuarios <= 4 THEN '3–4' WHEN usuarios <= 9 THEN '5–9' ELSE '10+' END f,
      COUNT(*) min, AVG(cpu) cpu, MAX(cpu) cpu_max, AVG(mem) mem, AVG(rede_tx_kbps) tx, MAX(rede_tx_kbps) tx_max,
      SUM(req * req_ms) / NULLIF(SUM(req),0) req_ms, MAX(lag_ms) lag_ms
    FROM telemetria WHERE em >= ? AND em <= ? GROUP BY f`, [de, ate]);
  const ordem = ['0', '1', '2', '3–4', '5–9', '10+'];
  const camRows = await q(`SELECT tc.camera_id, FLOOR(UNIX_TIMESTAMP(tc.em)/${passo})*${passo} b,
      COUNT(*) n, SUM(tc.http_ok) http_ok, SUM(tc.http_ok IS NOT NULL) http_n, AVG(tc.http_ms) http_ms, MAX(tc.http_ms) http_max,
      SUM(tc.rtsp_ok) rtsp_ok, SUM(tc.rtsp_ok IS NOT NULL) rtsp_n, AVG(tc.rtsp_ms) rtsp_ms, MAX(tc.rtsp_ms) rtsp_max
    FROM telemetria_cameras tc WHERE tc.em >= ? AND tc.em <= ? GROUP BY tc.camera_id, b ORDER BY b`, [de, ate]).catch(() => []);
  const camInfo = await q('SELECT id, codigo, nome, acesso, url_base, rtsp_url FROM cameras WHERE ativo=1 ORDER BY codigo');
  const ultCam = await q(`SELECT tc.* FROM telemetria_cameras tc JOIN (SELECT camera_id, MAX(em) em FROM telemetria_cameras GROUP BY camera_id) u
                            ON u.camera_id=tc.camera_id AND u.em=tc.em`).catch(() => []);
  // quedas: passagens de "respondeu" para "não respondeu" (amostras de 1 min), por câmera
  const seq = await q(`SELECT camera_id, em, COALESCE(rtsp_ok, http_ok) ok FROM telemetria_cameras WHERE em >= ? AND em <= ? ORDER BY camera_id, em`, [de, ate]).catch(() => []);
  const quedas = new Map();
  let ant = null;
  for (const r of seq) {
    if (ant && ant.camera_id === r.camera_id && Number(ant.ok) === 1 && Number(r.ok) === 0) {
      const qd = quedas.get(r.camera_id) || { n: 0, ultima: null };
      qd.n += 1; qd.ultima = r.em; quedas.set(r.camera_id, qd);
    }
    ant = r;
  }
  const cameras = camInfo.map((c) => {
    const lin = camRows.filter((r) => r.camera_id === c.id);
    const soma = (k) => lin.reduce((a, r) => a + Number(r[k] || 0), 0);
    const media = (k, nk) => { const tot = soma(nk); return tot ? lin.reduce((a, r) => a + Number(r[k] || 0) * Number(r[nk] || 0), 0) / tot : null; };
    const u = ultCam.find((r) => r.camera_id === c.id);
    return {
      id: c.id, codigo: c.codigo, nome: c.nome, so_envia: ['itscam_rest', 'itscam_sat'].includes(c.acesso), tem_http: !!c.url_base, tem_rtsp: !!c.rtsp_url,
      agora: u ? { em: u.em, http_ok: u.http_ok, http_ms: u.http_ms, http_erro: u.http_erro, rtsp_ok: u.rtsp_ok, rtsp_ms: u.rtsp_ms, rtsp_erro: u.rtsp_erro, estado: u.estado, ultimo_evento_s: u.ultimo_evento_s } : null,
      http: { disp: soma('http_n') ? +((soma('http_ok') / soma('http_n')) * 100).toFixed(1) : null, ms: n(media('http_ms', 'http_ok')), max: lin.length ? Math.max(...lin.map((r) => Number(r.http_max || 0))) || null : null },
      rtsp: { disp: soma('rtsp_n') ? +((soma('rtsp_ok') / soma('rtsp_n')) * 100).toFixed(1) : null, ms: n(media('rtsp_ms', 'rtsp_ok')), max: lin.length ? Math.max(...lin.map((r) => Number(r.rtsp_max || 0))) || null : null },
      quedas: quedas.get(c.id)?.n || 0, ultima_queda: quedas.get(c.id)?.ultima || null,
      serie: lin.map((r) => {
        const okN = Number(r.rtsp_n) ? Number(r.rtsp_ok) / Number(r.rtsp_n) : Number(r.http_n) ? Number(r.http_ok) / Number(r.http_n) : null;
        return { t: Number(r.b) * 1000, ok: okN == null ? null : +okN.toFixed(2), http_ms: n(r.http_ms), rtsp_ms: n(r.rtsp_ms) };
      }),
    };
  });
  const ultima = await one('SELECT MAX(em) em FROM telemetria');
  return {
    passo, pts, cameras, retencao_dias: RETENCAO_DIAS, ultima: ultima?.em || null, rede_limite_mbps: config.redeLimiteMbps || null, nucleos: os.cpus().length,
    mem_total_gb: +(os.totalmem() / 1073741824).toFixed(1),
    impacto: imp.sort((a, b) => ordem.indexOf(a.f) - ordem.indexOf(b.f)).map((r) => ({
      usuarios: r.f, minutos: Number(r.min), cpu: n(r.cpu), cpu_max: n(r.cpu_max), mem: n(r.mem), tx: n(r.tx), tx_max: n(r.tx_max), req_ms: n(r.req_ms), lag_ms: n(r.lag_ms),
    })),
  };
}
