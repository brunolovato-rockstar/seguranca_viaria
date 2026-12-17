// API de integração com a PRF (v1): a PRF consulta por GET os registros de infração já decididos na triagem,
// os aprovados E os descartados (situacao), que saem em lotes diários por tipo de infração.
// Por padrão vão só os dados (sem fotos e vídeo): config prfMidia, em Sistema → Configurações → Integração PRF (API).
// Acesso por token próprio (não é login de usuário): Authorization: Bearer <token>, gerado em Sistema → Integração PRF.
// Dicionário de dados: docs/Dicionario_Integracao_PRF_v1.5.pdf
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { q, one } from '../db.js';
import { config } from '../config.js';
import { conferirColeta } from '../services/triagem.js';
import { fotoComTarjas } from '../services/tarjas.js';
import { dosRegistros } from '../services/enquadramento.js';

export const prfRouter = express.Router();
const VERSAO = '1.5'; // 1.5: descartados também (situacao, descarte), mídia opcional (prfMidia), /lotes?situacao= e confirmação de recebimento do lote · 1.4: enquadramentos e registros_juntados · 1.3: lote (triagem) e revisado_por em cada registro; consulta de lotes

export const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

// ---------- formatos ----------
const TZ_MS = 3 * 3600 * 1000; // Brasília, -03:00 (sem horário de verão)
function iso(d, ms = false) {
  if (!d) return null;
  const s = new Date(new Date(d).getTime() - TZ_MS).toISOString();
  return (ms ? s.slice(0, 23) : s.slice(0, 19)) + '-03:00';
}
const TIPOS = { 'passenger car': 'Passeio', passengercar: 'Passeio', car: 'Passeio', motorcycle: 'Motocicleta', motorbike: 'Motocicleta', truck: 'Caminhão',
  'large truck': 'Caminhão', bus: 'Ônibus', 'pickup': 'Caminhonete', 'pickup truck': 'Caminhonete', suv: 'SUV', van: 'Van', 'non-motor': 'Não motorizado' };
const CORES = { white: 'Branco', black: 'Preto', silver: 'Prata', gray: 'Cinza', grey: 'Cinza', red: 'Vermelho', blue: 'Azul', green: 'Verde', yellow: 'Amarelo',
  brown: 'Marrom', orange: 'Laranja', purple: 'Roxo', pink: 'Rosa', gold: 'Dourado', beige: 'Bege' };
const traduz = (mapa, v) => (v == null || v === '' ? null : mapa[String(v).trim().toLowerCase()] || v);
const num = (v) => (v == null ? null : Number(v));
const diaStr = (d) => { if (!d) return null; const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

// ---------- autenticação por token ----------
async function exigeToken(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!token) { res.set('WWW-Authenticate', 'Bearer'); return res.status(401).json({ erro: 'Envie o token no cabeçalho Authorization: Bearer <token>.' }); }
  const t = await one('SELECT id, nome FROM api_tokens WHERE token_hash=? AND revogado_em IS NULL', [hashToken(token)]);
  if (!t) { res.set('WWW-Authenticate', 'Bearer error="invalid_token"'); return res.status(401).json({ erro: 'Token inválido ou revogado.' }); }
  req.apiToken = t;
  req.t0 = Date.now();
  q('UPDATE api_tokens SET ultimo_uso=NOW(), ultimo_ip=?, consultas=consultas+1 WHERE id=?', [req.ip, t.id]).catch(() => {});
  return next();
}
function registrar(req, qtd, status = 200) {
  q('INSERT INTO api_log (token_id, ip, rota, qtd, status, ms) VALUES (?,?,?,?,?,?)',
    [req.apiToken?.id || null, req.ip, req.originalUrl.slice(0, 250), qtd, status, Date.now() - (req.t0 || Date.now())]).catch(() => {});
}
const envolve = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { console.error('[api-prf]', e); registrar(req, 0, 500); res.status(500).json({ erro: 'Erro interno. Tente de novo em instantes.' }); }
};

