// Canal de sugestões, melhorias e problemas: qualquer usuário logado envia pelo botão "Sugestões" do topo;
// quem tem o item "Sugestões e melhorias" vê todas, responde e muda o status. O autor acompanha em "Minhas".
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { q, one } from '../db.js';
import { config } from '../config.js';
import { pode, exige } from '../auth.js';
import { broadcast } from '../ws.js';
import { planilha } from '../services/xlsx.js';

export const sugestoesRouter = express.Router();

const TIPOS = { melhoria: 'Melhoria', problema: 'Problema', duvida: 'Dúvida' };
const STATUS = { nova: 'Nova', analise: 'Em análise', planejada: 'Planejada', feita: 'Feita', descartada: 'Descartada' };
const MAX_IMG = 2 * 1024 * 1024; // 2 MB depois de decodificar

const envolve = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    if (!e.status) console.error('[sugestoes]', e);
    res.status(e.status || 500).json({ erro: e.status ? e.message : `Erro interno: ${e.message}` });
  }
};
const erro = (status, message) => Object.assign(new Error(message), { status });
const json = (v) => { if (v == null || typeof v === 'object') return v; try { return JSON.parse(v); } catch { return null; } };
const linha = (r) => ({ ...r, contexto: json(r.contexto), imagem_url: r.imagem ? `/media/${r.imagem}` : null });

/** Avisa as telas: contador de novas (menu) e respostas para o autor. */
async function avisar(usuarioId = null) {
  const r = await one("SELECT COUNT(*) n FROM sugestoes WHERE status='nova'");
  broadcast('sugestoes', { novas: Number(r.n), usuario_id: usuarioId });
}

