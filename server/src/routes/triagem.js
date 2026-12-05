// Triagem de infrações: telas Painel, Triagem ao vivo, Revisão, Passivo, Lotes e Regras e motivos.
// Regras: docs/TRIAGEM.md. A lógica (estados, fila, lotes) fica em services/triagem.js.
import express from 'express';
import { q, one } from '../db.js';
import { exige, pode } from '../auth.js';
import { config } from '../config.js';
import * as T from '../services/triagem.js';
import { listarConfiguracoes, alterarConfiguracao, restaurarConfiguracao } from '../services/configuracoes.js';
import { consultarVeiculo } from '../services/cadastroVeiculo.js';

export const triagemRouter = express.Router();

const envolve = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    if (!e.status) console.error('[triagem]', e);
    res.status(e.status || 500).json({ erro: e.status ? e.message : `Erro interno: ${e.message}` });
  }
};

// Barra da fila e contadores do menu: qualquer usuário logado (são só números)
triagemRouter.get('/barra', envolve(async (req, res) => res.json(await T.barra())));

// ---------- Triagem ao vivo (1ª etapa) ----------
triagemRouter.get('/minha', exige('triagem_aovivo', 'agir'), envolve(async (req, res) => res.json(await T.minha(req.user))));
triagemRouter.post('/agente', exige('triagem_aovivo', 'agir'), envolve(async (req, res) => res.json(await T.modoAgente(req.user, req.body?.modo))));

// ---------- decisões (sobre o registro que está com a pessoa) ----------
triagemRouter.post('/:id(\\d+)/decidir', exige(['triagem_aovivo', 'triagem_passivo', 'triagem_revisao'], 'agir'), envolve(async (req, res) => {
  const { acao, motivo_id: motivoId, obs } = req.body || {};
  res.json(await T.decidir(req.user, req.params.id, acao, { motivo_id: motivoId, obs }));
}));

// Passivo e revisão: pegar o escolhido ou o próximo dos filtros; soltar ao fechar
triagemRouter.post('/pegar', envolve(async (req, res) => {
  const tipo = req.body?.tipo === 'revisao' ? 'revisao' : 'passivo';
  if (!pode(req.user, tipo === 'revisao' ? 'triagem_revisao' : 'triagem_passivo', 'agir')) return res.status(403).json({ erro: 'Seu perfil não pode triar aqui.' });
  const id = await T.pegar(req.user, tipo, { id: req.body?.id ? Number(req.body.id) : null, filtros: req.body?.filtros || {} });
  res.json({ id });
}));
triagemRouter.post('/soltar', envolve(async (req, res) => {
  const tipo = ['revisao', 'aovivo'].includes(req.body?.tipo) ? req.body.tipo : 'passivo';
  await T.soltar(req.user, tipo);
  res.json({ ok: true });
}));

// Conferência do veículo: cadastro (Renavam) da placa, para comparar com o que a câmera detectou
triagemRouter.get('/veiculo/:placa', exige(['registros', 'triagem_aovivo', 'triagem_passivo', 'triagem_revisao']), envolve(async (req, res) => {
  res.json(await consultarVeiculo(req.params.placa));
}));

