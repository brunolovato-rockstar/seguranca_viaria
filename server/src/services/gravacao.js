// Gravação de vídeo sob demanda (Ao Vivo → Gravar / Parar).
// O servidor grava o que o go2rtc já recebe da câmera (/api/stream.mp4): não abre outra conexão com a
// câmera e não depende do navegador do policial ficar aberto. Ao parar, se houver ffmpeg, o arquivo é
// "finalizado" (MP4 com índice no início, abre e avança direito em qualquer player); sem ffmpeg fica o
// MP4 fragmentado, que também toca no navegador e no VLC.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { config } from '../config.js';
import { q, one } from '../db.js';
import { broadcast } from '../ws.js';
import { registerStream } from './go2rtc.js';

const ativas = new Map(); // camera_id -> { id, req, out, timer, arquivo, abs }
const MIN_BYTES = 4096;   // abaixo disso a câmera não mandou vídeo

const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
const pad = (n) => String(n).padStart(2, '0');
const carimbo = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

let temFfmpeg = null;
function ffmpegDisponivel() {
  if (temFfmpeg !== null) return Promise.resolve(temFfmpeg);
  return new Promise((ok) => {
    const p = spawn(config.ffmpegPath, ['-version'], { stdio: 'ignore' });
    p.on('error', () => ok((temFfmpeg = false)));
    p.on('exit', (c) => ok((temFfmpeg = c === 0)));
  });
}

