// Armazenamento e backup (tela Sistema → Armazenamento e backup, só administrador).
//
// Ocupação: tamanho das fotos (storage/AAAA/MM/DD) e dos vídeos (storage/clipes/AAAA-MM/DD) por dia e por mês,
// registros por mês e a projeção de quando o disco chega a 70% e 80% (pelo ritmo dos últimos 7 dias).
//
// Backup por mês: um pacote em storage/backups/<id>/ com
//   registros_AAAA-MM.jsonl.gz   os registros do mês (eventos, fotos, histórico, enquadramentos, lotes), para restaurar
//   fotos_AAAA-MM.tar            as fotos do mês
//   videos_AAAA-MM.tar           os vídeos (clipes) do mês, opcional
//   manifest.json                o que tem, tamanhos, sha256, situação (baixado, mês apagado, restaurado)
// Fluxo: gerar → baixar (navegador ou scp) → apagar o mês do servidor → remover o pacote do servidor.
// Restaurar: pacote ainda no servidor ou copiado de volta para /tmp/sv-restaurar/<id>/ (scp).
// Os registros voltam com o mesmo número; o que já existe não é tocado. Nada volta para a fila da PRF.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import mysql from 'mysql2/promise';
import { q } from '../db.js';
import { config } from '../config.js';

const ST = () => path.resolve(config.storageDir);
const DIR = () => path.join(ST(), 'backups');
export const EXTERNO = '/tmp/sv-restaurar'; // pacotes trazidos de volta pelo scp
const MES_RX = /^\d{4}-\d{2}$/;
const erro = (status, m) => Object.assign(new Error(m), { status });
const mesAtual = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

// ------------------------------------------------------------------ ocupação
const cacheDia = new Map(); // pasta de um dia → { bytes, em }
async function tamanho(dir) {
  let total = 0;
  const pilha = [dir];
  while (pilha.length) {
    const d = pilha.pop();
    let itens; try { itens = await fs.promises.readdir(d, { withFileTypes: true }); } catch { continue; }
    for (const e of itens) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) pilha.push(p);
      else if (e.isFile()) { try { total += (await fs.promises.stat(p)).size; } catch { /* sumiu */ } }
    }
  }
  return total;
}
const lista = async (d, rx) => { try { return (await fs.promises.readdir(d)).filter((n) => rx.test(n)).sort(); } catch { return []; } };

/** { 'AAAA-MM-DD': { fotos, videos } } — dias antigos ficam em cache; os 3 últimos são medidos de novo. */
async function porDia() {
  const st = ST(), out = {};
  const recente = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
  const medir = async (dir, dia, campo) => {
    const c = cacheDia.get(dir);
    const bytes = c && dia < recente ? c.bytes : await tamanho(dir);
    cacheDia.set(dir, { bytes });
    (out[dia] ||= { fotos: 0, videos: 0 })[campo] += bytes;
  };
  for (const a of await lista(st, /^\d{4}$/)) for (const m of await lista(path.join(st, a), /^\d{2}$/)) for (const d of await lista(path.join(st, a, m), /^\d{2}$/)) {
    await medir(path.join(st, a, m, d), `${a}-${m}-${d}`, 'fotos');
  }
  for (const am of await lista(path.join(st, 'clipes'), MES_RX)) for (const d of await lista(path.join(st, 'clipes', am), /^\d{2}$/)) {
    await medir(path.join(st, 'clipes', am, d), `${am}-${d}`, 'videos');
  }
  return out;
}

