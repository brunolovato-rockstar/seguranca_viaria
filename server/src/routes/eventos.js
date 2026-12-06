import express from 'express';
import { q, one } from '../db.js';
import { EVENT_SELECT, attachImages, getEvento } from '../services/ingest.js';
import { broadcast } from '../ws.js';
import { config } from '../config.js';
import { pode } from '../auth.js';
import { validacaoDireta, avisar } from '../services/triagem.js';
import { limparTarjas } from '../services/tarjas.js';

export const eventosRouter = express.Router();

const PLACA_RX = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/;

/** Lista com filtros: de, ate, hora_de, hora_ate, camera, chave(s), excluir, placa, validacao, prf, tipo_veiculo, marca, cor, faixa, sentido, vel_min, vel_max, placa_corrigida, page, size */
eventosRouter.get('/', async (req, res) => {
  const w = [];
  const p = [];
  const f = req.query;
  if (f.de) { w.push('e.ocorrido_em >= ?'); p.push(`${f.de} 00:00:00`); }
  if (f.ate) { w.push('e.ocorrido_em <= ?'); p.push(`${f.ate} 23:59:59.999`); }
  // faixa de horário (HH:MM), vale para cada dia do período; 22:00–05:59 atravessa a meia-noite
  const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
  const hDe = HM.test(f.hora_de || '') ? `${f.hora_de}:00` : null;
  const hAte = HM.test(f.hora_ate || '') ? `${f.hora_ate}:59.999` : null;
  if (hDe && hAte && hDe > hAte) { w.push('(TIME(e.ocorrido_em) >= ? OR TIME(e.ocorrido_em) <= ?)'); p.push(hDe, hAte); }
  else {
    if (hDe) { w.push('TIME(e.ocorrido_em) >= ?'); p.push(hDe); }
    if (hAte) { w.push('TIME(e.ocorrido_em) <= ?'); p.push(hAte); }
  }
  if (f.camera) { w.push('e.camera_id = ?'); p.push(f.camera); }
  if (f.chave) { w.push('e.chave = ?'); p.push(f.chave); }
  const lista = (v) => String(v).split(',').map((s) => s.trim()).filter(Boolean);
  if (f.chaves) { const l = lista(f.chaves); if (l.length) { w.push(`e.chave IN (${l.map(() => '?').join(',')})`); p.push(...l); } }
  if (f.excluir) { const l = lista(f.excluir); if (l.length) { w.push(`(e.chave IS NULL OR e.chave NOT IN (${l.map(() => '?').join(',')}))`); p.push(...l); } }
  if (f.placa) { w.push('e.placa LIKE ?'); p.push(`%${String(f.placa).toUpperCase().replace(/[^A-Z0-9]/g, '')}%`); }
  if (f.validacao) { w.push('e.status_validacao = ?'); p.push(f.validacao); }
  if (f.prf) { w.push('e.status_prf = ?'); p.push(f.prf); }
  if (f.triagem) { const l = lista(f.triagem); w.push(`e.triagem IN (${l.map(() => '?').join(',')})`); p.push(...l); }
  if (f.tipo_veiculo) { const l = lista(f.tipo_veiculo); w.push(`e.tipo_veiculo IN (${l.map(() => '?').join(',')})`); p.push(...l); }
  if (f.marca) { w.push('e.marca = ?'); p.push(f.marca); }
  if (f.cor) { w.push('e.cor_veiculo = ?'); p.push(f.cor); }
  if (f.faixa) { w.push('e.faixa = ?'); p.push(Number(f.faixa)); }
  if (f.sentido) { w.push('e.sentido = ?'); p.push(f.sentido); }
  if (f.vel_min) { w.push('e.velocidade >= ?'); p.push(Number(f.vel_min)); }
  if (f.vel_max) { w.push('e.velocidade <= ?'); p.push(Number(f.vel_max)); }
  if (f.placa_corrigida === '1') w.push('e.placa_ocr IS NOT NULL');
  const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
  const size = Math.min(Number(f.size) || 20, 200);
  const page = Math.max(Number(f.page) || 1, 1);
  const total = (await one(`SELECT COUNT(*) n FROM eventos e ${where}`, p)).n;
  const rows = await q(`${EVENT_SELECT} ${where} ORDER BY e.ocorrido_em DESC, e.id DESC LIMIT ? OFFSET ?`, [...p, size, (page - 1) * size]);
  const resumo = await q(`SELECT e.chave, COUNT(*) n, SUM(e.status_validacao='aguardando') aguardando FROM eventos e ${where} GROUP BY e.chave`, p);
  res.json({ total, page, size, items: await attachImages(rows), resumo });
});