/** Guarda o print (data URL png/jpeg/webp) e devolve o caminho relativo ao storage. */
function salvarImagem(dataUrl, id) {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) throw erro(400, 'O print precisa ser uma imagem PNG, JPG ou WebP.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_IMG) throw erro(400, 'O print passou de 2 MB. Recorte ou mande uma imagem menor.');
  const d = new Date();
  const rel = path.posix.join('sugestoes', `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, `${id}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`);
  const abs = path.join(config.storageDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  return rel;
}

// contadores do topo e do menu: novas (para quem cuida) e respostas que o autor ainda não viu
sugestoesRouter.get('/resumo', envolve(async (req, res) => {
  const minhas = await one('SELECT COUNT(*) n FROM sugestoes WHERE usuario_id=? AND autor_viu=0', [req.user.id]);
  const novas = pode(req.user, 'sugestoes') ? Number((await one("SELECT COUNT(*) n FROM sugestoes WHERE status='nova'")).n) : null;
  res.json({ nao_vistas: Number(minhas.n), novas });
}));

// enviar (qualquer usuário logado)
sugestoesRouter.post('/', envolve(async (req, res) => {
  const { tipo, texto, tela, rota, imagem, contexto } = req.body || {};
  const t = String(texto || '').trim();
  if (t.length < 5) throw erro(400, 'Escreva a sugestão (pelo menos algumas palavras).');
  if (t.length > 4000) throw erro(400, 'Texto muito longo (máximo 4.000 caracteres).');
  const ctx = { ...(typeof contexto === 'object' && contexto ? contexto : {}), perfil: req.user.perfil_nome || null };
  const r = await q('INSERT INTO sugestoes (usuario_id, usuario_txt, tipo, tela, rota, texto, contexto, criado_em) VALUES (?,?,?,?,?,?,?,?)', [
    req.user.id, req.user.usuario, TIPOS[tipo] ? tipo : 'melhoria', String(tela || '').slice(0, 120) || null, String(rota || '').slice(0, 200) || null, t, JSON.stringify(ctx), new Date(),
  ]);
  const id = r.insertId;
  if (imagem) {
    try { await q('UPDATE sugestoes SET imagem=? WHERE id=?', [salvarImagem(imagem, id), id]); } catch (e) { await q('DELETE FROM sugestoes WHERE id=?', [id]); throw e; }
  }
  await avisar();
  res.json(linha(await one('SELECT * FROM sugestoes WHERE id=?', [id])));
}));

// as minhas (e marca as respostas como vistas)
sugestoesRouter.get('/minhas', envolve(async (req, res) => {
  const rows = await q('SELECT * FROM sugestoes WHERE usuario_id=? ORDER BY id DESC LIMIT 100', [req.user.id]);
  if (rows.some((r) => !r.autor_viu)) await q('UPDATE sugestoes SET autor_viu=1 WHERE usuario_id=? AND autor_viu=0', [req.user.id]);
  res.json(rows.map(linha));
}));

// todas (quem cuida do canal)
function filtros(qs) {
  const w = ['1=1']; const p = [];
  if (qs.status && STATUS[qs.status]) { w.push('s.status=?'); p.push(qs.status); }
  if (qs.tipo && TIPOS[qs.tipo]) { w.push('s.tipo=?'); p.push(qs.tipo); }
  if (qs.q) { w.push('(s.texto LIKE ? OR s.tela LIKE ? OR s.usuario_txt LIKE ? OR s.resposta LIKE ?)'); const l = `%${String(qs.q).slice(0, 80)}%`; p.push(l, l, l, l); }
  return { W: w.join(' AND '), p };
}
const SELECT = 'SELECT s.*, u.nome usuario_nome FROM sugestoes s LEFT JOIN usuarios u ON u.id=s.usuario_id';

sugestoesRouter.get('/', exige('sugestoes'), envolve(async (req, res) => {
  const { W, p } = filtros(req.query);
  const rows = await q(`${SELECT} WHERE ${W} ORDER BY FIELD(s.status,'nova','analise','planejada','feita','descartada'), s.id DESC LIMIT 500`, p);
  const cont = await q('SELECT status, COUNT(*) n FROM sugestoes GROUP BY status');
  res.json({ itens: rows.map(linha), contagem: Object.fromEntries(cont.map((c) => [c.status, Number(c.n)])) });
}));

sugestoesRouter.patch('/:id(\\d+)', exige('sugestoes', 'agir'), envolve(async (req, res) => {
  const s = await one('SELECT * FROM sugestoes WHERE id=?', [req.params.id]);
  if (!s) throw erro(404, 'Sugestão não encontrada.');
  const status = STATUS[req.body?.status] ? req.body.status : s.status;
  const resposta = req.body?.resposta === undefined ? s.resposta : (String(req.body.resposta || '').trim().slice(0, 1000) || null);
  const mudou = status !== s.status || (resposta || '') !== (s.resposta || '');
  if (mudou) {
    await q('UPDATE sugestoes SET status=?, resposta=?, respondido_por=?, respondido_em=?, autor_viu=0 WHERE id=?', [status, resposta, req.user.usuario, new Date(), s.id]);
    await avisar(s.usuario_id);
  }
  res.json(linha(await one(`${SELECT} WHERE s.id=?`, [s.id])));
}));

sugestoesRouter.get('/exportar.xlsx', exige('sugestoes'), envolve(async (req, res) => {
  const { W, p } = filtros(req.query);
  const rows = await q(`${SELECT} WHERE ${W} ORDER BY s.id`, p);
  const buf = planilha({ abas: [{ nome: 'Sugestões', colunas: [
    { titulo: '#', tipo: 'numero', largura: 6 }, { titulo: 'Enviada em', tipo: 'data', largura: 19 }, { titulo: 'Tipo', largura: 11 }, { titulo: 'Tela', largura: 22 },
    { titulo: 'Quem enviou', largura: 22 }, { titulo: 'Usuário', largura: 14 }, { titulo: 'Perfil', largura: 20 }, { titulo: 'Texto', largura: 70 }, { titulo: 'Tem print', largura: 9 },
    { titulo: 'Status', largura: 12 }, { titulo: 'Resposta', largura: 50 }, { titulo: 'Respondido por', largura: 14 }, { titulo: 'Respondido em', tipo: 'data', largura: 19 },
  ], linhas: rows.map((r) => {
    const c = json(r.contexto) || {};
    return [r.id, r.criado_em, TIPOS[r.tipo], r.tela || '', r.usuario_nome || r.usuario_txt, r.usuario_txt, c.perfil || '', r.texto, r.imagem ? 'sim' : '',
      STATUS[r.status], r.resposta || '', r.respondido_por || '', r.respondido_em];
  }) }] });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="sugestoes_${new Date().toISOString().slice(0, 10)}.xlsx"`);
  res.send(buf);
}));