let ocup = { em: 0, valor: null, rodando: null };
export async function ocupacao({ forcar = false } = {}) {
  if (!forcar && ocup.valor && Date.now() - ocup.em < 5 * 60000) return { ...ocup.valor, backups: await listarBackups() };
  if (!ocup.rodando) {
    ocup.rodando = (async () => {
      const f = await fs.promises.statfs(ST());
      const disco = { total: f.blocks * f.bsize, livre: f.bavail * f.bsize };
      disco.usado = disco.total - disco.livre;
      const dias = await porDia();
      const regs = await q(`SELECT DATE_FORMAT(e.ocorrido_em,'%Y-%m') mes, COUNT(*) registros, SUM(a.infracao=1) infracoes,
          SUM(a.infracao=1 AND (e.triagem='aprovado' OR (e.triagem='na' AND e.status_validacao='validado'))) aprovados,
          SUM(a.infracao=1 AND (e.triagem='descartado' OR e.status_validacao='descartado')) descartados,
          SUM(a.infracao=1 AND e.triagem IN ('fila','analise','pendente','validado','revisao')) em_triagem,
          SUM(a.infracao=1 AND e.triagem IN ('pendente','fila') AND e.ocorrido_em < NOW() - INTERVAL ${Number(config.triagemPrazoDias) || 25} DAY) vencidos,
          SUM(e.clipe IS NOT NULL) com_video
        FROM eventos e LEFT JOIN analiticos a ON a.chave=e.chave GROUP BY 1 ORDER BY 1`);
      const regDia = await q(`SELECT DATE_FORMAT(ocorrido_em,'%Y-%m-%d') dia, COUNT(*) n FROM eventos WHERE ocorrido_em >= CURDATE() - INTERVAL 45 DAY GROUP BY 1`);
      const meses = new Map();
      const M = (m) => meses.get(m) || meses.set(m, { mes: m, registros: 0, infracoes: 0, aprovados: 0, descartados: 0, em_triagem: 0, vencidos: 0, com_video: 0, fotos: 0, videos: 0 }).get(m);
      for (const r of regs) Object.assign(M(r.mes), { registros: +r.registros, infracoes: +r.infracoes || 0, aprovados: +r.aprovados || 0, descartados: +r.descartados || 0, em_triagem: +r.em_triagem || 0, vencidos: +r.vencidos || 0, com_video: +r.com_video || 0 });
      for (const [dia, v] of Object.entries(dias)) { const m = M(dia.slice(0, 7)); m.fotos += v.fotos; m.videos += v.videos; }
      // últimos 30 dias (gráfico) e ritmo dos 7 dias completos mais recentes
      const hoje = new Date();
      const serie = [];
      for (let i = 29; i >= 0; i--) {
        const d = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - i);
        const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        serie.push({ dia: k, fotos: dias[k]?.fotos || 0, videos: dias[k]?.videos || 0, registros: +(regDia.find((x) => x.dia === k)?.n || 0) });
      }
      const ult7 = serie.slice(-8, -1); // sem hoje (incompleto)
      const ritmo = ult7.length ? ult7.reduce((s, d) => s + d.fotos + d.videos, 0) / ult7.length : 0;
      const ate = (pct) => { const falta = disco.total * pct - disco.usado; return falta <= 0 ? 0 : ritmo > 0 ? Math.floor(falta / ritmo) : null; };
      const valor = {
        disco, ritmo_dia: Math.round(ritmo), dias_ate_70: ate(0.7), dias_ate_80: ate(0.8),
        meses: [...meses.values()].sort((a, b) => a.mes.localeCompare(b.mes)), dias: serie, mes_atual: mesAtual(), medido_em: Date.now(),
      };
      ocup = { em: Date.now(), valor, rodando: null };
      return valor;
    })().catch((e) => { ocup.rodando = null; throw e; });
  }
  const v = await ocup.rodando;
  return { ...v, backups: await listarBackups() };
}

// ------------------------------------------------------------------ pacotes
const lerManifest = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch { return null; } };
function gravarManifest(dir, m) { fs.writeFileSync(path.join(dir, 'manifest.json.tmp'), JSON.stringify(m, null, 2)); fs.renameSync(path.join(dir, 'manifest.json.tmp'), path.join(dir, 'manifest.json')); }
const dirDe = (id) => {
  if (!/^bk_[\w-]+$/.test(id)) throw erro(400, 'Pacote inválido.');
  for (const base of [DIR(), EXTERNO]) { const d = path.join(base, id); if (fs.existsSync(path.join(d, 'manifest.json'))) return d; }
  throw erro(404, 'Pacote não encontrado.');
};

export async function listarBackups() {
  const out = [];
  for (const [base, externo] of [[DIR(), false], [EXTERNO, true]]) {
    for (const id of await lista(base, /^bk_/)) {
      const d = path.join(base, id), m = lerManifest(d);
      if (!m) continue;
      const arquivos = (m.arquivos || []).map((a) => ({ ...a, no_servidor: fs.existsSync(path.join(d, a.nome)) }));
      out.push({ ...m, arquivos, externo, pasta: d, em_andamento: job?.id === id ? job.etapa : null, progresso: job?.id === id ? job.progresso : null });
    }
  }
  return out.sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)));
}