/** Valores existentes para os filtros (tipo de veículo, marca, cor, faixa, sentido). */
eventosRouter.get('/opcoes', async (req, res) => {
  const col = async (c) => (await q(`SELECT ${c} v, COUNT(*) n FROM eventos WHERE ${c} IS NOT NULL AND ${c} <> '' GROUP BY ${c} ORDER BY n DESC LIMIT 60`)).map((r) => ({ v: r.v, n: Number(r.n) }));
  res.json({ tipo_veiculo: await col('tipo_veiculo'), marca: await col('marca'), cor: await col('cor_veiculo'), faixa: await col('faixa'), sentido: await col('sentido') });
});

/** Log de alterações de todos os registros (aba "Log de alterações"). */
eventosRouter.get('/log', async (req, res) => {
  const w = [];
  const p = [];
  if (req.query.tipo === 'manual' || !req.query.tipo) w.push("l.usuario_txt <> 'sistema'");
  else if (req.query.tipo !== 'todas') { w.push('l.acao = ?'); p.push(req.query.tipo); }
  if (req.query.usuario) { w.push('l.usuario_txt = ?'); p.push(req.query.usuario); }
  const rows = await q(`SELECT l.*, e.chave, e.placa, a.nome analitico_nome, a.grupo analitico_grupo FROM evento_log l
    JOIN eventos e ON e.id=l.evento_id LEFT JOIN analiticos a ON a.chave=e.chave
    ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY l.criado_em DESC LIMIT 300`, p);
  res.json(rows);
});

eventosRouter.get('/:id', async (req, res) => {
  const e = await getEvento(req.params.id, { withLog: true });
  if (!e) return res.status(404).json({ erro: 'Registro não encontrado' });
  res.json(e);
});

/** Pode alterar o registro (placa, marca do vídeo)? Quem tem Registros "agir" ou quem está com ele na triagem. */
async function podeAlterar(req, res, next) {
  if (pode(req.user, 'registros', 'agir')) return next();
  const e = await one('SELECT triagem_usuario_id FROM eventos WHERE id=?', [req.params.id]);
  if (e && e.triagem_usuario_id === req.user.id) return next();
  return res.status(403).json({ erro: 'Só quem está com o registro na triagem (ou com Registros "agir" no perfil) pode alterá-lo.' });
}

// Corrige a marca da infração no clipe de vídeo. A diferença também ajusta a câmera,
// para os próximos clipes já saírem no ponto certo (atraso do vídeo, relógio da câmera).
eventosRouter.post('/:id/clipe-marca', podeAlterar, async (req, res) => {
  const novo = Math.round(Number(req.body?.offset_s) * 10) / 10;
  if (!Number.isFinite(novo) || novo < 0 || novo > 600) return res.status(400).json({ erro: 'Posição inválida.' });
  const e = await one(`SELECT e.id, e.clipe, e.clipe_offset_s, e.camera_id, c.codigo, c.clipe_ajuste_s
                         FROM eventos e LEFT JOIN cameras c ON c.id = e.camera_id WHERE e.id=?`, [req.params.id]);
  if (!e) return res.status(404).json({ erro: 'Registro não encontrado' });
  if (!e.clipe) return res.status(409).json({ erro: 'Este registro não tem vídeo.' });
  const antes = Number(e.clipe_offset_s || 0);
  const delta = Math.round((novo - antes) * 10) / 10;
  await q('UPDATE eventos SET clipe_offset_s=? WHERE id=?', [novo, e.id]);
  let ajuste = Number(e.clipe_ajuste_s || 0);
  if (e.camera_id && delta && req.body?.aplicar_camera !== false) {
    ajuste = Math.max(-20, Math.min(20, Math.round((ajuste + delta) * 10) / 10));
    await q('UPDATE cameras SET clipe_ajuste_s=? WHERE id=?', [ajuste, e.camera_id]);
  }
  const fmt = (n) => n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  await q('INSERT INTO evento_log (evento_id, usuario_id, usuario_txt, acao, detalhe) VALUES (?,?,?,?,?)',
    [e.id, req.user.id, req.user.usuario, 'Marca do vídeo ajustada',
      `infração aos ${fmt(antes)} s → ${fmt(novo)} s${e.codigo ? ` · próximos clipes da ${e.codigo}: ajuste ${ajuste > 0 ? '+' : ''}${fmt(ajuste)} s` : ''}`]);
  const full = await getEvento(e.id, { withLog: true });
  broadcast('evento_atualizado', { evento: full });
  res.json({ ...full, clipe_ajuste_camera_s: ajuste, codigo_camera: e.codigo });
});