prfRouter.use(exigeToken);

// ---------- consulta ----------
const SELECT = `
  SELECT e.id, e.chave, e.camera_id, a.nome AS analitico_nome, e.ocorrido_em, e.placa, e.placa_ocr, e.tipo_veiculo, e.marca, e.modelo, e.cor_veiculo,
         e.velocidade, e.faixa, e.sentido, e.dados, e.validado_em, e.prf_fila_em, e.status_prf, e.clipe, e.clipe_offset_s,
         c.codigo AS camera, c.rodovia, c.km, c.pista, c.latitude, c.longitude, c.limite_kmh,
         u.usuario AS validado_por, r.usuario AS revisado_por, e.revisado_em, e.lote_id, lt.dia AS lote_dia,
         e.status_validacao, e.descarte_obs, e.juntado_a, dm.nome AS descarte_motivo
    FROM eventos e
    JOIN analiticos a ON a.chave = e.chave AND a.infracao = 1
    LEFT JOIN cameras c ON c.id = e.camera_id
    LEFT JOIN usuarios u ON u.id = e.validado_por
    LEFT JOIN usuarios r ON r.id = e.revisado_por
    LEFT JOIN lotes lt ON lt.id = e.lote_id
    LEFT JOIN descarte_motivos dm ON dm.id = e.descarte_motivo_id
   WHERE e.status_validacao IN ('validado','descartado') AND e.status_prf IN ('fila','enviado') AND e.prf_fila_em IS NOT NULL`;
// fotos e vídeo só de aprovados, e só com a mídia ligada
const COM_MIDIA = "AND e.status_validacao='validado'";