// ---------- listas ----------
async function listar(estados, f, { page = 1, size = 30, extra = '', params = [] } = {}) {
  const { where, params: fp } = T.filtrosSql(f);
  const base = `FROM eventos e WHERE e.triagem IN (${estados.map(() => '?').join(',')}) ${extra} ${where}`;
  const args = [...estados, ...params, ...fp];
  const total = Number((await one(`SELECT COUNT(*) n ${base}`, args)).n);
  const rows = await q(`SELECT e.id, e.chave, a.nome analitico_nome, a.grupo analitico_grupo, c.codigo camera_codigo, e.ocorrido_em, e.placa, e.tipo_veiculo,
      e.triagem, e.triagem_usuario_id, tu.usuario triagem_usuario, e.devolucoes, e.clipe IS NOT NULL tem_video, e.validado_em, u.usuario validado_por_usuario, e.validado_por,
      (SELECT i.caminho FROM evento_imagens i WHERE i.evento_id=e.id ORDER BY FIELD(i.tipo,'evento','composta','placa'), i.id LIMIT 1) foto
    FROM eventos e LEFT JOIN analiticos a ON a.chave=e.chave LEFT JOIN cameras c ON c.id=e.camera_id
    LEFT JOIN usuarios u ON u.id=e.validado_por LEFT JOIN usuarios tu ON tu.id=e.triagem_usuario_id
    WHERE e.triagem IN (${estados.map(() => '?').join(',')}) ${extra} ${where}
    ORDER BY e.ocorrido_em, e.id LIMIT ? OFFSET ?`, [...args, size, (page - 1) * size]);
  const tipos = await q(`SELECT e.chave, a.nome, a.grupo, COUNT(*) n FROM eventos e LEFT JOIN analiticos a ON a.chave=e.chave
    WHERE e.triagem IN (${estados.map(() => '?').join(',')}) ${extra} GROUP BY e.chave, a.nome, a.grupo ORDER BY n DESC`, [...estados, ...params]);
  return {
    total, page, size,
    items: rows.map((r) => ({ ...r, tem_video: !!r.tem_video, foto: r.foto ? `/media/${r.foto}` : null, prazo: T.prazoDe(r.ocorrido_em) })),
    tipos: tipos.map((t) => ({ chave: t.chave, nome: t.nome, grupo: t.grupo, n: Number(t.n) })),
  };
}
const pag = (req) => ({ page: Math.max(1, Number(req.query.page) || 1), size: Math.min(100, Math.max(5, Number(req.query.size) || 30)) });

triagemRouter.get('/passivo', exige('triagem_passivo'), envolve(async (req, res) => {
  // o registro que a pessoa tem aberto continua na lista (marcado)
  const r = await listar(['pendente', 'analise'], req.query, { ...pag(req), extra: "AND (e.triagem='pendente' OR (e.triagem_origem='passivo' AND e.triagem_usuario_id=?))", params: [req.user.id] });
  const meu = await one("SELECT id FROM eventos WHERE triagem='analise' AND triagem_origem='passivo' AND triagem_usuario_id=?", [req.user.id]);
  res.json({ ...r, atual: meu?.id || null });
}));

triagemRouter.get('/revisao', exige('triagem_revisao'), envolve(async (req, res) => {
  const r = await listar(['validado', 'revisao'], req.query, { ...pag(req), extra: "AND (e.triagem='validado' OR e.triagem_usuario_id=?)", params: [req.user.id] });
  const meu = await one("SELECT id FROM eventos WHERE triagem='revisao' AND triagem_usuario_id=?", [req.user.id]);
  res.json({ ...r, atual: meu?.id || null, eu: req.user.id });
}));

triagemRouter.post('/descartar-grupo', exige('triagem_passivo', 'agir'), envolve(async (req, res) => {
  res.json(await T.descartarGrupo(req.user, req.body?.ids, req.body?.motivo_id, req.body?.obs));
}));

triagemRouter.post('/:id(\\d+)/reabrir', exige('triagem_reabrir', 'agir'), envolve(async (req, res) => {
  await T.reabrir(req.user, req.params.id, req.body?.obs);
  res.json({ ok: true });
}));