// um trabalho de cada vez (gerar ou restaurar): disco e banco agradecem
let job = null;
export const trabalho = () => job && { id: job.id, tipo: job.tipo, etapa: job.etapa, progresso: job.progresso };

function sha256(arq) {
  return new Promise((ok, falha) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(arq).on('data', (b) => h.update(b)).on('error', falha).on('end', () => ok(h.digest('hex')));
  });
}
function rodar(cmd, args, opts = {}) {
  return new Promise((ok, falha) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'], ...opts });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-500); });
    p.on('error', falha);
    p.on('exit', (c) => (c === 0 || (cmd === 'tar' && c === 1) ? ok() : falha(new Error(`${cmd}: ${err.trim() || `código ${c}`}`)))); // tar 1 = arquivo mudou durante a cópia
  });
}

/** Linhas de um mês: eventos + filhos, em JSON Lines, compactado. Datas como texto (não depende de fuso). */
async function exportarRegistros(mes, arq, avancar) {
  const db = await mysql.createConnection({ ...config.db, dateStrings: true });
  const gz = zlib.createGzip({ level: 6 });
  const out = fs.createWriteStream(arq);
  gz.pipe(out);
  const escrever = (o) => (gz.write(`${JSON.stringify(o)}\n`) ? null : new Promise((r) => gz.once('drain', r)));
  let n = 0, ultimo = 0;
  const lotes = new Set();
  try {
    const ini = `${mes}-01 00:00:00`;
    const [a, m] = mes.split('-').map(Number);
    const fim = `${m === 12 ? a + 1 : a}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01 00:00:00`;
    for (;;) {
      const [evs] = await db.query('SELECT * FROM eventos WHERE ocorrido_em >= ? AND ocorrido_em < ? AND id > ? ORDER BY id LIMIT 1000', [ini, fim, ultimo]);
      if (!evs.length) break;
      const ids = evs.map((e) => e.id);
      const [imgs] = await db.query('SELECT * FROM evento_imagens WHERE evento_id IN (?)', [ids]);
      const [logs] = await db.query('SELECT * FROM evento_log WHERE evento_id IN (?)', [ids]);
      const [enqs] = await db.query('SELECT * FROM evento_enquadramentos WHERE evento_id IN (?)', [ids]);
      for (const e of evs) { await escrever({ t: 'eventos', r: e }); if (e.lote_id) lotes.add(e.lote_id); }
      for (const r of imgs) await escrever({ t: 'evento_imagens', r });
      for (const r of logs) await escrever({ t: 'evento_log', r });
      for (const r of enqs) await escrever({ t: 'evento_enquadramentos', r });
      n += evs.length; ultimo = evs[evs.length - 1].id;
      avancar(n);
    }
    if (lotes.size) { const [ls] = await db.query('SELECT * FROM lotes WHERE id IN (?)', [[...lotes]]); for (const r of ls) await escrever({ t: 'lotes', r }); }
  } finally { await db.end(); }
  await new Promise((ok, falha) => { out.on('finish', ok); out.on('error', falha); gz.end(); });
  return n;
}