async function montar(req, rows) {
  if (!rows.length) return [];
  const imgs = !config.prfMidia ? [] : await q(`SELECT evento_id, id FROM evento_imagens WHERE evento_id IN (${rows.map(() => '?').join(',')})
                        ORDER BY evento_id, FIELD(tipo,'evento','composta','placa'), id`, rows.map((r) => r.id));
  const porEv = new Map();
  for (const i of imgs) { if (!porEv.has(i.evento_id)) porEv.set(i.evento_id, []); porEv.get(i.evento_id).push(i); }
  const base = `${req.protocol}://${req.get('host')}/api/prf/v1/registros`;
  const aprov = rows.filter((r) => r.status_validacao === 'validado');
  const enqs = aprov.length ? await dosRegistros(aprov) : new Map();
  const junt = await q(`SELECT id, juntado_a FROM eventos WHERE juntado_a IN (${rows.map(() => '?').join(',')})`, rows.map((r) => r.id));
  // quem descartou e quando: o último passo do histórico que levou o registro a "descartado"
  const desc = rows.filter((r) => r.status_validacao === 'descartado');
  const quem = new Map();
  if (desc.length) {
    const ls = await q(`SELECT evento_id, usuario_txt, criado_em FROM evento_log
                         WHERE estado_para='descartado' AND evento_id IN (${desc.map(() => '?').join(',')}) ORDER BY id`, desc.map((r) => r.id));
    for (const l of ls) quem.set(Number(l.evento_id), l); // fica o último
  }
  const midia = !!config.prfMidia;
  return rows.map((r) => {
    let d = r.dados;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch { d = null; } }
    const vm = d?.vel_media;
    const aprovado = r.status_validacao === 'validado';
    const ql = quem.get(Number(r.id));
    const o = {
      id: r.id,
      situacao: aprovado ? 'aprovado' : 'descartado',
      descarte: aprovado ? null : {
        motivo: r.descarte_motivo || null,
        observacao: r.descarte_obs || null,
        juntado_a: r.juntado_a ? Number(r.juntado_a) : null,
        descartado_por: ql?.usuario_txt || null,
        descartado_em: iso(ql?.criado_em),
      },
      analitico: r.chave,
      analitico_nome: r.analitico_nome,
      enquadramentos: aprovado ? enqs.get(Number(r.id)) || [] : [],
      registros_juntados: junt.filter((j) => Number(j.juntado_a) === Number(r.id)).map((j) => Number(j.id)),
      ocorrido_em: iso(r.ocorrido_em),
      placa: r.placa || null,
      placa_corrigida: !!r.placa_ocr,
      placa_ocr: r.placa_ocr && r.placa_ocr !== 'NAO_LIDA' ? r.placa_ocr : null,
      veiculo_tipo: traduz(TIPOS, r.tipo_veiculo),
      veiculo_marca: r.marca || null,
      veiculo_modelo: r.modelo || null,
      veiculo_cor: traduz(CORES, r.cor_veiculo),
      velocidade_kmh: r.velocidade == null ? null : Math.round(Number(r.velocidade)),
      limite_kmh: vm ? num(vm.limite_kmh) : (['velocidade', 'devagar'].includes(r.chave) ? num(r.limite_kmh) : null),
      faixa: r.faixa == null ? null : Number(r.faixa),
      camera: r.camera,
      rodovia: r.rodovia || null,
      km: num(r.km),
      sentido: r.pista || null,
      latitude: num(r.latitude),
      longitude: num(r.longitude),
      velocidade_media: vm ? {
        trecho: vm.trecho_nome,
        distancia_m: num(vm.distancia_m),
        tempo_s: num(vm.tempo_s),
        velocidade_kmh: num(vm.velocidade),
        limite_kmh: num(vm.limite_kmh),
        tolerancia_kmh: num(vm.tolerancia_kmh),
        entrada: { camera: vm.entrada?.camera_codigo, passou_em: iso(vm.entrada?.em) },
        saida: { camera: vm.saida?.camera_codigo, passou_em: iso(vm.saida?.em) },
      } : null,
      validado_por: r.validado_por || null,
      validado_em: iso(r.validado_em),
      revisado_por: r.revisado_por || null,
      revisado_em: iso(r.revisado_em),
      lote: r.lote_id ? { id: r.lote_id, dia: diaStr(r.lote_dia) } : null,
      liberado_em: iso(r.prf_fila_em, true),
      reenvio: !!(r.status_prf === 'fila' && r.jaEntregue),
    };
    if (midia) { // só com "Enviar fotos e vídeo pela API da PRF" ligado; descartados nunca levam mídia
      o.imagens = aprovado ? (porEv.get(r.id) || []).map((_, n) => `${base}/${r.id}/imagens/${n + 1}.jpg`) : [];
      o.video = aprovado && r.clipe ? `${base}/${r.id}/video.mp4` : null;
      o.video_infracao_s = aprovado && r.clipe ? num(r.clipe_offset_s) : null;
    }
    return o;
  });
}

/** Marca como entregue à PRF e registra no histórico do registro. */
async function marcarEntregues(req, rows) {
  const novos = rows.filter((r) => r.status_prf === 'fila').map((r) => r.id);
  if (!novos.length) return;
  await q(`UPDATE eventos SET status_prf='enviado' WHERE status_prf='fila' AND id IN (${novos.map(() => '?').join(',')})`, novos);
  const det = `Coletado pela API (token "${req.apiToken.nome}", IP ${req.ip})`;
  for (const id of novos) await q("INSERT INTO evento_log (evento_id, usuario_txt, acao, detalhe) VALUES (?, 'sistema', 'Entregue à PRF', ?)", [id, det]);
  await conferirColeta(rows.map((r) => r.lote_id)); // lote com tudo entregue vira "coletado"
}

prfRouter.get('/status', (req, res) => {
  registrar(req, 0);
  res.json({ ok: true, versao: VERSAO, servidor_em: iso(new Date(), true), token: req.apiToken.nome, midia: !!config.prfMidia });
});