// ---------- painel ----------
triagemRouter.get('/painel', exige('triagem_painel'), envolve(async (req, res) => {
  const dias = Math.min(90, Math.max(1, Number(req.query.dias) || 1));
  const equipe = pode(req.user, 'triagem_painel', 'agir');
  const desde = new Date(); desde.setHours(0, 0, 0, 0); desde.setDate(desde.getDate() - (dias - 1));
  const so = equipe ? '' : 'AND l.usuario_id = ?';
  const p = equipe ? [desde] : [desde, req.user.id];
  const DECISAO = "(l.estado_de IN ('analise','revisao') AND l.estado_para IN ('validado','aprovado','descartado'))";
  const porUsuario = await q(`SELECT l.usuario_id, l.usuario_txt usuario,
      SUM(l.estado_de='analise' AND l.estado_para IN ('validado','aprovado')) validados,
      SUM(l.estado_de='revisao' AND l.estado_para='aprovado') aprovados,
      SUM(l.estado_para='descartado') descartados,
      SUM(l.acao IN ('Devolvido','Devolvido à 1ª etapa')) devolvidos,
      AVG(IF(l.estado_de='analise' AND ${DECISAO}, l.duracao_s, NULL)) analise_s,
      AVG(IF(l.estado_de='revisao' AND ${DECISAO}, l.duracao_s, NULL)) revisao_s
    FROM evento_log l WHERE l.criado_em >= ? AND l.estado_para IS NOT NULL AND l.usuario_id IS NOT NULL ${so}
    GROUP BY l.usuario_id, l.usuario_txt ORDER BY COUNT(*) DESC`, p);
  const tempos = await one(`SELECT
      AVG(IF(l.estado_de='fila' AND l.estado_para='analise', l.duracao_s, NULL)) fila_s,
      AVG(IF(l.estado_de='pendente' AND l.estado_para='analise', l.duracao_s, NULL)) passivo_s,
      AVG(IF(l.estado_de='analise' AND ${DECISAO}, l.duracao_s, NULL)) analise_s,
      AVG(IF(l.estado_de='revisao' AND ${DECISAO}, l.duracao_s, NULL)) revisao_s,
      AVG(IF(l.estado_de='validado' AND l.estado_para='revisao', l.duracao_s, NULL)) espera_revisao_s
    FROM evento_log l WHERE l.criado_em >= ? AND l.estado_para IS NOT NULL ${so}`, p);
  const motivos = await q(`SELECT COALESCE(l.motivo,'—') motivo, COUNT(*) n FROM evento_log l
    WHERE l.criado_em >= ? AND l.estado_para='descartado' ${so} GROUP BY l.motivo ORDER BY n DESC`, p);
  const analiticos = await q(`SELECT e.chave, a.nome, a.grupo,
      SUM(l.estado_de='analise' AND l.estado_para IN ('validado','aprovado')) validados,
      SUM(l.estado_para='descartado') descartados,
      SUM(l.estado_para='descartado' AND dm.erro_analitico=1) erros
    FROM evento_log l JOIN eventos e ON e.id=l.evento_id LEFT JOIN analiticos a ON a.chave=e.chave
    LEFT JOIN descarte_motivos dm ON dm.nome=l.motivo
    WHERE l.criado_em >= ? AND l.estado_para IN ('validado','aprovado','descartado') ${so}
    GROUP BY e.chave, a.nome, a.grupo ORDER BY COUNT(*) DESC`, p);
  const cameras = await q(`SELECT c.codigo, COUNT(*) n FROM evento_log l JOIN eventos e ON e.id=l.evento_id LEFT JOIN cameras c ON c.id=e.camera_id
    WHERE l.criado_em >= ? AND l.estado_para='descartado' ${so} GROUP BY c.codigo ORDER BY n DESC LIMIT 8`, p);
  const horas = await q(`SELECT HOUR(l.criado_em) h, COUNT(*) n FROM evento_log l
    WHERE l.criado_em >= CURDATE() AND l.estado_de IN ('analise','revisao') AND l.estado_para IN ('validado','aprovado','descartado') ${so} GROUP BY h ORDER BY h`,
  equipe ? [] : [req.user.id]);
  const vencendo = await q(`SELECT e.id, e.chave, a.nome analitico_nome, a.grupo analitico_grupo, e.ocorrido_em, e.triagem, c.codigo camera_codigo
    FROM eventos e LEFT JOIN analiticos a ON a.chave=e.chave LEFT JOIN cameras c ON c.id=e.camera_id
    WHERE e.triagem IN ('fila','analise','pendente','validado','revisao') ORDER BY e.ocorrido_em, e.id LIMIT 10`);
  let agentes = await T.statusAgentes();
  if (!equipe) agentes = agentes.filter((a) => a.id === req.user.id);
  const n = (v) => Number(v || 0);
  const num = (v) => (v == null ? null : Math.round(Number(v) * 10) / 10);
  res.json({
    equipe, dias, barra: await T.barra(),
    por_usuario: porUsuario.map((u) => ({ ...u, validados: n(u.validados), aprovados: n(u.aprovados), descartados: n(u.descartados), devolvidos: n(u.devolvidos), analise_s: num(u.analise_s), revisao_s: num(u.revisao_s) })),
    tempos: Object.fromEntries(Object.entries(tempos || {}).map(([k, v]) => [k, num(v)])),
    motivos: motivos.map((m) => ({ ...m, n: n(m.n) })),
    analiticos: analiticos.map((a) => ({ ...a, validados: n(a.validados), descartados: n(a.descartados), erros: n(a.erros) })),
    cameras: cameras.map((c) => ({ ...c, n: n(c.n) })),
    horas: horas.map((h) => ({ h: n(h.h), n: n(h.n) })),
    vencendo: vencendo.map((v) => ({ ...v, prazo: T.prazoDe(v.ocorrido_em) })),
    agentes,
  });
}));