export async function gerarBackup({ meses, video = true }, user) {
  if (job) throw erro(409, `Já há um trabalho em andamento (${job.tipo}). Espere terminar.`);
  meses = [...new Set((meses || []).filter((m) => MES_RX.test(m)))].sort();
  if (!meses.length) throw erro(400, 'Escolha ao menos um mês.');
  const st = ST();
  const itens = [];
  for (const m of meses) {
    const [a, mm] = m.split('-');
    if (fs.existsSync(path.join(st, a, mm))) itens.push({ nome: `fotos_${m}.tar`, origem: path.posix.join(a, mm), mes: m, tipo: 'fotos' });
    if (video && fs.existsSync(path.join(st, 'clipes', m))) itens.push({ nome: `videos_${m}.tar`, origem: path.posix.join('clipes', m), mes: m, tipo: 'videos' });
  }
  let previsto = 0;
  for (const it of itens) { it.previsto = await tamanho(path.join(st, it.origem)); previsto += it.previsto; }
  fs.mkdirSync(DIR(), { recursive: true });
  const f = await fs.promises.statfs(DIR());
  const livre = f.bavail * f.bsize;
  if (livre < previsto * 1.05 + 2 * 1024 ** 3) {
    throw erro(507, `Sem espaço para gerar: precisa de ~${(previsto / 1024 ** 3).toFixed(1)} GB e há ${(livre / 1024 ** 3).toFixed(1)} GB livres. Faça um mês por vez ou sem vídeo.`);
  }
  const agora = new Date();
  const id = `bk_${agora.toISOString().slice(0, 19).replace(/[-:T]/g, '').replace(/^(\d{8})/, '$1_')}`;
  const dir = path.join(DIR(), id);
  fs.mkdirSync(dir);
  const man = { id, versao: 1, criado_em: agora.toISOString(), criado_por: user?.usuario || 'sistema', meses, video: !!video, status: 'gerando',
    previsto_bytes: previsto, registros: {}, arquivos: [], historico: [{ em: agora.toISOString(), por: user?.usuario || 'sistema', acao: 'Backup iniciado', detalhe: `${meses.join(', ')}${video ? '' : ' · sem vídeo'}` }] };
  gravarManifest(dir, man);
  job = { id, tipo: 'gerar', etapa: 'Preparando', progresso: 0 };
  (async () => {
    let feito = 0;
    try {
      for (const m of meses) {
        job.etapa = `Registros de ${m}`;
        const nome = `registros_${m}.jsonl.gz`;
        man.registros[m] = await exportarRegistros(m, path.join(dir, nome), (n) => { job.etapa = `Registros de ${m}: ${n}`; });
        man.arquivos.push({ nome, mes: m, tipo: 'registros', bytes: fs.statSync(path.join(dir, nome)).size });
        gravarManifest(dir, man);
      }
      for (const it of itens) {
        job.etapa = `Copiando ${it.nome}`;
        const destino = path.join(dir, it.nome);
        const t = setInterval(() => { try { job.progresso = Math.min(99, Math.round(((feito + fs.statSync(destino).size) / Math.max(1, previsto)) * 100)); } catch { /* ainda não criou */ } }, 1000);
        try { await rodar('tar', ['-cf', destino, '-C', st, it.origem]); } finally { clearInterval(t); }
        feito += it.previsto;
        man.arquivos.push({ nome: it.nome, mes: it.mes, tipo: it.tipo, bytes: fs.statSync(destino).size });
        gravarManifest(dir, man);
      }
      for (const a of man.arquivos) { job.etapa = `Conferindo ${a.nome}`; a.sha256 = await sha256(path.join(dir, a.nome)); }
      fs.writeFileSync(path.join(dir, 'sha256.txt'), man.arquivos.map((a) => `${a.sha256}  ${a.nome}`).join('\n') + '\n');
      man.status = 'pronto';
      man.bytes = man.arquivos.reduce((s, a) => s + a.bytes, 0);
      man.historico.push({ em: new Date().toISOString(), por: 'sistema', acao: 'Backup pronto', detalhe: `${Object.values(man.registros).reduce((s, n) => s + n, 0)} registros · ${(man.bytes / 1024 ** 3).toFixed(2)} GB` });
      console.log(`[backup] ${id} pronto (${meses.join(', ')})`);
    } catch (e) {
      man.status = 'erro'; man.erro = e.message;
      man.historico.push({ em: new Date().toISOString(), por: 'sistema', acao: 'Falha no backup', detalhe: e.message });
      console.error(`[backup] ${id}:`, e.message);
    } finally {
      gravarManifest(dir, man);
      job = null; ocup.em = 0;
    }
  })();
  return { id };
}

