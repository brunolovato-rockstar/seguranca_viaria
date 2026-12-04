// Clipe de vídeo automático em cada infração.
// Para cada câmera com RTSP, o servidor mantém um "buffer" dos últimos minutos de vídeo em pedaços de ~2 s
// (ffmpeg lendo o RTSP que o go2rtc já recebe: nenhuma conexão nova com a câmera, sem reencodar).
// Quando chega uma infração, espera passar alguns segundos e junta os pedaços de antes e depois do momento
// num MP4 curto, ligado ao registro (eventos.clipe). O buffer fica em storage/tmp/ring e se apaga sozinho.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from '../config.js';
import { q, one } from '../db.js';
import { registerStream } from './go2rtc.js';
import { decrypt } from '../crypto.js';

// lidos a cada uso: podem mudar pela tela Configurações sem reiniciar
const PRE = () => config.clipesPreS;       // segundos antes da infração
const POS = () => config.clipesPosS;       // segundos depois
const BUFFER = () => Math.max(config.clipesBufferS, (config.clipesPreS + config.clipesPosS) * 3); // vídeo guardado no buffer
const SEG = 2;                       // duração alvo de cada pedaço (corta no próximo quadro-chave)

const aneis = new Map(); // camera_id -> { cam, proc, dir, desde, falhas, parar, erro }
const pad = (n) => String(n).padStart(2, '0');
let temFfmpeg = null;

function ffmpegOk() {
  if (temFfmpeg !== null) return Promise.resolve(temFfmpeg);
  return new Promise((ok) => {
    const p = spawn(config.ffmpegPath, ['-version'], { stdio: 'ignore' });
    p.on('error', () => ok((temFfmpeg = false)));
    p.on('exit', (c) => ok((temFfmpeg = c === 0)));
  });
}

const dirAnel = (cam) => path.join(config.storageDir, 'tmp', 'ring', cam.codigo.replace(/[^\w-]/g, '_'));

/** Pedaços do buffer, em ordem, com início (epoch s) e fim (início do seguinte).
 *  O nome do arquivo só tem o segundo; quando o servidor viu o arquivo nascer, usa o instante com milissegundos
 *  (sem isso a marca da infração no clipe pode errar em até 1 s). */
function pedacos(dir, ms) {
  let nomes = [];
  try { nomes = fs.readdirSync(dir).filter((n) => /^\d{10}\.ts$/.test(n)); } catch { return []; }
  const lista = nomes.map((n) => {
    const seg = Number(n.slice(0, 10));
    const exato = ms?.get(n);
    return { arq: path.join(dir, n), ini: exato != null && Math.abs(exato - seg) < 2 ? exato : seg };
  }).sort((a, b) => a.ini - b.ini);
  for (let i = 0; i < lista.length; i++) lista[i].fim = i + 1 < lista.length ? lista[i + 1].ini : null; // o último ainda está sendo gravado
  return lista;
}

function iniciarAnel(cam) {
  const a = aneis.get(cam.id) || { cam, falhas: 0 };
  a.cam = cam;
  a.dir = dirAnel(cam);
  a.parar = false;
  fs.mkdirSync(a.dir, { recursive: true });
  // anota o instante exato (ms) em que cada pedaço começa a ser gravado
  a.ms = a.ms || new Map();
  try { a.watch?.close(); } catch { /* já fechado */ }
  try {
    a.watch = fs.watch(a.dir, (tipo, nome) => {
      if (nome && /^\d{10}\.ts$/.test(nome) && !a.ms.has(nome)) a.ms.set(nome, Date.now() / 1000);
    });
    a.watch.on('error', () => {});
  } catch { a.watch = null; }
  const src = `${config.go2rtcRtsp.replace(/\/+$/, '')}/${encodeURIComponent(cam.codigo)}`;
  const args = ['-v', 'error', '-nostdin', '-rtsp_transport', 'tcp', '-i', src, '-map', '0:v:0', '-c', 'copy',
    '-f', 'segment', '-segment_time', String(SEG), '-reset_timestamps', '1', '-strftime', '1', path.join(a.dir, '%s.ts')];
  const p = spawn(config.ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => { err = (err + d).slice(-600); });
  p.on('error', (e) => { err = e.message; });
  p.on('exit', (code) => {
    if (a.proc !== p) return;
    a.proc = null;
    if (a.parar) return;
    a.falhas += 1;
    a.erro = err.trim().split('\n').pop() || `ffmpeg saiu com ${code}`;
    const espera = Math.min(60, 5 * a.falhas);
    if (a.falhas === 1 || a.falhas % 10 === 0) console.warn(`[${cam.codigo}] buffer de clipes parou (${a.erro}) · tentando de novo em ${espera}s`);
    a.timer = setTimeout(() => { if (!a.parar) iniciarAnel(a.cam); }, espera * 1000);
  });
  a.proc = p;
  a.desde = Date.now();
  aneis.set(cam.id, a);
  // depois de 30 s rodando, zera a contagem de falhas (a mensagem volta a aparecer se cair de novo)
  setTimeout(() => { if (a.proc === p) { if (a.falhas) console.log(`[${cam.codigo}] buffer de clipes voltou`); a.falhas = 0; a.erro = null; } }, 30000).unref();
  if (!a.logado) { console.log(`[${cam.codigo}] buffer de clipes ligado (${BUFFER()}s · clipe de ${PRE()}s antes a ${POS()}s depois da infração)`); a.logado = true; }
}

