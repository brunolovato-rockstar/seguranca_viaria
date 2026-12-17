// Triagem de infrações: telas Painel, Triagem ao vivo, Revisão, Passivo, Lotes e Regras e motivos.
// Regras: docs/TRIAGEM.md. A lógica (estados, fila, lotes) fica em services/triagem.js.
import express from 'express';
import { q, one } from '../db.js';
import { exige, pode } from '../auth.js';
import { config } from '../config.js';
import * as T from '../services/triagem.js';
import { listarConfiguracoes, alterarConfiguracao, restaurarConfiguracao } from '../services/configuracoes.js';
import { consultarVeiculo } from '../services/cadastroVeiculo.js';
import { planilha } from '../services/xlsx.js';
import * as Enq from '../services/enquadramento.js';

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
  if (req.query.status === 'confirmado') w.push('l.confirmado_em IS NOT NULL');
  else if (['aberto', 'liberado', 'coletado'].includes(req.query.status)) { w.push('l.status=?'); p.push(req.query.status); }
  if (req.query.chave) { w.push('l.chave=?'); p.push(req.query.chave); }
  const rows = await q(`SELECT l.*, DATE_FORMAT(l.dia, '%Y-%m-%d') dia, a.nome analitico_nome, a.grupo analitico_grupo,
      (SELECT COUNT(*) FROM eventos e WHERE e.lote_id=l.id AND e.status_prf='enviado') coletados,
      (SELECT COUNT(*) FROM eventos e WHERE e.lote_id=l.id AND e.triagem='aprovado') aprovados,
      (SELECT COUNT(*) FROM eventos e WHERE e.lote_id=l.id AND e.triagem='descartado') descartados
    FROM lotes l LEFT JOIN analiticos a ON a.chave=l.chave WHERE ${w.join(' AND ')} ORDER BY l.dia DESC, l.status='aberto' DESC, l.id DESC LIMIT 500`, p);
  res.json({ lotes: rows.map((r) => ({ ...r, coletados: Number(r.coletados), aprovados: Number(r.aprovados), descartados: Number(r.descartados),
    registros: Number(r.aprovados) + Number(r.descartados) })), dia_atual: T.loteDia(), hora: config.triagemLoteHora });
}));

triagemRouter.get('/lotes/:id(\\d+)', exige('triagem_lotes'), envolve(async (req, res) => {
  const l = await one("SELECT l.*, DATE_FORMAT(l.dia, '%Y-%m-%d') dia, a.nome analitico_nome, a.grupo analitico_grupo FROM lotes l LEFT JOIN analiticos a ON a.chave=l.chave WHERE l.id=?", [req.params.id]);
  if (!l) return res.status(404).json({ erro: 'Lote não encontrado.' });
  const regs = await q(`SELECT e.id, e.ocorrido_em, e.placa, c.codigo camera_codigo, e.status_prf, e.triagem, u.usuario validado_por, r.usuario revisado_por, e.validado_em, e.revisado_em,
      dm.nome descarte_motivo, e.juntado_a
    FROM eventos e LEFT JOIN cameras c ON c.id=e.camera_id LEFT JOIN usuarios u ON u.id=e.validado_por LEFT JOIN usuarios r ON r.id=e.revisado_por
    LEFT JOIN descarte_motivos dm ON dm.id=e.descarte_motivo_id
    WHERE e.lote_id=? ORDER BY e.ocorrido_em, e.id`, [l.id]);
  res.json({ ...l, registros: regs });
}));

triagemRouter.post('/lotes/:id(\\d+)/fechar', exige('triagem_lotes', 'agir'), envolve(async (req, res) => {
  res.json(await T.fecharLote(req.params.id, req.user.usuario));
}));

