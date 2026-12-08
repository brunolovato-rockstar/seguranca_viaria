// Sessões de login (uma por usuário quando config.sessaoUnica está ligada). Regras: docs/TRIAGEM.md, "Perfis e menu".
// - Login cria a sessão (id vai no JWT como "sid"). Logout, administrador ou um novo login a encerram.
// - "Em uso" = não encerrada, não expirada e com uso nos últimos config.sessaoInativaMin minutos.
//   Cada requisição renova o uso (no máximo 1 gravação por minuto) e a tela aberta (WebSocket) renova a cada minuto.
// - Novo login com outra sessão em uso: recusado. Sem uso há mais que o limite: a antiga é encerrada e o login segue.
import crypto from 'node:crypto';
import { q, one } from '../db.js';
import { config } from '../config.js';

const toques = new Map(); // sid → ms da última gravação de ultimo_uso
const estado = new Map(); // sid → { em, ok, motivo } (cache curto: cada requisição não vai ao banco)
const ESTADO_MS = 10000;

export const ipDe = (req) => String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '').split(',')[0].trim().replace(/^::ffff:/, '');
export const navegadorDe = (ua = '') => {
  const n = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
  const so = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return so ? `${n} · ${so}` : n;
};

/** A sessão do usuário que ainda está em uso (ou null). */
export async function sessaoEmUso(usuarioId) {
  const agora = new Date();
  return one(`SELECT * FROM sessoes WHERE usuario_id=? AND encerrada_em IS NULL AND expira_em > ? AND ultimo_uso >= ?
               ORDER BY ultimo_uso DESC LIMIT 1`, [usuarioId, agora, new Date(agora - config.sessaoInativaMin * 60000)]);
}

/** Cria a sessão do login. Com sessão única, encerra as antigas (só chega aqui se nenhuma estava em uso). */
export async function abrirSessao(usuarioId, req, horas) {
  const agora = new Date();
  if (config.sessaoUnica) {
    const antigas = await q('SELECT id FROM sessoes WHERE usuario_id=? AND encerrada_em IS NULL', [usuarioId]);
    if (antigas.length) {
      await q('UPDATE sessoes SET encerrada_em=?, motivo=? WHERE usuario_id=? AND encerrada_em IS NULL', [agora, 'ficou sem uso e o mesmo usuário entrou em outro lugar', usuarioId]);
      for (const a of antigas) estado.delete(a.id);
    }
  }
  const id = crypto.randomBytes(16).toString('hex');
  await q('INSERT INTO sessoes (id, usuario_id, criada_em, ultimo_uso, expira_em, ip, navegador) VALUES (?,?,?,?,?,?,?)', [
    id, usuarioId, agora, agora, new Date(agora.getTime() + horas * 3600000), ipDe(req).slice(0, 64), String(req.headers['user-agent'] || '').slice(0, 300),
  ]);
  toques.set(id, Date.now());
  return id;
}

/** A sessão do token ainda vale? { ok, motivo }. */
export async function verificarSessao(sid) {
  const c = estado.get(sid);
  if (c && Date.now() - c.em < ESTADO_MS) return c;
  const r = await one('SELECT encerrada_em, motivo, expira_em FROM sessoes WHERE id=?', [sid]);
  const v = !r ? { ok: false, motivo: 'sessão não encontrada' }
    : r.encerrada_em ? { ok: false, motivo: r.motivo || 'sessão encerrada' }
      : new Date(r.expira_em) <= new Date() ? { ok: false, motivo: 'sessão expirada' } : { ok: true };
  estado.set(sid, { ...v, em: Date.now() });
  return v;
}

/** Marca uso (no máximo uma gravação por minuto por sessão). */
export function tocarSessao(sid, forcar = false) {
  const t = toques.get(sid) || 0;
  if (!forcar && Date.now() - t < 60000) return;
  toques.set(sid, Date.now());
  q('UPDATE sessoes SET ultimo_uso=? WHERE id=? AND encerrada_em IS NULL', [new Date(), sid]).catch(() => {});
}

export async function encerrarSessao(sid, motivo) {
  await q('UPDATE sessoes SET encerrada_em=?, motivo=? WHERE id=? AND encerrada_em IS NULL', [new Date(), String(motivo).slice(0, 160), sid]);
  estado.delete(sid); toques.delete(sid);
}

/** Sessões abertas (para o administrador): em uso ou paradas, ainda não encerradas nem expiradas. */
export async function sessoesAbertas() {
  const agora = new Date();
  const rows = await q(`SELECT s.id, s.usuario_id, u.usuario, u.nome, s.criada_em, s.ultimo_uso, s.ip, s.navegador FROM sessoes s JOIN usuarios u ON u.id=s.usuario_id
                         WHERE s.encerrada_em IS NULL AND s.expira_em > ? ORDER BY s.ultimo_uso DESC LIMIT 500`, [agora]);
  const limite = agora - config.sessaoInativaMin * 60000;
  return rows.map((r) => ({ ...r, navegador: navegadorDe(r.navegador || ''), em_uso: new Date(r.ultimo_uso).getTime() >= limite }));
}