function pararAnel(id) {
  const a = aneis.get(id);
  if (!a) return;
  a.parar = true;
  clearTimeout(a.timer);
  a.proc?.kill('SIGTERM');
  try { a.watch?.close(); } catch { /* já fechado */ }
  aneis.delete(id);
  fs.rmSync(a.dir, { recursive: true, force: true });
  console.log(`[${a.cam.codigo}] buffer de clipes desligado`);
}

/** Liga o buffer nas câmeras ativas com RTSP e desliga nas que saíram. */
async function conciliar() {
  if (!config.clipesAtivo || !rodandoCiclo) { for (const id of [...aneis.keys()]) pararAnel(id); return; }
  const cams = await q("SELECT id, codigo, usuario, senha_enc, rtsp_url FROM cameras WHERE ativo=1 AND rtsp_url IS NOT NULL AND rtsp_url <> ''");
  const vivos = new Set();
  for (const c of cams) {
    vivos.add(c.id);
    const cam = { ...c, senha: c.senha_enc ? safe(() => decrypt(c.senha_enc)) : '' };
    const a = aneis.get(c.id);
    const mudou = a && a.cam.rtsp_url !== c.rtsp_url;
    if (a && !mudou) continue;
    if (mudou) pararAnel(c.id);
    try { await registerStream(cam, { replace: !!mudou }); } catch (e) {
      if (!aneis.has(c.id)) console.warn(`[${c.codigo}] buffer de clipes: go2rtc indisponível (${e.message})`);
      continue;
    }
    iniciarAnel(cam);
  }
  for (const id of [...aneis.keys()]) if (!vivos.has(id)) pararAnel(id);
}
const safe = (fn) => { try { return fn(); } catch { return ''; } };

/** Apaga do buffer o que já passou da janela. */
function podar() {
  const limite = Date.now() / 1000 - BUFFER();
  for (const a of aneis.values()) {
    const lista = pedacos(a.dir, a.ms);
    for (const s of lista) {
      if (s.fim != null && s.fim < limite) { fs.rmSync(s.arq, { force: true }); a.ms?.delete(path.basename(s.arq)); }
    }
  }
}