// ---------- lotes ----------
triagemRouter.get('/lotes', exige('triagem_lotes'), envolve(async (req, res) => {
  const dias = Math.min(365, Math.max(1, Number(req.query.dias) || 30));
  const w = ['l.dia >= CURDATE() - INTERVAL ? DAY']; const p = [dias];
  if (['aberto', 'liberado', 'coletado'].includes(req.query.status)) { w.push('l.status=?'); p.push(req.query.status); }
  if (req.query.chave) { w.push('l.chave=?'); p.push(req.query.chave); }
  const rows = await q(`SELECT l.*, DATE_FORMAT(l.dia, '%Y-%m-%d') dia, a.nome analitico_nome, a.grupo analitico_grupo,
      (SELECT COUNT(*) FROM eventos e WHERE e.lote_id=l.id AND e.status_prf='enviado') coletados,
      (SELECT COUNT(*) FROM eventos e WHERE e.lote_id=l.id AND e.triagem='aprovado') registros
    FROM lotes l LEFT JOIN analiticos a ON a.chave=l.chave WHERE ${w.join(' AND ')} ORDER BY l.dia DESC, l.status='aberto' DESC, l.id DESC LIMIT 500`, p);
  res.json({ lotes: rows.map((r) => ({ ...r, coletados: Number(r.coletados), registros: Number(r.registros) })), dia_atual: T.loteDia(), hora: config.triagemLoteHora });
}));

triagemRouter.get('/lotes/:id(\\d+)', exige('triagem_lotes'), envolve(async (req, res) => {
  const l = await one("SELECT l.*, DATE_FORMAT(l.dia, '%Y-%m-%d') dia, a.nome analitico_nome, a.grupo analitico_grupo FROM lotes l LEFT JOIN analiticos a ON a.chave=l.chave WHERE l.id=?", [req.params.id]);
  if (!l) return res.status(404).json({ erro: 'Lote não encontrado.' });
  const regs = await q(`SELECT e.id, e.ocorrido_em, e.placa, c.codigo camera_codigo, e.status_prf, e.triagem, u.usuario validado_por, r.usuario revisado_por, e.validado_em, e.revisado_em
    FROM eventos e LEFT JOIN cameras c ON c.id=e.camera_id LEFT JOIN usuarios u ON u.id=e.validado_por LEFT JOIN usuarios r ON r.id=e.revisado_por
    WHERE e.lote_id=? ORDER BY e.ocorrido_em, e.id`, [l.id]);
  res.json({ ...l, registros: regs });
}));

