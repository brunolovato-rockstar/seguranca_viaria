// Tela Sistema → Integração PRF (só administrador): tokens de acesso da API, fila e consultas recentes.
import express from 'express';
import crypto from 'node:crypto';
import { q, one } from '../db.js';
import { exige } from '../auth.js';
import { hashToken } from './prf.js';
import { config } from '../config.js';

export const integracaoRouter = express.Router();
integracaoRouter.use(exige('integracao_prf', 'agir'));

integracaoRouter.get('/', async (req, res) => {
  const tokens = await q(`SELECT t.id, t.nome, t.prefixo, t.criado_em, t.ultimo_uso, t.ultimo_ip, t.consultas, t.revogado_em, u.usuario AS criado_por
                            FROM api_tokens t LEFT JOIN usuarios u ON u.id=t.criado_por ORDER BY t.revogado_em IS NOT NULL, t.criado_em DESC`);
  const [fila] = await q(`SELECT
      SUM(e.status_prf='fila') AS na_fila,
      SUM(e.status_prf='enviado') AS entregues,
      SUM(e.status_prf='aguardando' AND e.triagem IN ('aprovado','descartado')) AS no_lote,
      SUM(e.status_prf IN ('fila','enviado') AND e.status_validacao='descartado') AS descartados
    FROM eventos e JOIN analiticos a ON a.chave=e.chave AND a.infracao=1`);
  const hoje = await one("SELECT COUNT(DISTINCT evento_id) n FROM evento_log WHERE acao='Entregue à PRF' AND criado_em >= CURDATE()").catch(() => ({ n: null }));
  const log = await q(`SELECT l.id, l.em, l.ip, l.rota, l.qtd, l.status, l.ms, t.nome AS token
                         FROM api_log l LEFT JOIN api_tokens t ON t.id=l.token_id ORDER BY l.id DESC LIMIT 30`);
  res.json({
    tokens,
    fila: { na_fila: Number(fila.na_fila || 0), entregues: Number(fila.entregues || 0), no_lote: Number(fila.no_lote || 0), descartados: Number(fila.descartados || 0), entregues_hoje: hoje?.n == null ? null : Number(hoje.n) },
    midia: !!config.prfMidia,
    log,
  });
});

integracaoRouter.post('/tokens', async (req, res) => {
  const nome = String(req.body?.nome || '').trim().slice(0, 80);
  if (!nome) return res.status(400).json({ erro: 'Dê um nome ao token (ex.: PRF – Superintendência PR).' });
  const token = `sv_${crypto.randomBytes(24).toString('base64url')}`;
  const r = await q('INSERT INTO api_tokens (nome, prefixo, token_hash, criado_por) VALUES (?,?,?,?)', [nome, token.slice(0, 10), hashToken(token), req.user.id]);
  console.warn(`[api-prf] ${req.user.usuario} gerou o token "${nome}" (#${r.insertId})`);
  res.json({ id: r.insertId, nome, token }); // o token só aparece nesta resposta: no banco fica só o hash
});

integracaoRouter.delete('/tokens/:id', async (req, res) => {
  const t = await one('SELECT id, nome FROM api_tokens WHERE id=? AND revogado_em IS NULL', [Number(req.params.id)]);
  if (!t) return res.status(404).json({ erro: 'Token não encontrado ou já revogado.' });
  await q('UPDATE api_tokens SET revogado_em=NOW() WHERE id=?', [t.id]);
  console.warn(`[api-prf] ${req.user.usuario} revogou o token "${t.nome}" (#${t.id})`);
  res.json({ ok: true });
});