function juntar(lista, destino) {
  const txt = `${destino}.txt`;
  fs.writeFileSync(txt, lista.map((s) => `file '${s.arq.replace(/'/g, "'\\''")}'`).join('\n'));
  return new Promise((ok, falha) => {
    const p = spawn(config.ffmpegPath, ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', txt, '-c', 'copy', '-movflags', '+faststart', destino],
      { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', falha);
    p.on('exit', (c) => { fs.rmSync(txt, { force: true }); c === 0 ? ok() : falha(new Error(err.trim().split('\n').pop() || `ffmpeg saiu com ${c}`)); });
  });
}

function espacoOk() {
  try { const d = fs.statfsSync(config.storageDir); return (d.bavail * d.bsize) / 1073741824 >= config.gravacaoMinLivreGB; } catch { return true; }
}

/**
 * Agenda o clipe de uma infração. ev: { id, camera_id, ocorrido_em }.
 * O horário da câmera é usado se estiver coerente com o do servidor; senão, o momento em que o evento chegou.
 */
export function agendarClipe(ev) {
  if (!config.clipesAtivo || !ev?.id || !ev.camera_id) return;
  const a = aneis.get(ev.camera_id);
  if (!a) return;
  const agora = Date.now();
  const pre = PRE(), pos = POS();
  let t = new Date(ev.ocorrido_em).getTime();
  let ref = 'câmera';
  // O evento pode chegar bem depois da infração (fila/reenvio da câmera, túnel): enquanto o buffer ainda tiver
  // o vídeo daquele momento, vale o horário da câmera. Só usa a chegada se o horário for impossível
  // (no futuro) ou mais antigo que o buffer (relógio da câmera errado ou evento muito atrasado).
  const janela = (BUFFER() - pos - SEG * 2) * 1000;
  if (!Number.isFinite(t) || t > agora + 5000 || agora - t > janela) {
    ref = Number.isFinite(t) && t <= agora + 5000 ? `servidor (o evento chegou ${Math.round((agora - t) / 1000)} s depois: fora do buffer)` : 'servidor (horário da câmera no futuro)';
    t = agora - 1500;
  } else if (agora - t > 10000) ref = `câmera (o evento chegou ${Math.round((agora - t) / 1000)} s depois)`;
  const tS = t / 1000;
  let tentativas = 0;
  const fazer = async () => {
    tentativas += 1;
    const lista = pedacos(a.dir, a.ms);
    const usar = lista.filter((s) => s.ini < tS + pos && (s.fim ?? Infinity) > tS - pre);
    const ultimo = usar[usar.length - 1];
    if (!usar.length || ultimo.fim == null || ultimo.fim < tS + pos) { // o pedaço do fim ainda está sendo gravado
      if (tentativas < 8) { setTimeout(fazer, 1500); return; }
      if (!usar.length || ultimo.fim == null) { console.warn(`[clipe #${ev.id}] sem vídeo no buffer para ${new Date(t).toLocaleTimeString('pt-BR')}`); return; }
    }
    if (!espacoOk()) { console.warn(`[clipe #${ev.id}] pouco espaço em disco: clipe não gravado`); return; }
    const d = new Date(t);
    const rel = `clipes/${d.getFullYear()}-${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${a.cam.codigo}_ev${ev.id}.mp4`;
    const abs = path.join(config.storageDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    try {
      await juntar(usar, abs);
      const bytes = fs.statSync(abs).size;
      const dur = (usar[usar.length - 1].fim ?? tS + pos) - usar[0].ini;
      // ajuste da câmera: aprendido quando alguém corrige a marca de um clipe (atraso do vídeo, relógio da câmera)
      const aj = Number((await one('SELECT clipe_ajuste_s FROM cameras WHERE id=?', [ev.camera_id]).catch(() => null))?.clipe_ajuste_s || 0);
      const off = Math.min(Math.max(0, dur - 0.1), Math.max(0, Math.round((tS - usar[0].ini + aj) * 10) / 10));
      await q('UPDATE eventos SET clipe=?, clipe_offset_s=?, clipe_bytes=? WHERE id=?', [rel, off, bytes, ev.id]);
      await q("INSERT INTO evento_log (evento_id, usuario_txt, acao, detalhe) VALUES (?, 'sistema', 'Clipe de vídeo gravado', ?)",
        [ev.id, `${Math.round(dur)} s · infração aos ${off.toLocaleString('pt-BR')} s do clipe · horário de referência: ${ref}${aj ? ` · ajuste da câmera ${aj > 0 ? '+' : ''}${aj.toLocaleString('pt-BR')} s` : ''}`]);
      const { broadcast } = await import('../ws.js');
      broadcast('clipe', { evento_id: ev.id, clipe_url: `/media/${rel}`, clipe_offset_s: off });
    } catch (e) {
      fs.rmSync(abs, { force: true });
      console.warn(`[clipe #${ev.id}] falhou: ${e.message}`);
    }
  };
  setTimeout(fazer, Math.max(500, t + (pos + SEG + 1) * 1000 - agora));
}

/** Apaga clipes vencidos. Os de infrações validadas ficam (são prova); descartados e não validados saem. */
async function limparClipes() {
  const rows = await q(`SELECT id, clipe FROM eventos WHERE clipe IS NOT NULL AND status_validacao <> 'validado'
                          AND recebido_em < DATE_SUB(NOW(), INTERVAL ? DAY) LIMIT 5000`, [config.clipesRetencaoDias]);
  for (const r of rows) {
    fs.rmSync(path.join(config.storageDir, r.clipe), { force: true });
    await q('UPDATE eventos SET clipe=NULL, clipe_offset_s=NULL, clipe_bytes=NULL WHERE id=?', [r.id]);
  }
  if (rows.length) console.log(`[clipes] ${rows.length} clipe(s) com mais de ${config.clipesRetencaoDias} dias apagado(s) (validados ficam)`);
}

export function estadoClipes() {
  return [...aneis.values()].map((a) => {
    const lista = pedacos(a.dir, a.ms);
    return { camera_id: a.cam.id, codigo: a.cam.codigo, rodando: !!a.proc, erro: a.erro || null, buffer_s: lista.length ? Math.round(Date.now() / 1000 - lista[0].ini) : 0 };
  });
}

let rodandoCiclo = false;

/** Liga/desliga na hora, quando a configuração muda pela tela. */
export async function aplicarClipes() {
  if (config.clipesAtivo && !rodandoCiclo) return iniciarClipes();
  await conciliar().catch((e) => console.warn(`[clipes] ${e.message}`));
  if (!config.clipesAtivo) console.log('[clipes] desligado pela tela Configurações');
  return undefined;
}

export async function iniciarClipes() {
  if (!(await ffmpegOk())) { console.warn('[clipes] ffmpeg não encontrado: clipes de infração desligados (sudo apt install -y ffmpeg)'); return; }
  if (rodandoCiclo) return;
  rodandoCiclo = true;
  fs.rmSync(path.join(config.storageDir, 'tmp', 'ring'), { recursive: true, force: true }); // buffer antigo não serve mais
  if (!config.clipesAtivo) console.log('[clipes] desligado (ligue em Sistema → Configurações)');
  const ciclo = () => conciliar().catch((e) => console.warn(`[clipes] ${e.message}`));
  ciclo();
  setInterval(ciclo, 60000).unref();
  setInterval(podar, 15000).unref();
  limparClipes().catch(() => {});
  setInterval(() => limparClipes().catch(() => {}), 6 * 3600 * 1000).unref();
  // ao sair, encerra os ffmpeg do buffer (no Linux o systemd já derruba o grupo todo; aqui é para o modo dev)
  process.on('exit', () => { for (const a of aneis.values()) { a.parar = true; a.proc?.kill('SIGTERM'); } });
}
