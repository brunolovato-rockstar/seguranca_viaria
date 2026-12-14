import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { q, one } from './db.js';
import { temPermissao } from './permissoes.js';
import { abrirSessao, encerrarSessao, ipDe, navegadorDe, sessaoEmUso, sessoesAbertas, tocarSessao, verificarSessao } from './services/sessoes.js';

const MAX_FALHAS = 5;
const BLOQUEIO_MIN = 15;

export function verifyToken(token) {
  try { return jwt.verify(token, config.jwtSecret); } catch { return null; }
}

// ---------- Perfil de acesso de cada usuário (cache curto: mudança de perfil vale sem novo login) ----------
const cache = new Map(); // id → { em, dados }
const CACHE_MS = 15000;

/** Perfil e permissões atuais do usuário: { ativo, perfil_id, perfil_nome, admin, permissoes } (null = não existe). */
export async function acessoDo(id) {
  const c = cache.get(id);
  if (c && Date.now() - c.em < CACHE_MS) return c.dados;
  const r = await one(`SELECT u.id, u.ativo, u.perfil, u.perfil_id, u.trocar_senha, p.nome perfil_nome, p.admin, p.permissoes
                         FROM usuarios u LEFT JOIN perfis p ON p.id = u.perfil_id WHERE u.id=?`, [id]);
  let dados = null;
  if (r) {
    let perm = r.permissoes;
    if (typeof perm === 'string') { try { perm = JSON.parse(perm); } catch { perm = {}; } }
    // sem perfil ligado (banco antigo antes do db:init): vale o perfil legado
    const admin = r.perfil_id ? !!r.admin : r.perfil === 'admin';
    dados = { ativo: !!r.ativo, trocar_senha: !!r.trocar_senha, perfil_id: r.perfil_id, perfil_nome: r.perfil_nome || (admin ? 'Administrador' : 'Operador'), admin, permissoes: perm || {} };
  }
  cache.set(id, { em: Date.now(), dados });
  return dados;
}
export const esquecerAcessos = () => cache.clear();

/** Junta o perfil ao usuário do token. perfil = 'admin' | 'operador' continua existindo para o código antigo. */
async function completar(user) {
  const a = await acessoDo(user.id);
  if (!a || !a.ativo) return null;
  return { ...user, perfil: a.admin ? 'admin' : 'operador', perfil_id: a.perfil_id, perfil_nome: a.perfil_nome, admin: a.admin, permissoes: a.admin ? {} : a.permissoes, trocar_senha: a.trocar_senha };
}

/** Aceita "Authorization: Bearer" ou ?token= (necessário para <img src> do ao vivo). */
export async function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : req.query.token;
  const user = verifyToken(token);
  if (!user) return res.status(401).json({ erro: 'Sessão expirada. Entre novamente.' });
  try {
    // sessão do login (uma por usuário): encerrada pelo administrador, por logout ou substituída → precisa entrar de novo
    if (user.sid) {
      const v = await verificarSessao(user.sid);
      if (!v.ok) return res.status(401).json({ erro: `Sua sessão foi encerrada: ${v.motivo}. Entre novamente.`, codigo: 'sessao_encerrada' });
      tocarSessao(user.sid);
    } else if (config.sessaoUnica) {
      return res.status(401).json({ erro: 'Por segurança, entre novamente.', codigo: 'sessao_encerrada' }); // token de antes do controle de sessão
    }
    req.user = await completar(user);
    if (req.user) req.user.sid = user.sid || null;
  } catch (e) { return next(e); }
  if (!req.user) return res.status(401).json({ erro: 'Usuário inativo ou removido. Procure o administrador.' });
  // senha inicial (dada pelo administrador): até trocar, só as rotas de /api/auth (trocar a senha, /me, sair)
  if (req.user.trocar_senha && !req.originalUrl.startsWith('/api/auth/')) {
    return res.status(403).json({ erro: 'Troque a sua senha antes de continuar.', codigo: 'trocar_senha' });
  }
  next();
}

