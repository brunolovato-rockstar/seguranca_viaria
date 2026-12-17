// Sistema → Armazenamento e backup (só administrador). Regras: services/backup.js
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { exige } from '../auth.js';
import * as B from '../services/backup.js';

export const backupRouter = express.Router();
backupRouter.use(exige('configuracoes', 'agir'));
const envolve = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { if (!res.headersSent) res.status(e.status || 500).json({ erro: e.message }); console[e.status ? 'warn' : 'error']('[backup]', e.message); }
};

backupRouter.get('/', envolve(async (req, res) => res.json({ ...(await B.ocupacao({ forcar: !!req.query.forcar })), trabalho: B.trabalho(), externo: B.EXTERNO })));
backupRouter.get('/andamento', envolve(async (req, res) => res.json({ trabalho: B.trabalho(), backups: await B.listarBackups() })));
backupRouter.post('/', envolve(async (req, res) => res.json(await B.gerarBackup({ meses: req.body?.meses, video: req.body?.video !== false }, req.user))));

// download (aceita Range: o navegador retoma). Baixou até o último byte → marca como baixado.
backupRouter.get('/:id/arquivo/:nome', envolve(async (req, res) => {
  const arq = B.arquivoParaBaixar(req.params.id, req.params.nome);
  const tam = fs.statSync(arq).size;
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  const vaiAteOFim = !m || !m[2] || Number(m[2]) >= tam - 1;
  res.on('finish', () => {
    if (vaiAteOFim && [200, 206].includes(res.statusCode) && req.params.nome !== 'sha256.txt') {
      try { B.marcarBaixado(req.params.id, req.params.nome, req.user.usuario); } catch { /* ok */ }
    }
  });
  res.download(arq, path.basename(arq));
}));
backupRouter.post('/:id/baixado', envolve(async (req, res) => res.json(B.marcarBaixado(req.params.id, req.body?.nome || null, req.user.usuario))));
backupRouter.post('/meses/:mes/apagar', envolve(async (req, res) => res.json(await B.apagarMes(req.params.mes, String(req.body?.confirmacao || ''), req.user, { vencidos: req.body?.vencidos === true }))));
backupRouter.delete('/:id/arquivos', envolve(async (req, res) => res.json(B.removerArquivos(req.params.id, req.user))));
backupRouter.post('/:id/restaurar', envolve(async (req, res) => res.json(await B.restaurar(req.params.id, String(req.body?.mes || ''), req.user))));