prfRouter.get('/analiticos', envolve(async (req, res) => {
  const rows = await q('SELECT chave AS codigo, nome FROM analiticos WHERE infracao=1 ORDER BY nome');
  registrar(req, rows.length);
  res.json({ analiticos: rows });
}));

prfRouter.get('/registros', envolve(async (req, res) => {
  let desde = new Date(0);
  if (req.query.desde) {
    const t = Date.parse(String(req.query.desde).replace(' ', '+')); // "+" vira espaço quando não é codificado na URL
    if (Number.isNaN(t)) { registrar(req, 0, 400); return res.status(400).json({ erro: 'desde inválido. Use ISO 8601, ex.: 2026-11-24T00:00:00-03:00' }); }
    desde = new Date(t);
  }
  const limite = Math.min(Math.max(parseInt(req.query.limite, 10) || 100, 1), 500);
  // folga de 2 s: uma validação gravando neste instante não fica para trás do "proximo" desta resposta
  const MADURO = 'AND e.prf_fila_em <= NOW(3) - INTERVAL 2 SECOND';
  let rows = await q(`${SELECT} ${MADURO} AND e.prf_fila_em > ? ORDER BY e.prf_fila_em, e.id LIMIT ?`, [desde, limite]);
  if (rows.length === limite) { // não parte um mesmo instante entre duas páginas
    const ult = rows[rows.length - 1];
    const resto = await q(`${SELECT} ${MADURO} AND e.prf_fila_em = ? AND e.id > ? ORDER BY e.id`, [ult.prf_fila_em, ult.id]);
    rows = rows.concat(resto);
  }
  if (rows.length) {
    const ids = rows.map((r) => r.id);
    const ja = await q(`SELECT DISTINCT evento_id FROM evento_log WHERE acao='Entregue à PRF' AND evento_id IN (${ids.map(() => '?').join(',')})`, ids);
    const s = new Set(ja.map((x) => x.evento_id));
    for (const r of rows) r.jaEntregue = s.has(r.id);
  }
  const registros = await montar(req, rows);
  const proximo = rows.length ? iso(rows[rows.length - 1].prf_fila_em, true) : (req.query.desde ? iso(desde, true) : null);
  const restantes = await one(`SELECT COUNT(*) n FROM (${SELECT} ${MADURO} AND e.prf_fila_em > ?) x`, [rows.length ? rows[rows.length - 1].prf_fila_em : desde]);
  await marcarEntregues(req, rows);
  registrar(req, registros.length);
  res.json({ total: registros.length, proximo, ha_mais: Number(restantes.n) > 0, registros });
}));

// Lotes da triagem (um por tipo de infração e dia): a PRF pode acompanhar o que já foi liberado
// situacao: liberado = ainda há registros a pegar · coletado = tudo entregue, sem confirmação · confirmado = a PRF confirmou que gravou
const SIT_LOTE = { liberado: "l.status='liberado'", coletado: "l.status='coletado' AND l.confirmado_em IS NULL", confirmado: 'l.confirmado_em IS NOT NULL',
  pendente: 'l.confirmado_em IS NULL' };
const sitLote = (l) => (l.confirmado_em ? 'confirmado' : l.status);