triagemRouter.post('/lotes/:id(\\d+)/fechar', exige('triagem_lotes', 'agir'), envolve(async (req, res) => {
  res.json(await T.fecharLote(req.params.id, req.user.usuario));
}));

// ---------- motivos de descarte ----------
const GRUPOS_MOTIVO = ['imagem', 'video', 'analitico', 'regra', 'sistema', 'camera', 'outros'];
triagemRouter.get('/motivos', envolve(async (req, res) => {
  const rows = await q(`SELECT m.*, (SELECT COUNT(*) FROM eventos e WHERE e.descarte_motivo_id=m.id) usados FROM descarte_motivos m
    ${req.query.todos ? '' : 'WHERE m.ativo=1'} ORDER BY m.ordem, m.nome`);
  res.json(rows.map((r) => ({ ...r, usados: Number(r.usados), ativo: !!r.ativo, erro_analitico: !!r.erro_analitico, exige_texto: !!r.exige_texto })));
}));
function motivoDoCorpo(b = {}) {
  const nome = String(b.nome || '').trim().slice(0, 80);
  if (!nome) throw Object.assign(new Error('Informe o nome do motivo.'), { status: 400 });
  return { nome, grupo: GRUPOS_MOTIVO.includes(b.grupo) ? b.grupo : 'outros', erro_analitico: b.erro_analitico ? 1 : 0, exige_texto: b.exige_texto ? 1 : 0,
    ativo: b.ativo === false ? 0 : 1, ordem: Number.isFinite(Number(b.ordem)) ? Number(b.ordem) : 100 };
}
triagemRouter.post('/motivos', exige('triagem_regras', 'agir'), envolve(async (req, res) => {
  const m = motivoDoCorpo(req.body);
  const r = await q('INSERT INTO descarte_motivos (nome, grupo, erro_analitico, exige_texto, ativo, ordem) VALUES (?,?,?,?,?,?)', [m.nome, m.grupo, m.erro_analitico, m.exige_texto, m.ativo, m.ordem]);
  console.warn(`[triagem] ${req.user.usuario}: motivo de descarte "${m.nome}" criado`);
  res.status(201).json({ id: r.insertId });
}));
triagemRouter.put('/motivos/:id(\\d+)', exige('triagem_regras', 'agir'), envolve(async (req, res) => {
  const m = motivoDoCorpo(req.body);
  await q('UPDATE descarte_motivos SET nome=?, grupo=?, erro_analitico=?, exige_texto=?, ativo=?, ordem=? WHERE id=?', [m.nome, m.grupo, m.erro_analitico, m.exige_texto, m.ativo, m.ordem, req.params.id]);
  console.warn(`[triagem] ${req.user.usuario}: motivo de descarte #${req.params.id} "${m.nome}" alterado${m.ativo ? '' : ' (desativado)'}`);
  res.json({ ok: true });
}));

// ---------- regras (as configurações do grupo "triagem") ----------
const regrasLista = async () => (await listarConfiguracoes()).filter((c) => c.grupo === 'triagem');
triagemRouter.get('/regras', exige('triagem_regras'), envolve(async (req, res) => res.json(await regrasLista())));
triagemRouter.put('/regras/:chave', exige('triagem_regras', 'agir'), envolve(async (req, res) => {
  if (!(await regrasLista()).some((c) => c.chave === req.params.chave)) return res.status(404).json({ erro: 'Regra desconhecida.' });
  await alterarConfiguracao(req.params.chave, req.body?.valor, req.user);
  T.avisar();
  res.json(await regrasLista());
}));
triagemRouter.delete('/regras/:chave', exige('triagem_regras', 'agir'), envolve(async (req, res) => {
  if (!(await regrasLista()).some((c) => c.chave === req.params.chave)) return res.status(404).json({ erro: 'Regra desconhecida.' });
  await restaurarConfiguracao(req.params.chave, req.user);
  T.avisar();
  res.json(await regrasLista());
}));