/** Marca um arquivo como baixado (download completo pela tela, ou o administrador informa que baixou pelo scp). */
export function marcarBaixado(id, nome, por) {
  const dir = dirDe(id), m = lerManifest(dir);
  const alvo = (m.arquivos || []).filter((a) => !nome || a.nome === nome);
  if (!alvo.length) throw erro(404, 'Arquivo não encontrado no pacote.');
  const em = new Date().toISOString();
  for (const a of alvo) if (!a.baixado_em) { a.baixado_em = em; a.baixado_por = por; }
  m.historico.push({ em, por, acao: nome ? 'Arquivo baixado' : 'Marcado como baixado', detalhe: nome || 'todos os arquivos' });
  gravarManifest(dir, m);
  return m;
}
export function arquivoParaBaixar(id, nome) {
  const dir = dirDe(id), m = lerManifest(dir);
  const a = (m.arquivos || []).find((x) => x.nome === nome) || (nome === 'sha256.txt' ? { nome } : null);
  const arq = a && path.join(dir, a.nome);
  if (!arq || !fs.existsSync(arq)) throw erro(404, 'Arquivo não está mais no servidor.');
  return arq;
}

/** Tira do servidor os registros do mês que já estão num pacote baixado. Nunca o que está em triagem ou indo para a PRF. */
export async function apagarMes(mes, confirmacao, user, { vencidos = false } = {}) {
  if (!MES_RX.test(mes)) throw erro(400, 'Mês inválido.');
  if (confirmacao !== mes) throw erro(400, `Para confirmar, digite ${mes}.`);
  if (mes >= mesAtual()) throw erro(409, 'Só dá para apagar meses que já terminaram.');
  if (job) throw erro(409, 'Há um trabalho em andamento. Espere terminar.');
  const pacotes = (await listarBackups()).filter((b) => b.status === 'pronto' && b.meses.includes(mes));
  const ok = pacotes.find((b) => b.arquivos.filter((a) => a.mes === mes).every((a) => a.baixado_em));
  if (!ok) throw erro(409, `Antes de apagar, baixe o backup de ${mes} (todos os arquivos do mês) ou marque como baixado.`);
  job = { id: null, tipo: 'apagar', etapa: `Apagando ${mes}`, progresso: 0 };
  try {
    const [a, m] = mes.split('-').map(Number);
    const ini = `${mes}-01`, fim = `${m === 12 ? a + 1 : a}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`;
    // fica no servidor: em triagem, aguardando ir para a PRF, ou num lote ainda aberto
    const prazo = Number(config.triagemPrazoDias) || 25;
    const PODE = `(triagem NOT IN ('fila','analise','pendente','validado','revisao')
        ${vencidos ? `OR (triagem IN ('fila','pendente') AND ocorrido_em < NOW() - INTERVAL ${prazo} DAY)` : ''})
      AND NOT (status_prf IN ('fila','aguardando') AND triagem IN ('aprovado','descartado'))
      AND (lote_id IS NULL OR lote_id NOT IN (SELECT id FROM lotes WHERE status='aberto'))`;
    const elegivel = `ocorrido_em >= ? AND ocorrido_em < ? AND ${PODE}`;
    const [mant] = await q(`SELECT COUNT(*) n FROM eventos WHERE ocorrido_em >= ? AND ocorrido_em < ? AND NOT (${PODE})`, [ini, fim]);
    let apagados = 0, bytes = 0;
    for (;;) {
      const evs = await q(`SELECT id, clipe FROM eventos WHERE ${elegivel} ORDER BY id LIMIT 500`, [ini, fim]);
      if (!evs.length) break;
      const ids = evs.map((e) => e.id);
      const imgs = await q(`SELECT DISTINCT caminho FROM evento_imagens WHERE evento_id IN (${ids.map(() => '?').join(',')})`, ids);
      await q(`DELETE FROM eventos WHERE id IN (${ids.map(() => '?').join(',')})`, ids); // fotos, histórico e enquadramentos saem em cascata
      // a mesma foto pode servir a outro registro (prova da velocidade média): só apaga o arquivo se ninguém mais usa
      const cams = imgs.map((i) => i.caminho);
      const usadas = new Set();
      for (let i = 0; i < cams.length; i += 500) {
        const parte = cams.slice(i, i + 500);
        (await q(`SELECT DISTINCT caminho FROM evento_imagens WHERE caminho IN (${parte.map(() => '?').join(',')})`, parte)).forEach((r) => usadas.add(r.caminho));
      }
      for (const rel of [...cams.filter((c) => !usadas.has(c)), ...evs.map((e) => e.clipe).filter(Boolean)]) {
        const abs = path.resolve(ST(), rel);
        if (!abs.startsWith(ST() + path.sep)) continue;
        try { bytes += fs.statSync(abs).size; fs.rmSync(abs); } catch { /* já não estava */ }
      }
      apagados += ids.length;
      job.etapa = `Apagando ${mes}: ${apagados}`;
    }
    await q(`DELETE FROM lotes WHERE dia >= ? AND dia < ? AND status<>'aberto' AND NOT EXISTS (SELECT 1 FROM eventos e WHERE e.lote_id=lotes.id)`, [ini, fim]);
    // pastas vazias que sobraram
    const limpar = (d) => { try { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) limpar(p); } if (!fs.readdirSync(d).length) fs.rmdirSync(d); } catch { /* ok */ } };
    limpar(path.join(ST(), String(a), String(m).padStart(2, '0'))); limpar(path.join(ST(), 'clipes', mes));
    const em = new Date().toISOString();
    const det = `${apagados} registros apagados · ${(bytes / 1024 ** 3).toFixed(2)} GB liberados${Number(mant.n) ? ` · ${mant.n} mantidos (em triagem ou indo para a PRF)` : ''}${vencidos ? ' · incluídos os em triagem com prazo vencido' : ''}`;
    for (const p of pacotes) {
      const d = dirDe(p.id), man = lerManifest(d);
      (man.apagados ||= {})[mes] = { em, por: user.usuario, registros: apagados, bytes };
      man.historico.push({ em, por: user.usuario, acao: `Mês ${mes} apagado do servidor`, detalhe: det });
      gravarManifest(d, man);
    }
    console.warn(`[backup] ${user.usuario} apagou ${mes} do servidor: ${det}`);
    return { mes, apagados, mantidos: Number(mant.n), bytes };
  } finally { job = null; ocup.em = 0; cacheDia.clear(); }
}