prfRouter.get('/lotes', envolve(async (req, res) => {
  const dias = Math.min(90, Math.max(1, parseInt(req.query.dias, 10) || 7));
  const sit = String(req.query.situacao || '');
  if (sit && !SIT_LOTE[sit]) { registrar(req, 0, 400); return res.status(400).json({ erro: 'situacao inválida. Use liberado, coletado, confirmado ou pendente.' }); }
  const rows = await q(`SELECT l.id, l.chave, a.nome analitico_nome, l.dia, l.status, l.fechado_em, l.coletado_em, l.confirmado_em,
      (SELECT COUNT(*) FROM eventos e WHERE e.lote_id=l.id AND e.triagem='aprovado') aprovados,
      (SELECT COUNT(*) FROM eventos e WHERE e.lote_id=l.id AND e.triagem='descartado') descartados,
      (SELECT COUNT(*) FROM eventos e WHERE e.lote_id=l.id AND e.status_prf='enviado') coletados
    FROM lotes l LEFT JOIN analiticos a ON a.chave=l.chave WHERE l.status<>'aberto' AND l.dia >= CURDATE() - INTERVAL ? DAY ${sit ? `AND ${SIT_LOTE[sit]}` : ''}
    ORDER BY l.dia DESC, l.id DESC`, [dias]);
  registrar(req, rows.length);
  res.json({ lotes: rows.map((l) => ({ id: l.id, analitico: l.chave, analitico_nome: l.analitico_nome, dia: diaStr(l.dia), situacao: sitLote(l),
    liberado_em: iso(l.fechado_em), coletado_em: iso(l.coletado_em), confirmado_em: iso(l.confirmado_em),
    registros: Number(l.aprovados) + Number(l.descartados), aprovados: Number(l.aprovados), descartados: Number(l.descartados), coletados: Number(l.coletados) })) });
}));

prfRouter.get('/lotes/:id(\\d+)', envolve(async (req, res) => {
  const rows = await q(`${SELECT} AND e.lote_id = ? ORDER BY e.ocorrido_em, e.id`, [Number(req.params.id)]);
  if (!rows.length) { registrar(req, 0, 404); return res.status(404).json({ erro: 'Lote não encontrado ou ainda não liberado.' }); }
  const registros = await montar(req, rows);
  await marcarEntregues(req, rows);
  registrar(req, registros.length);
  res.json({ id: Number(req.params.id), total: registros.length, registros });
}));

// Confirmação de recebimento (opcional): a PRF avisa que gravou todos os registros do lote. Só depois de tudo entregue.
// Corpo opcional: { "registros": <quantos gravou> } — se vier diferente do total do lote, a confirmação é recusada.
prfRouter.post('/lotes/:id(\\d+)/confirmar', envolve(async (req, res) => {
  const id = Number(req.params.id);
  const l = await one(`SELECT l.id, l.status, l.confirmado_em, l.confirmado_por,
      (SELECT COUNT(*) FROM eventos e WHERE e.lote_id=l.id AND e.triagem IN ('aprovado','descartado')) total,
      (SELECT COUNT(*) FROM eventos e WHERE e.lote_id=l.id AND e.triagem IN ('aprovado','descartado') AND e.status_prf<>'enviado') faltam
    FROM lotes l WHERE l.id=?`, [id]);
  if (!l || l.status === 'aberto') { registrar(req, 0, 404); return res.status(404).json({ erro: 'Lote não encontrado ou ainda não liberado.' }); }
  const total = Number(l.total), faltam = Number(l.faltam);
  if (l.confirmado_em) { registrar(req, 0); return res.json({ id, situacao: 'confirmado', registros: total, confirmado_em: iso(l.confirmado_em), ja_confirmado: true }); }
  if (faltam) { registrar(req, 0, 409); return res.status(409).json({ erro: `Ainda há ${faltam} registro(s) deste lote não coletado(s). Colete o lote (GET /lotes/${id}) e confirme de novo.`, faltam }); }
  const n = req.body?.registros;
  if (n != null && Number(n) !== total) { registrar(req, 0, 409); return res.status(409).json({ erro: `O lote tem ${total} registro(s); a confirmação informou ${Number(n)}. Confira e colete de novo.`, registros: total }); }
  await q('UPDATE lotes SET confirmado_em=NOW(), confirmado_por=? WHERE id=? AND confirmado_em IS NULL', [req.apiToken.nome.slice(0, 80), id]);
  const r = await one('SELECT confirmado_em FROM lotes WHERE id=?', [id]);
  console.log(`[api-prf] lote #${id} confirmado pelo token "${req.apiToken.nome}" (${total} registros)`);
  registrar(req, total);
  res.json({ id, situacao: 'confirmado', registros: total, confirmado_em: iso(r.confirmado_em) });
}));

