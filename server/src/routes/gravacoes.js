// Gravações de vídeo sob demanda: iniciar/parar no Ao Vivo, listar, baixar e excluir.
import express from 'express';
import { q } from '../db.js';
import { requireAdmin } from '../auth.js';
import { loadCamera } from '../services/cameraManager.js';
import { iniciarGravacao, pararGravacao, excluirGravacao, gravacoesAtivas, linhaGravacao } from '../services/gravacao.js';
import { config } from '../config.js';

export const gravacoesRouter = express.Router();

const envolve = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ erro: e.message }); }
};

gravacoesRouter.get('/', envolve(async (req, res) => {
  const where = [];
  const args = [];
  if (req.query.camera_id) { where.push('g.camera_id=?'); args.push(Number(req.query.camera_id)); }
  if (req.query.de) { where.push('g.inicio >= ?'); args.push(req.query.de); }
  if (req.query.ate) { where.push('g.inicio < DATE_ADD(?, INTERVAL 1 DAY)'); args.push(req.query.ate); }
  const lim = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
  const rows = await q(
    `SELECT g.*, c.codigo AS camera_codigo, c.nome AS camera_nome
       FROM gravacoes g JOIN cameras c ON c.id = g.camera_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY g.inicio DESC LIMIT ${lim}`, args);
  for (const r of rows) r.url = r.arquivo && r.status === 'concluida' ? `/media/${r.arquivo}` : null;
  res.json({ items: rows, max_min: config.gravacaoMaxMin, retencao_dias: config.gravacaoRetencaoDias });
}));

gravacoesRouter.get('/ativas', (req, res) => res.json({ items: gravacoesAtivas(), max_min: config.gravacaoMaxMin }));

gravacoesRouter.post('/iniciar', envolve(async (req, res) => {
  const cam = await loadCamera(Number(req.body?.camera_id));
  res.json(await iniciarGravacao(cam, req.user, req.body?.descricao));
}));

gravacoesRouter.post('/:id/parar', envolve(async (req, res) => {
  res.json(await pararGravacao(Number(req.params.id), req.user));
}));

gravacoesRouter.put('/:id', envolve(async (req, res) => {
  await q('UPDATE gravacoes SET descricao=? WHERE id=?', [String(req.body?.descricao || '').slice(0, 300) || null, Number(req.params.id)]);
  res.json(await linhaGravacao(Number(req.params.id)));
}));

gravacoesRouter.delete('/:id', requireAdmin, envolve(async (req, res) => {
  await excluirGravacao(Number(req.params.id));
  res.json({ ok: true });
}));