/** Apaga os arquivos do pacote do servidor (fica só o manifesto, como histórico). Só depois de baixado. */
export function removerArquivos(id, user) {
  const dir = dirDe(id), m = lerManifest(dir);
  if (job?.id === id) throw erro(409, 'O pacote está em uso agora.');
  if (m.status === 'pronto' && !(m.arquivos || []).every((a) => a.baixado_em)) throw erro(409, 'Baixe o pacote (ou marque como baixado) antes de removê-lo do servidor.');
  let bytes = 0;
  for (const n of fs.readdirSync(dir)) if (n !== 'manifest.json') { try { bytes += fs.statSync(path.join(dir, n)).size; } catch { /* ok */ } fs.rmSync(path.join(dir, n), { force: true, recursive: true }); }
  m.historico.push({ em: new Date().toISOString(), por: user.usuario, acao: 'Arquivos removidos do servidor', detalhe: `${(bytes / 1024 ** 3).toFixed(2)} GB liberados · o pacote baixado continua valendo` });
  gravarManifest(dir, m);
  ocup.em = 0;
  return { bytes };
}

/** Restaura um mês de um pacote (no servidor ou em /tmp/sv-restaurar). O que já existe fica como está. */
export async function restaurar(id, mes, user) {
  if (job) throw erro(409, `Já há um trabalho em andamento (${job.tipo}). Espere terminar.`);
  const dir = dirDe(id), m = lerManifest(dir);
  if (!m.meses?.includes(mes)) throw erro(400, 'Este pacote não tem esse mês.');
  const arqs = (m.arquivos || []).filter((a) => a.mes === mes);
  const reg = arqs.find((a) => a.tipo === 'registros');
  if (!reg || !fs.existsSync(path.join(dir, reg.nome))) throw erro(409, `O arquivo ${reg?.nome || `registros_${mes}.jsonl.gz`} não está no servidor. Copie o pacote de volta (veja "Restaurar um pacote do seu computador").`);
  const tars = arqs.filter((a) => a.tipo !== 'registros' && fs.existsSync(path.join(dir, a.nome)));
  job = { id, tipo: 'restaurar', etapa: 'Conferindo o pacote', progresso: 0 };
  (async () => {
    const em = new Date().toISOString();
    try {
      for (const a of [reg, ...tars]) {
        if (!a.sha256) continue;
        job.etapa = `Conferindo ${a.nome}`;
        if (await sha256(path.join(dir, a.nome)) !== a.sha256) throw new Error(`${a.nome} está diferente do original (sha256). Copie de novo.`);
      }
      for (const a of tars) { job.etapa = `Extraindo ${a.nome}`; await rodar('tar', ['-xf', path.join(dir, a.nome), '-C', ST(), '--skip-old-files']); }
      job.etapa = 'Gravando os registros';
      const cols = {};
      for (const t of ['eventos', 'evento_imagens', 'evento_log', 'evento_enquadramentos', 'lotes']) cols[t] = new Set((await q(`SHOW COLUMNS FROM \`${t}\``)).map((c) => c.Field));
      const db = await mysql.createConnection({ ...config.db, dateStrings: true });
      const novos = [];
      let lidos = 0, ignorados = 0, voltaram = new Set();
      const ordem = { lotes: 0, eventos: 1, evento_imagens: 2, evento_log: 2, evento_enquadramentos: 2 };
      const buf = { lotes: [], eventos: [], evento_imagens: [], evento_log: [], evento_enquadramentos: [] };
      const inserir = async (t) => {
        const linhas = buf[t]; buf[t] = [];
        if (!linhas.length) return;
        const ks = Object.keys(linhas[0]).filter((k) => cols[t].has(k));
        const vals = linhas.map((r) => ks.map((k) => (r[k] !== null && typeof r[k] === 'object' && !Buffer.isBuffer(r[k]) ? JSON.stringify(r[k]) : r[k])));
        const [res] = await db.query(`INSERT IGNORE INTO \`${t}\` (${ks.map((k) => `\`${k}\``).join(',')}) VALUES ?`, [vals]);
        if (t === 'eventos') ignorados += linhas.length - res.affectedRows;
      };
      try {
        await db.query('SET FOREIGN_KEY_CHECKS=1');
        // duas passadas: pais (lotes, eventos) antes dos filhos
        for (const fase of [0, 1, 2]) {
          const rl = readline.createInterface({ input: fs.createReadStream(path.join(dir, reg.nome)).pipe(zlib.createGunzip()), crlfDelay: Infinity });
          for await (const linha of rl) {
            if (!linha) continue;
            const o = JSON.parse(linha);
            if (ordem[o.t] !== fase) continue;
            if (o.t === 'eventos') {
              const [[ja]] = await db.query('SELECT 1 x FROM eventos WHERE id=?', [o.r.id]);
              if (!ja) novos.push(o.r.id);
              lidos++;
              if (lidos % 500 === 0) job.etapa = `Gravando os registros: ${lidos}`;
            }
            if (fase === 2 && !voltaram.has(o.r.evento_id)) continue; // filhos só dos registros que voltaram
            buf[o.t].push(o.r);
            if (buf[o.t].length >= 500) await inserir(o.t);
          }
          for (const t of Object.keys(buf)) await inserir(t);
          if (fase === 1) voltaram = new Set(novos);
        }
        for (let i = 0; i < novos.length; i += 500) {
          const parte = novos.slice(i, i + 500);
          await db.query('INSERT INTO evento_log (evento_id, usuario_txt, acao, detalhe) VALUES ?', [parte.map((e) => [e, user.usuario, 'Restaurado do backup', `Pacote ${id}`])]);
        }
      } finally { await db.end(); }
      const det = `${novos.length} registros restaurados${ignorados ? ` · ${ignorados} já estavam no servidor` : ''}`;
      m.historico.push({ em, por: user.usuario, acao: `Mês ${mes} restaurado`, detalhe: det });
      (m.restaurados ||= {})[mes] = { em, por: user.usuario, registros: novos.length };
      console.log(`[backup] ${user.usuario} restaurou ${mes} de ${id}: ${det}`);
    } catch (e) {
      m.historico.push({ em, por: user.usuario, acao: `Falha ao restaurar ${mes}`, detalhe: e.message });
      console.error(`[backup] restaurar ${id} ${mes}:`, e.message);
    } finally {
      try { gravarManifest(dir, m); } catch { /* pasta externa sem permissão de escrita: segue */ }
      job = null; ocup.em = 0; cacheDia.clear();
    }
  })();
  return { id, mes };
}