// ---------- enquadramentos do registro e mesma passagem (docs/TRIAGEM.md 5.2) ----------
const VER_REG = ['registros', 'triagem_aovivo', 'triagem_passivo', 'triagem_revisao'];
triagemRouter.get('/:id(\\d+)/enquadramento', exige(VER_REG), envolve(async (req, res) => res.json(await Enq.estado(Number(req.params.id), req.user))));
triagemRouter.put('/:id(\\d+)/enquadramento', exige(['triagem_aovivo', 'triagem_passivo', 'triagem_revisao'], 'agir'), envolve(async (req, res) => {
  res.json(await Enq.definir(req.user, Number(req.params.id), req.body?.ids));
}));
triagemRouter.post('/:id(\\d+)/juntar', exige(['triagem_aovivo', 'triagem_passivo', 'triagem_revisao'], 'agir'), envolve(async (req, res) => {
  res.json(await T.juntar(req.user, req.params.id, req.body?.outro));
}));

// ---------- lista de enquadramentos e vínculos com os analíticos (Regras e motivos → Enquadramentos) ----------
const GRAV = Object.keys(Enq.GRAVIDADES);
const txt = (v, n) => { const t = String(v ?? '').trim().slice(0, n); return t || null; };
function enqDoCorpo(b = {}) {
  const artigo = txt(b.artigo, 60), descricao = txt(b.descricao, 300);
  if (!artigo || !descricao) throw Object.assign(new Error('Informe o artigo e a descrição.'), { status: 400 });
  return { codigo: txt(b.codigo, 20), artigo, descricao, gravidade: GRAV.includes(b.gravidade) ? b.gravidade : null,
    ativo: b.ativo === false ? 0 : 1, ordem: Number.isFinite(Number(b.ordem)) ? Number(b.ordem) : 1000 };
}
async function enqLista() {
  const [lista, links, an, uso] = await Promise.all([
    Enq.catalogo(true),
    q('SELECT chave, enquadramento_id, padrao, regra FROM analitico_enquadramentos'),
    q("SELECT chave, nome, grupo, laboratorio FROM analiticos WHERE infracao=1 ORDER BY laboratorio, FIELD(grupo,'cond','moto','circ','traf'), nome"),
    q('SELECT enquadramento_id, COUNT(*) n FROM evento_enquadramentos GROUP BY enquadramento_id'),
  ]);
  const usados = new Map(uso.map((u) => [u.enquadramento_id, Number(u.n)]));
  return {
    gravidades: Enq.GRAVIDADES,
    lista: lista.map((x) => ({ ...x, ativo: !!x.ativo, usados: usados.get(x.id) || 0 })),
    analiticos: an.map((a) => ({ ...a, laboratorio: !!a.laboratorio,
      vinculos: links.filter((l) => l.chave === a.chave).map((l) => ({ id: l.enquadramento_id, padrao: !!l.padrao, regra: typeof l.regra === 'string' ? JSON.parse(l.regra) : l.regra })) })),
  };
}
triagemRouter.get('/enquadramentos', exige(VER_REG.concat('triagem_regras')), envolve(async (req, res) => res.json(await enqLista())));
triagemRouter.post('/enquadramentos', exige('triagem_regras', 'agir'), envolve(async (req, res) => {
  const m = enqDoCorpo(req.body);
  await q('INSERT INTO enquadramentos (codigo, artigo, descricao, gravidade, ativo, ordem) VALUES (?,?,?,?,?,?)', [m.codigo, m.artigo, m.descricao, m.gravidade, m.ativo, m.ordem]);
  console.warn(`[triagem] ${req.user.usuario}: enquadramento "${m.artigo}" criado`);
  res.status(201).json(await enqLista());
}));
triagemRouter.put('/enquadramentos/:id(\\d+)', exige('triagem_regras', 'agir'), envolve(async (req, res) => {
  const m = enqDoCorpo(req.body);
  await q('UPDATE enquadramentos SET codigo=?, artigo=?, descricao=?, gravidade=?, ativo=?, ordem=? WHERE id=?', [m.codigo, m.artigo, m.descricao, m.gravidade, m.ativo, m.ordem, req.params.id]);
  console.warn(`[triagem] ${req.user.usuario}: enquadramento #${req.params.id} "${m.artigo}" alterado${m.ativo ? '' : ' (desativado)'}`);
  res.json(await enqLista());
}));
// vínculos de um analítico: [{id, padrao, regra}]
triagemRouter.put('/enquadramentos/analitico/:chave', exige('triagem_regras', 'agir'), envolve(async (req, res) => {
  const an = await one('SELECT chave FROM analiticos WHERE chave=? AND infracao=1', [req.params.chave]);
  if (!an) return res.status(404).json({ erro: 'Analítico não encontrado.' });
  const v = (Array.isArray(req.body?.vinculos) ? req.body.vinculos : []).slice(0, 30);
  await q('DELETE FROM analitico_enquadramentos WHERE chave=?', [an.chave]);
  for (const x of v) {
    const r = x.regra && (x.regra.excesso_min != null || x.regra.excesso_max != null)
      ? JSON.stringify({ excesso_min: x.regra.excesso_min == null || x.regra.excesso_min === '' ? null : Number(x.regra.excesso_min), excesso_max: x.regra.excesso_max == null || x.regra.excesso_max === '' ? null : Number(x.regra.excesso_max) }) : null;
    await q('INSERT IGNORE INTO analitico_enquadramentos (chave, enquadramento_id, padrao, regra) VALUES (?,?,?,?)', [an.chave, Number(x.id), x.padrao ? 1 : 0, r]);
  }
  console.warn(`[triagem] ${req.user.usuario}: enquadramentos do analítico ${an.chave} alterados (${v.length})`);
  res.json(await enqLista());
}));
// Colar da planilha: uma linha por enquadramento "código; artigo; descrição; gravidade" (tab, ; ou |).
// Atualiza pelo código (ou artigo + descrição iguais); o resto entra como novo.
triagemRouter.post('/enquadramentos/importar', exige('triagem_regras', 'agir'), envolve(async (req, res) => {
  const linhas = String(req.body?.texto || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 2000);
  const atual = await Enq.catalogo(true);
  const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  const gravDe = (t) => { const n = norm(t); return n.startsWith('gravis') ? 'gravissima' : n.startsWith('grave') ? 'grave' : n.startsWith('med') ? 'media' : n.startsWith('lev') ? 'leve' : null; };
  let novos = 0, alterados = 0; const erros = [];
  let ordem = Math.max(0, ...atual.map((x) => x.ordem)) + 10;
  for (const [i, l] of linhas.entries()) {
    const c = l.split(/\t|;|\|/).map((x) => x.trim());
    if (c.length < 3) { erros.push(`Linha ${i + 1}: precisa de código, artigo e descrição`); continue; }
    if (i === 0 && /c[oó]digo/i.test(c[0])) continue; // cabeçalho
    const [codigo, artigo, descricao, grav] = c;
    if (!artigo || !descricao) { erros.push(`Linha ${i + 1}: sem artigo ou descrição`); continue; }
    const ja = (codigo && atual.find((x) => x.codigo && norm(x.codigo) === norm(codigo)))
      || atual.find((x) => norm(x.artigo) === norm(artigo) && norm(x.descricao) === norm(descricao))
      || (codigo && atual.find((x) => !x.codigo && norm(x.artigo) === norm(artigo) && atual.filter((y) => norm(y.artigo) === norm(artigo)).length === 1));
    const g = gravDe(grav);
    if (ja) {
      await q('UPDATE enquadramentos SET codigo=?, artigo=?, descricao=?, gravidade=COALESCE(?, gravidade), ativo=1 WHERE id=?', [txt(codigo, 20), txt(artigo, 60), txt(descricao, 300), g, ja.id]);
      Object.assign(ja, { codigo: txt(codigo, 20), artigo, descricao }); alterados += 1;
    } else {
      const r = await q('INSERT INTO enquadramentos (codigo, artigo, descricao, gravidade, ordem) VALUES (?,?,?,?,?)', [txt(codigo, 20), txt(artigo, 60), txt(descricao, 300), g, ordem]);
      atual.push({ id: r.insertId, codigo, artigo, descricao, ordem }); ordem += 10; novos += 1;
    }
  }
  console.warn(`[triagem] ${req.user.usuario}: enquadramentos importados (${novos} novos, ${alterados} atualizados)`);
  res.json({ novos, alterados, erros: erros.slice(0, 20), ...(await enqLista()) });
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


// ---------- exportação das decisões (Excel) ----------
// Painel · ver: só as próprias decisões. Painel · agir: qualquer agente ou a equipe toda.
// Uma linha por decisão (validar, aprovar, descartar, devolver, pular), com o registro e o tempo de análise.
const DECISOES = {
  validado: "(l.estado_de='analise' AND l.estado_para IN ('validado','aprovado'))",
  aprovado: "(l.estado_de='revisao' AND l.estado_para='aprovado')",
  descartado: "(l.estado_para='descartado' AND l.acao='Descartado')",
  devolvido: "(l.acao IN ('Devolvido','Devolvido à 1ª etapa'))",
  pulado: "(l.acao='Pulado')",
};
const DIA_RX = /^\d{4}-\d{2}-\d{2}$/;
const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

triagemRouter.get('/exportar/opcoes', exige('triagem_painel'), envolve(async (req, res) => {
  const equipe = pode(req.user, 'triagem_painel', 'agir');
  const usuarios = equipe
    ? await q(`SELECT DISTINCT u.id, u.usuario, u.nome FROM usuarios u
        WHERE u.ativo=1 OR u.id IN (SELECT DISTINCT usuario_id FROM evento_log WHERE estado_para IS NOT NULL AND usuario_id IS NOT NULL)
        ORDER BY u.nome`)
    : [{ id: req.user.id, usuario: req.user.usuario, nome: req.user.nome }];
  res.json({ equipe, usuarios });
}));

triagemRouter.get('/exportar', exige('triagem_painel'), envolve(async (req, res) => {
  const equipe = pode(req.user, 'triagem_painel', 'agir');
  const de = DIA_RX.test(req.query.de || '') ? req.query.de : hojeIso();
  const ate = DIA_RX.test(req.query.ate || '') ? req.query.ate : de;
  if (ate < de) return res.status(400).json({ erro: 'A data final é antes da inicial.' });
  if ((new Date(ate) - new Date(de)) / 86400000 > 366) return res.status(400).json({ erro: 'Período máximo: 1 ano.' });
  // quem: sem permissão de equipe, sempre a própria pessoa
  let usuarioId = null;
  if (!equipe || req.query.usuario === 'eu') usuarioId = req.user.id;
  else if (req.query.usuario && req.query.usuario !== 'todos') usuarioId = Number(req.query.usuario) || req.user.id;
  const tipos = String(req.query.decisoes || Object.keys(DECISOES).join(',')).split(',').filter((k) => DECISOES[k]);
  if (!tipos.length) return res.status(400).json({ erro: 'Escolha ao menos um tipo de decisão.' });

  const params = [`${de} 00:00:00`, `${ate} 23:59:59.999`];
  if (usuarioId) params.push(usuarioId);
  const LIMITE = 100000;
  const linhas = await q(`SELECT l.id lid, l.criado_em, l.usuario_id, l.usuario_txt, u.nome usuario_nome, l.acao, l.estado_de, l.estado_para,
      l.duracao_s, l.motivo, l.detalhe,
      (SELECT x.detalhe FROM evento_log x WHERE x.evento_id=l.evento_id AND x.acao='Em análise' AND x.id<l.id ORDER BY x.id DESC LIMIT 1) origem,
      e.id, e.chave, a.nome analitico, a.grupo, e.ocorrido_em, e.placa, e.placa_ocr, e.placa_confianca, e.faixa, e.velocidade,
      e.triagem, e.lote_id, e.camera_id, e.dados, c.codigo camera_codigo, c.nome camera_nome, c.rodovia, c.km
    FROM evento_log l JOIN eventos e ON e.id=l.evento_id
    LEFT JOIN usuarios u ON u.id=l.usuario_id LEFT JOIN analiticos a ON a.chave=e.chave LEFT JOIN cameras c ON c.id=e.camera_id
    WHERE l.criado_em BETWEEN ? AND ? AND l.usuario_id IS NOT NULL ${usuarioId ? 'AND l.usuario_id=?' : ''}
      AND (${tipos.map((k) => DECISOES[k]).join(' OR ')})
    ORDER BY l.criado_em, l.id LIMIT ${LIMITE + 1}`, params);
  if (linhas.length > LIMITE) return res.status(400).json({ erro: `Mais de ${LIMITE.toLocaleString('pt-BR')} decisões no período. Diminua o período ou filtre por agente.` });

  const SITUACAO = { na: '—', fila: 'Na fila ao vivo', analise: 'Em análise', pendente: 'Passivo', validado: 'Aguardando revisão', revisao: 'Em revisão', aprovado: 'Aprovado', descartado: 'Descartado' };
  const GRUPO = { cond: 'Comportamento do condutor', moto: 'Motociclista', circ: 'Circulação', traf: 'Tráfego e leitura' };
  const tipoDe = (l) => (l.acao === 'Pulado' ? 'pulado' : /^Devolvido/.test(l.acao) ? 'devolvido' : l.estado_para === 'descartado' ? 'descartado'
    : l.estado_de === 'revisao' ? 'aprovado' : 'validado');
  const origemDe = (l) => (l.estado_de === 'revisao' ? 'Revisão' : l.estado_de === 'pendente' ? 'Passivo (em grupo)' : l.origem === 'Triagem ao vivo' ? 'Ao vivo' : l.origem ? 'Passivo' : '—');
  const obsDe = (l) => (['descartado', 'devolvido', 'pulado'].includes(tipoDe(l)) ? l.detalhe : null);

  // enquadramentos: só nas decisões que confirmam a infração (validado/aprovado)
  const confirmam = [...new Map(linhas.filter((l) => ['validado', 'aprovado'].includes(tipoDe(l))).map((l) => [l.id, l])).values()];
  const enqs = await Enq.dosRegistros(confirmam);
  const enqTxt = (l) => (['validado', 'aprovado'].includes(tipoDe(l)) ? (enqs.get(Number(l.id)) || []).map((x) => `${x.codigo ? `${x.codigo} ` : ''}${x.artigo}`).join(' + ') : '');
  const decisoes = linhas.map((l) => [
    l.criado_em, l.usuario_nome || l.usuario_txt, l.usuario_txt, l.acao, l.estado_de === 'revisao' ? '2ª (revisão)' : '1ª', origemDe(l),
    l.duracao_s != null && l.estado_de !== 'pendente' ? Number(l.duracao_s) : null,
    l.id, l.analitico || l.chave, enqTxt(l), GRUPO[l.grupo] || l.grupo || '', l.ocorrido_em, l.placa || '', l.placa_ocr ? (l.placa_ocr === 'NAO_LIDA' ? 'não lida' : l.placa_ocr) : '',
    l.camera_codigo ? `${l.camera_codigo}${l.camera_nome ? ` · ${l.camera_nome}` : ''}` : '', l.rodovia ? `${l.rodovia}${l.km != null ? ` km ${String(l.km).replace('.', ',')}` : ''}` : '',
    l.faixa, l.velocidade, l.motivo || '', obsDe(l) || '', SITUACAO[l.triagem] || l.triagem || '', l.lote_id,
  ]);

  // resumo por agente
  const por = new Map();
  for (const l of linhas) {
    const k = l.usuario_id;
    if (!por.has(k)) por.set(k, { nome: l.usuario_nome || l.usuario_txt, usuario: l.usuario_txt, validado: 0, aprovado: 0, descartado: 0, devolvido: 0, pulado: 0, t1: [], t2: [] });
    const r = por.get(k); const t = tipoDe(l); r[t] += 1;
    if (l.duracao_s != null && ['validado', 'aprovado', 'descartado'].includes(t) && l.estado_de !== 'pendente') (l.estado_de === 'revisao' ? r.t2 : r.t1).push(Number(l.duracao_s));
  }
  const media = (a) => (a.length ? Math.round((a.reduce((s, v) => s + v, 0) / a.length) * 10) / 10 : null);
  const resumo = [...por.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')).map((r) => [
    r.nome, r.usuario, r.validado, r.aprovado, r.descartado, r.devolvido, r.pulado, r.validado + r.aprovado + r.descartado + r.devolvido + r.pulado, media(r.t1), media(r.t2),
  ]);
  const br = (iso) => iso.split('-').reverse().join('/');
  const quem = usuarioId ? (linhas[0]?.usuario_nome || (usuarioId === req.user.id ? req.user.nome : `usuário #${usuarioId}`)) : 'Equipe toda';
  const NOMES = { validado: 'validados', aprovado: 'aprovados na revisão', descartado: 'descartados', devolvido: 'devolvidos', pulado: 'pulados' };

  const buf = planilha({ abas: [
    { nome: 'Decisões', colunas: [
      { titulo: 'Data/hora da decisão', tipo: 'data', largura: 20 }, { titulo: 'Agente', largura: 22 }, { titulo: 'Usuário', largura: 14 },
      { titulo: 'Decisão', largura: 20 }, { titulo: 'Etapa', largura: 12 }, { titulo: 'Origem', largura: 18 }, { titulo: 'Tempo de análise (s)', tipo: 'decimal', largura: 12 },
      { titulo: 'Registro', tipo: 'numero', largura: 10 }, { titulo: 'Infração', largura: 30 }, { titulo: 'Enquadramento', largura: 30 }, { titulo: 'Grupo', largura: 24 }, { titulo: 'Ocorrido em', tipo: 'data', largura: 20 },
      { titulo: 'Placa', largura: 10 }, { titulo: 'Placa lida pela câmera (corrigida)', largura: 16 }, { titulo: 'Câmera', largura: 26 }, { titulo: 'Local', largura: 18 },
      { titulo: 'Faixa', tipo: 'numero', largura: 7 }, { titulo: 'Velocidade (km/h)', tipo: 'decimal', largura: 10 }, { titulo: 'Motivo do descarte', largura: 26 },
      { titulo: 'Observação', largura: 34 }, { titulo: 'Situação atual', largura: 18 }, { titulo: 'Lote', tipo: 'numero', largura: 8 },
    ], linhas: decisoes },
    { nome: 'Resumo por agente', antes: [
      ['Triagem · decisões exportadas'],
      ['Período', de === ate ? br(de) : `${br(de)} a ${br(ate)}`],
      ['Quem', quem],
      ['Decisões', tipos.map((k) => NOMES[k]).join(', ')],
      ['Total', String(linhas.length)],
      ['Gerado em', new Date().toLocaleString('pt-BR')],
      ['Gerado por', `${req.user.nome} (${req.user.usuario})`],
      [],
    ], colunas: [
      { titulo: 'Agente', largura: 24 }, { titulo: 'Usuário', largura: 14 }, { titulo: 'Validados (1ª etapa)', tipo: 'numero', largura: 12 },
      { titulo: 'Aprovados (revisão)', tipo: 'numero', largura: 12 }, { titulo: 'Descartados', tipo: 'numero', largura: 12 }, { titulo: 'Devolvidos', tipo: 'numero', largura: 11 },
      { titulo: 'Pulados', tipo: 'numero', largura: 9 }, { titulo: 'Total', tipo: 'numero', largura: 9 },
      { titulo: 'Tempo médio 1ª etapa (s)', tipo: 'decimal', largura: 14 }, { titulo: 'Tempo médio revisão (s)', tipo: 'decimal', largura: 14 },
    ], linhas: resumo },
  ] });
  const arq = `triagem_${de}${ate !== de ? `_a_${ate}` : ''}${usuarioId ? `_${(linhas[0]?.usuario_txt || req.user.usuario).replace(/[^\w.-]/g, '')}` : ''}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${arq}"`);
  res.send(buf);
}));