prfRouter.get('/registros/:id(\\d+)', envolve(async (req, res) => {
  const rows = await q(`${SELECT} AND e.id = ?`, [Number(req.params.id)]);
  if (!rows.length) { registrar(req, 0, 404); return res.status(404).json({ erro: 'Registro não encontrado ou ainda não liberado (o lote dele não fechou).' }); }
  const [r] = await montar(req, rows);
  registrar(req, 1);
  res.json(r);
}));

const SEM_MIDIA = { erro: 'Esta integração entrega só os dados dos registros: fotos e vídeo estão desligados (Sistema → Configurações → Integração PRF).' };

prfRouter.get('/registros/:id(\\d+)/imagens/:n(\\d+).jpg', envolve(async (req, res) => {
  if (!config.prfMidia) { registrar(req, 0, 403); return res.status(403).json(SEM_MIDIA); }
  const ok = await one(`SELECT e.id FROM eventos e JOIN analiticos a ON a.chave=e.chave AND a.infracao=1
                        WHERE e.id=? ${COM_MIDIA} AND e.status_prf IN ('fila','enviado')`, [Number(req.params.id)]);
  const imgs = ok ? await q("SELECT id, caminho, tarjas FROM evento_imagens WHERE evento_id=? ORDER BY FIELD(tipo,'evento','composta','placa'), id", [ok.id]) : [];
  const img = imgs[Number(req.params.n) - 1];
  let arq = img && path.resolve(config.storageDir, img.caminho);
  if (!arq || !arq.startsWith(path.resolve(config.storageDir) + path.sep) || !fs.existsSync(arq)) {
    registrar(req, 0, 404);
    return res.status(404).json({ erro: 'Imagem não encontrada.' });
  }
  // áreas ocultadas na triagem (motorista, passageiros): a PRF recebe a foto já borrada
  let tarjas = img.tarjas;
  if (typeof tarjas === 'string') { try { tarjas = JSON.parse(tarjas); } catch { tarjas = null; } }
  if (config.triagemTarjaPrf && Array.isArray(tarjas) && tarjas.length) {
    try { arq = await fotoComTarjas(arq, img.id, tarjas); } catch (e) {
      console.error('[api-prf] tarja', img.id, e.message);
      registrar(req, 0, 503);
      return res.status(503).json({ erro: 'Imagem com áreas ocultadas indisponível agora. Tente de novo em instantes.' }); // nunca entrega a original no lugar
    }
  }
  registrar(req, 1);
  res.type('image/jpeg').set('Cache-Control', 'private, max-age=86400');
  fs.createReadStream(arq).pipe(res);
}));

prfRouter.get('/registros/:id(\\d+)/video.mp4', envolve(async (req, res) => {
  if (!config.prfMidia) { registrar(req, 0, 403); return res.status(403).json(SEM_MIDIA); }
  const r = await one(`SELECT e.clipe FROM eventos e JOIN analiticos a ON a.chave=e.chave AND a.infracao=1
                       WHERE e.id=? ${COM_MIDIA} AND e.status_prf IN ('fila','enviado')`, [Number(req.params.id)]);
  const arq = r?.clipe && path.resolve(config.storageDir, r.clipe);
  if (!arq || !arq.startsWith(path.resolve(config.storageDir) + path.sep) || !fs.existsSync(arq)) {
    registrar(req, 0, 404);
    return res.status(404).json({ erro: 'Este registro não tem clipe de vídeo.' });
  }
  registrar(req, 1);
  res.set('Cache-Control', 'private, max-age=86400');
  return res.sendFile(arq); // aceita Range (o player avança e volta)
}));

prfRouter.use((req, res) => res.status(404).json({ erro: 'Rota não existe. Veja /api/prf/v1/registros no dicionário de dados.' }));