function remux(origem, destino) {
  return new Promise((ok, falha) => {
    const p = spawn(config.ffmpegPath, ['-v', 'error', '-y', '-i', origem, '-c', 'copy', '-movflags', '+faststart', destino], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', falha);
    p.on('exit', (c) => (c === 0 ? ok() : falha(new Error(err.trim().split('\n').pop() || `ffmpeg saiu com ${c}`))));
  });
}

export async function linhaGravacao(id) {
  const r = await one(
    `SELECT g.*, c.codigo AS camera_codigo, c.nome AS camera_nome
       FROM gravacoes g JOIN cameras c ON c.id = g.camera_id WHERE g.id=?`, [id]);
  if (r) r.url = r.arquivo && r.status === 'concluida' ? `/media/${r.arquivo}` : null;
  return r;
}

async function avisar(id) {
  const g = await linhaGravacao(id);
  if (g) broadcast('gravacao', { gravacao: g });
  return g;
}

export function gravacoesAtivas() {
  return [...ativas.entries()].map(([camera_id, a]) => ({ camera_id, id: a.id, inicio: a.inicio }));
}

/** Começa a gravar a câmera. Se já estiver gravando, devolve a gravação em andamento. */
export async function iniciarGravacao(cam, user, descricao) {
  if (!cam) throw erro('Câmera não encontrada.', 404);
  if (!cam.rtsp_url) throw erro('Esta câmera não tem URL RTSP cadastrada: a gravação usa o vídeo RTSP (Câmeras → Editar).');
  if (ativas.has(cam.id)) return linhaGravacao(ativas.get(cam.id).id);

  try {
    fs.mkdirSync(config.storageDir, { recursive: true });
    const d = fs.statfsSync(config.storageDir);
    const livreGB = (d.bavail * d.bsize) / 1073741824;
    if (livreGB < config.gravacaoMinLivreGB) throw erro(`Pouco espaço em disco no servidor (${livreGB.toFixed(1)} GB livres). Exclua gravações antigas.`, 507);
  } catch (e) { if (e.status) throw e; /* statfs indisponível: segue */ }
  try { await registerStream(cam); } catch (e) { throw erro(`go2rtc indisponível no servidor (${e.message}).`, 503); }

  const inicio = new Date();
  const mes = `${inicio.getFullYear()}-${pad(inicio.getMonth() + 1)}`;
  const arquivo = `gravacoes/${mes}/${cam.codigo}_${carimbo(inicio)}_${crypto.randomBytes(3).toString('hex')}.mp4`;
  const abs = path.join(config.storageDir, arquivo);
  fs.mkdirSync(path.dirname(abs), { recursive: true });

  const r = await q('INSERT INTO gravacoes (camera_id, usuario_id, usuario_txt, inicio, arquivo, descricao) VALUES (?,?,?,?,?,?)',
    [cam.id, user?.id ?? null, user?.usuario ?? null, inicio, arquivo, descricao ? String(descricao).slice(0, 300) : null]);
  const id = r.insertId;

  const out = fs.createWriteStream(`${abs}.part`);
  const url = `${config.go2rtcUrl.replace(/\/+$/, '')}/api/stream.mp4?src=${encodeURIComponent(cam.codigo)}`;
  const req = http.get(url, (res) => {
    if (res.statusCode !== 200) {
      res.resume();
      finalizar(cam.id, null, `go2rtc respondeu ${res.statusCode}`).catch(() => {});
      return;
    }
    res.pipe(out);
    res.on('end', () => { if (ativas.get(cam.id)?.id === id) finalizar(cam.id, null, 'o vídeo da câmera parou').catch(() => {}); });
  });
  req.on('error', (e) => { if (ativas.get(cam.id)?.id === id) finalizar(cam.id, null, e.message).catch(() => {}); });

  const timer = setTimeout(() => finalizar(cam.id, 'limite', `limite de ${config.gravacaoMaxMin} min`).catch(() => {}), config.gravacaoMaxMin * 60000);
  ativas.set(cam.id, { id, req, out, timer, arquivo, abs, inicio });
  console.log(`[${cam.codigo}] gravação #${id} iniciada por ${user?.usuario || '?'}`);
  return avisar(id);
}

/** Para a gravação da câmera (pelo usuário, pelo limite de tempo ou por falha do vídeo). */
async function finalizar(cameraId, paradoPor, motivo) {
  const a = ativas.get(cameraId);
  if (!a) return null;
  ativas.delete(cameraId);
  clearTimeout(a.timer);
  a.req.destroy();
  await new Promise((ok) => (a.out.writableFinished ? ok() : a.out.end(ok)));

  const part = `${a.abs}.part`;
  const fim = new Date();
  const duracao = Math.max(0, Math.round((fim - a.inicio) / 1000));
  const bytes = fs.existsSync(part) ? fs.statSync(part).size : 0;

  if (bytes < MIN_BYTES) {
    fs.rmSync(part, { force: true });
    const msg = `Nenhum vídeo recebido da câmera${motivo ? ` (${motivo})` : ''}.`;
    await q("UPDATE gravacoes SET status='erro', fim=?, duracao_s=?, tamanho=0, erro=?, parado_por=? WHERE id=?", [fim, duracao, msg.slice(0, 300), paradoPor, a.id]);
    console.warn(`[gravação #${a.id}] ${msg}`);
    return avisar(a.id);
  }

  let obs = null;
  if (await ffmpegDisponivel()) {
    try { await remux(part, a.abs); fs.rmSync(part, { force: true }); } catch (e) { fs.renameSync(part, a.abs); obs = `MP4 não finalizado (${e.message})`; }
  } else {
    fs.renameSync(part, a.abs);
  }
  const tam = fs.statSync(a.abs).size;
  const parou = paradoPor || 'sistema';
  const nota = [motivo, obs].filter(Boolean).join(' · ') || null; // por que parou sozinha (limite, vídeo caiu) / aviso do ffmpeg
  await q("UPDATE gravacoes SET status='concluida', fim=?, duracao_s=?, tamanho=?, parado_por=?, erro=? WHERE id=?", [fim, duracao, tam, parou, nota, a.id]);
  console.log(`[gravação #${a.id}] concluída: ${duracao}s, ${(tam / 1048576).toFixed(1)} MB (${parou || '?'})`);
  return avisar(a.id);
}

export async function pararGravacao(id, user) {
  const g = await one('SELECT camera_id, status FROM gravacoes WHERE id=?', [id]);
  if (!g) throw erro('Gravação não encontrada.', 404);
  if (!ativas.has(g.camera_id) || ativas.get(g.camera_id).id !== Number(id)) return linhaGravacao(id);
  return finalizar(g.camera_id, user?.usuario || 'usuário', null);
}

export async function excluirGravacao(id) {
  const g = await one('SELECT * FROM gravacoes WHERE id=?', [id]);
  if (!g) throw erro('Gravação não encontrada.', 404);
  if (ativas.get(g.camera_id)?.id === g.id) await finalizar(g.camera_id, 'exclusão', null);
  if (g.arquivo) {
    const abs = path.join(config.storageDir, g.arquivo);
    fs.rmSync(abs, { force: true });
    fs.rmSync(`${abs}.part`, { force: true });
  }
  await q('DELETE FROM gravacoes WHERE id=?', [id]);
  broadcast('gravacao', { gravacao: { id: g.id, camera_id: g.camera_id, excluida: true } });
}

/** Ao subir o servidor: gravações que estavam em andamento viram arquivo (o que chegou até a queda). */
export async function recuperarGravacoes() {
  const rows = await q("SELECT * FROM gravacoes WHERE status='gravando'");
  for (const g of rows) {
    const abs = g.arquivo ? path.join(config.storageDir, g.arquivo) : null;
    const part = abs ? `${abs}.part` : null;
    if (part && fs.existsSync(part) && fs.statSync(part).size >= MIN_BYTES) {
      fs.renameSync(part, abs);
      await q("UPDATE gravacoes SET status='concluida', fim=COALESCE(fim, NOW()), tamanho=?, parado_por='servidor', erro='Interrompida: o servidor reiniciou durante a gravação' WHERE id=?", [fs.statSync(abs).size, g.id]);
    } else {
      if (part) fs.rmSync(part, { force: true });
      await q("UPDATE gravacoes SET status='erro', fim=COALESCE(fim, NOW()), erro='Interrompida: o servidor reiniciou durante a gravação' WHERE id=?", [g.id]);
    }
  }
  if (rows.length) console.log(`[gravações] ${rows.length} gravação(ões) interrompida(s) pelo reinício foram fechadas`);
}

/** Apaga gravações mais antigas que GRAVACAO_RETENCAO_DIAS (arquivo e registro). */
async function limpar() {
  const velhas = await q('SELECT id, arquivo FROM gravacoes WHERE status<>\'gravando\' AND inicio < DATE_SUB(NOW(), INTERVAL ? DAY)', [config.gravacaoRetencaoDias]);
  for (const g of velhas) {
    if (g.arquivo) fs.rmSync(path.join(config.storageDir, g.arquivo), { force: true });
    await q('DELETE FROM gravacoes WHERE id=?', [g.id]);
  }
  if (velhas.length) console.log(`[gravações] ${velhas.length} gravação(ões) com mais de ${config.gravacaoRetencaoDias} dias apagada(s)`);
}

export function iniciarGravacoes() {
  recuperarGravacoes().catch((e) => console.error('[gravações] recuperação:', e.message));
  const roda = () => limpar().catch((e) => console.error('[gravações] limpeza:', e.message));
  setTimeout(roda, 60000);
  setInterval(roda, 6 * 3600000);
}