/** Regras da senha escolhida pela própria pessoa. Devolve o erro ou null. */
export function regraSenha(nova, { usuario, atual } = {}) {
  if (nova.length < 8) return 'A nova senha precisa ter pelo menos 8 caracteres.';
  if (!/[A-Za-zÀ-ÿ]/.test(nova) || !/\d/.test(nova)) return 'Use letras e números na nova senha.';
  if (atual && nova === atual) return 'A nova senha precisa ser diferente da atual.';
  if (usuario && nova.toLowerCase().includes(String(usuario).toLowerCase())) return 'A senha não pode conter o seu usuário.';
  if (/^pumatronix/i.test(nova) || /^(12345678|senha123|password)/i.test(nova)) return 'Senha fácil demais: escolha outra.';
  return null;
}

/** O usuário (req.user) tem o item no nível pedido? */
export const pode = (user, chave, nivel = 'ver') => temPermissao(user, chave, nivel);

/** Middleware: exige o item no nível pedido. Com vários itens, basta ter um deles. */
export const exige = (chaves, nivel = 'ver') => (req, res, next) => {
  const lista = Array.isArray(chaves) ? chaves : [chaves];
  if (lista.some((k) => pode(req.user, k, nivel))) return next();
  return res.status(403).json({ erro: 'Seu perfil não tem acesso a esta função.' });
};

/** Só perfil administrador (edição de perfis e o que não tem item próprio). */
export function requireAdmin(req, res, next) {
  if (!req.user?.admin) return res.status(403).json({ erro: 'Apenas administradores.' });
  next();
}

async function logAcesso(usuarioId, usuarioTxt, resultado, detalhe, req) {
  await q('INSERT INTO log_acesso (usuario_id, usuario_txt, resultado, detalhe, ip, user_agent) VALUES (?,?,?,?,?,?)', [
    usuarioId, usuarioTxt.slice(0, 60), resultado, detalhe, req.ip, String(req.headers['user-agent'] || '').slice(0, 300),
  ]);
}

export const authRouter = express.Router();

authRouter.post('/login', async (req, res) => {
  const usuario = String(req.body?.usuario || '').trim().toLowerCase();
  const senha = String(req.body?.senha || '');
  if (!usuario || !senha) return res.status(400).json({ erro: 'Informe usuário e senha.' });
  const u = await one('SELECT * FROM usuarios WHERE usuario=?', [usuario]);
  if (!u) {
    await logAcesso(null, usuario, 'falha', 'Usuário inexistente', req);
    return res.status(401).json({ erro: 'Usuário ou senha inválidos.' });
  }
  if (!u.ativo) {
    await logAcesso(u.id, usuario, 'bloqueio', 'Usuário inativo', req);
    return res.status(403).json({ erro: 'Usuário inativo. Procure o administrador.' });
  }
  if (u.bloqueado_ate && new Date(u.bloqueado_ate) > new Date()) {
    await logAcesso(u.id, usuario, 'bloqueio', 'Tentativa durante bloqueio', req);
    return res.status(403).json({ erro: `Conta bloqueada por excesso de tentativas. Tente após ${new Date(u.bloqueado_ate).toLocaleTimeString('pt-BR')}.` });
  }
  const ok = await bcrypt.compare(senha, u.senha_hash);
  if (!ok) {
    const falhas = u.tentativas_falha + 1;
    if (falhas >= MAX_FALHAS) {
      await q(`UPDATE usuarios SET tentativas_falha=0, bloqueado_ate=DATE_ADD(NOW(), INTERVAL ${BLOQUEIO_MIN} MINUTE) WHERE id=?`, [u.id]);
      await logAcesso(u.id, usuario, 'bloqueio', `Bloqueado por ${BLOQUEIO_MIN} min após ${MAX_FALHAS} tentativas`, req);
      return res.status(403).json({ erro: `Conta bloqueada por ${BLOQUEIO_MIN} minutos.` });
    }
    await q('UPDATE usuarios SET tentativas_falha=? WHERE id=?', [falhas, u.id]);
    await logAcesso(u.id, usuario, 'falha', 'Senha incorreta', req);
    return res.status(401).json({ erro: `Usuário ou senha inválidos (${falhas}/${MAX_FALHAS}).` });
  }
  // uma sessão por usuário: com outra em uso (tela aberta ou usada há pouco), o login é recusado
  if (config.sessaoUnica) {
    const s = await sessaoEmUso(u.id);
    if (s) {
      const nav = navegadorDe(s.navegador || '');
      await logAcesso(u.id, usuario, 'bloqueio', `Login recusado: já conectado em ${s.ip || '?'} (${nav})`, req);
      const libera = new Date(new Date(s.ultimo_uso).getTime() + config.sessaoInativaMin * 60000);
      return res.status(409).json({
        erro: `O usuário ${u.usuario} já está conectado em outro lugar (${s.ip || 'IP desconhecido'} · ${nav}). É permitida uma sessão por vez.`,
        codigo: 'sessao_em_uso',
        sessao: { ip: s.ip, navegador: nav, desde: s.criada_em, ultimo_uso: s.ultimo_uso, libera_em: libera, inativa_min: config.sessaoInativaMin, mesmo_ip: s.ip === ipDe(req) },
      });
    }
  }
  await q('UPDATE usuarios SET tentativas_falha=0, bloqueado_ate=NULL, ultimo_acesso=NOW() WHERE id=?', [u.id]);
  const horas = req.body?.manter ? 24 * 7 : 12;
  const sid = await abrirSessao(u.id, req, horas);
  await logAcesso(u.id, usuario, 'sucesso', 'Login', req);
  const payload = { id: u.id, usuario: u.usuario, nome: u.nome, sid };
  const token = jwt.sign(payload, config.jwtSecret, { expiresIn: `${horas}h` });
  cache.delete(u.id);
  res.json({ token, usuario: await completar(payload) });
});