// Validação direta (só com a triagem desligada). Com a triagem ligada, valida-se pela mesa de triagem (routes/triagem.js).
eventosRouter.post('/:id/validar', async (req, res) => {
  if (config.triagemAtiva) return res.status(409).json({ erro: 'A triagem está ligada: valide pela Triagem ao vivo, Passivo ou Revisão.' });
  if (!pode(req.user, 'registros', 'agir')) return res.status(403).json({ erro: 'Seu perfil não pode validar registros.' });
  const e = await one('SELECT id, status_validacao, status_prf FROM eventos WHERE id=?', [req.params.id]);
  if (!e) return res.status(404).json({ erro: 'Registro não encontrado' });
  if (e.status_validacao === 'validado') return res.status(409).json({ erro: 'Registro já validado.' });
  await q("UPDATE eventos SET status_validacao='validado', validado_por=?, validado_em=NOW() WHERE id=?", [req.user.id, e.id]);
  await q('INSERT INTO evento_log (evento_id, usuario_id, usuario_txt, acao, detalhe) VALUES (?,?,?,?,?)',
    [e.id, req.user.id, req.user.usuario, 'Validado', 'Assinatura registrada']);
  if (e.status_prf === 'aguardando') {
    await q("UPDATE eventos SET status_prf='fila', prf_fila_em=NOW(3) WHERE id=?", [e.id]);
    await q("INSERT INTO evento_log (evento_id, usuario_txt, acao) VALUES (?, 'sistema', 'Disponível para a PRF (API)')", [e.id]);
  }
  await validacaoDireta(e.id, req.user);
  avisar();
  const full = await getEvento(e.id, { withLog: true });
  broadcast('evento_atualizado', { evento: full });
  res.json(full);
});

// Áreas ocultadas numa foto (motorista, passageiros). Só muda o que a tela desenha por cima e o que a PRF recebe
// (regra "Enviar à PRF as fotos com as áreas ocultadas"); o arquivo original não é alterado.
eventosRouter.put('/:id/imagens/:img/tarjas', podeAlterar, async (req, res) => {
  const regioes = limparTarjas(req.body?.tarjas);
  if (!regioes) return res.status(400).json({ erro: 'Envie tarjas: [{x,y,w,h}] de 0 a 1.' });
  const img = await one('SELECT id, tarjas FROM evento_imagens WHERE id=? AND evento_id=?', [req.params.img, req.params.id]);
  if (!img) return res.status(404).json({ erro: 'Imagem não encontrada neste registro.' });
  let antes = img.tarjas;
  if (typeof antes === 'string') { try { antes = JSON.parse(antes); } catch { antes = []; } }
  const nAntes = Array.isArray(antes) ? antes.length : 0;
  await q('UPDATE evento_imagens SET tarjas=? WHERE id=?', [regioes.length ? JSON.stringify(regioes) : null, img.id]);
  await q('INSERT INTO evento_log (evento_id, usuario_id, usuario_txt, acao, detalhe) VALUES (?,?,?,?,?)',
    [req.params.id, req.user.id, req.user.usuario, 'Áreas ocultadas na foto', `${regioes.length} área(s) na foto ${img.id} (antes ${nAntes}) · o original não muda`]);
  const full = await getEvento(req.params.id, { withLog: true });
  broadcast('evento_atualizado', { evento: full });
  res.json(full);
});

eventosRouter.post('/:id/placa', podeAlterar, async (req, res) => {
  const placa = String(req.body?.placa || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const motivo = String(req.body?.motivo || 'Leitura OCR incorreta').slice(0, 120);
  if (!PLACA_RX.test(placa)) return res.status(400).json({ erro: 'Formato inválido. Use ABC1D23 ou ABC1234.' });
  const e = await one('SELECT id, placa, placa_ocr, status_prf FROM eventos WHERE id=?', [req.params.id]);
  if (!e) return res.status(404).json({ erro: 'Registro não encontrado' });
  if (e.placa === placa) return res.json(await getEvento(e.id, { withLog: true }));
  await q('UPDATE eventos SET placa=?, placa_ocr=COALESCE(placa_ocr, ?, ?) WHERE id=?', [placa, e.placa, 'NAO_LIDA', e.id]);
  await q('INSERT INTO evento_log (evento_id, usuario_id, usuario_txt, acao, detalhe, motivo) VALUES (?,?,?,?,?,?)',
    [e.id, req.user.id, req.user.usuario, 'Placa corrigida', `${e.placa || 'não lida'} → ${placa}`, motivo]);
  if (e.status_prf === 'enviado') {
    await q("UPDATE eventos SET status_prf='fila', prf_fila_em=NOW(3) WHERE id=?", [e.id]);
    await q("INSERT INTO evento_log (evento_id, usuario_txt, acao, detalhe) VALUES (?, 'sistema', 'Reenvio à PRF agendado', 'Registro alterado após o envio')", [e.id]);
  }
  const full = await getEvento(e.id, { withLog: true });
  broadcast('evento_atualizado', { evento: full });
  res.json(full);
});