authRouter.post('/logout', requireAuth, async (req, res) => {
  if (req.user.sid) await encerrarSessao(req.user.sid, 'você saiu do sistema');
  await logAcesso(req.user.id, req.user.usuario, 'logout', 'Logout', req);
  res.json({ ok: true });
});

// ---------- sessões abertas (administrador / quem cuida dos usuários) ----------
authRouter.get('/sessoes', requireAuth, exige('usuarios'), async (req, res, next) => {
  try { res.json({ sessao_unica: config.sessaoUnica, inativa_min: config.sessaoInativaMin, sessoes: await sessoesAbertas() }); } catch (e) { next(e); }
});
authRouter.post('/sessoes/:id([0-9a-f]{32})/encerrar', requireAuth, exige('usuarios', 'agir'), async (req, res, next) => {
  try {
    const s = await one('SELECT s.id, s.usuario_id, u.usuario FROM sessoes s JOIN usuarios u ON u.id=s.usuario_id WHERE s.id=? AND s.encerrada_em IS NULL', [req.params.id]);
    if (!s) return res.status(404).json({ erro: 'Sessão já encerrada.' });
    const motivo = `o administrador (${req.user.usuario}) encerrou`;
    await encerrarSessao(s.id, motivo);
    (await import('./ws.js')).derrubarSessao(s.id, motivo); // a tela aberta volta para o login na hora
    await logAcesso(s.usuario_id, s.usuario, 'logout', `Sessão encerrada por ${req.user.usuario}`, req);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

authRouter.get('/me', requireAuth, (req, res) => res.json({ usuario: req.user }));

// Troca da própria senha (menu do usuário, e obrigatória no primeiro acesso com senha inicial)
authRouter.post('/senha', requireAuth, async (req, res, next) => {
  try {
    const atual = String(req.body?.atual || '');
    const nova = String(req.body?.nova || '');
    const u = await one('SELECT id, usuario, nome, senha_hash FROM usuarios WHERE id=?', [req.user.id]);
    if (!u) return res.status(404).json({ erro: 'Usuário não encontrado.' });
    if (!(await bcrypt.compare(atual, u.senha_hash))) {
      await logAcesso(u.id, u.usuario, 'falha', 'Troca de senha: senha atual incorreta', req);
      return res.status(400).json({ erro: 'A senha atual não confere.', campo: 'atual' });
    }
    const problema = regraSenha(nova, { usuario: u.usuario, atual });
    if (problema) return res.status(400).json({ erro: problema, campo: 'nova' });
    await q('UPDATE usuarios SET senha_hash=?, trocar_senha=0, senha_trocada_em=NOW(), tentativas_falha=0, bloqueado_ate=NULL WHERE id=?', [await bcrypt.hash(nova, 10), u.id]);
    cache.delete(u.id);
    await logAcesso(u.id, u.usuario, 'senha', req.user.trocar_senha ? 'Trocou a senha inicial (primeiro acesso)' : 'Trocou a senha', req);
    res.json({ ok: true, usuario: await completar({ id: u.id, usuario: u.usuario, nome: u.nome, sid: req.user.sid || undefined }) });
  } catch (e) { next(e); }
});
