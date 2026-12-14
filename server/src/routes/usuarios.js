// Sistema → Usuários (e a aba Perfis). Regras em docs/TRIAGEM.md, "Perfis e menu".
// Quem não é administrador só dá a alguém um perfil que não passe do seu (o supervisor monta a própria equipe).
import express from 'express';
import bcrypt from 'bcryptjs';
import { q, one } from '../db.js';
import { exige, requireAdmin, esquecerAcessos } from '../auth.js';
import { ITENS, normalizarPermissoes, contem } from '../permissoes.js';

export const usuariosRouter = express.Router();

const envolve = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Já existe um cadastro com este nome.' });
    if (!e.status) console.error('[usuarios]', e);
    res.status(e.status || 500).json({ erro: e.status ? e.message : `Erro interno: ${e.message}` });
  }
};
const erro = (status, msg) => Object.assign(new Error(msg), { status });
const lerPerfil = (p) => {
  if (!p) return null;
  let perm = p.permissoes;
  if (typeof perm === 'string') { try { perm = JSON.parse(perm); } catch { perm = {}; } }
  return { ...p, admin: !!p.admin, sistema: !!p.sistema, permissoes: perm || {} };
};
const perfilPorId = async (id) => lerPerfil(await one('SELECT * FROM perfis WHERE id=?', [id]));

/** Quem está editando pode dar este perfil? */
async function podeDar(req, perfilId) {
  const p = await perfilPorId(perfilId);
  if (!p) throw erro(400, 'Escolha um perfil.');
  if (!contem(req.user, p)) throw erro(403, `O perfil "${p.nome}" tem acessos que o seu não tem: só um administrador pode dá-lo.`);
  return p;
}

usuariosRouter.get('/usuarios', exige('usuarios'), envolve(async (req, res) => {
  res.json(await q(`SELECT u.id, u.usuario, u.nome, u.email, u.perfil_id, p.nome perfil_nome, p.admin perfil_admin, u.ativo, u.ultimo_acesso, u.criado_em, u.bloqueado_ate, u.trocar_senha, u.senha_trocada_em
                      FROM usuarios u LEFT JOIN perfis p ON p.id=u.perfil_id ORDER BY u.usuario`));
}));

usuariosRouter.post('/usuarios', exige('usuarios', 'agir'), envolve(async (req, res) => {
  const { usuario, nome, email, perfil_id: perfilId, senha, trocar_senha: trocar } = req.body || {};
  if (!usuario || !senha || String(senha).length < 6) throw erro(400, 'Informe usuário e senha (mín. 6 caracteres).');
  const p = await podeDar(req, perfilId);
  await q('INSERT INTO usuarios (usuario, nome, email, perfil, perfil_id, senha_hash, trocar_senha) VALUES (?,?,?,?,?,?,?)',
    [String(usuario).trim().toLowerCase(), nome || usuario, email || null, p.admin ? 'admin' : 'operador', p.id, await bcrypt.hash(String(senha), 10), trocar === false ? 0 : 1]);
  console.warn(`[usuários] ${req.user.usuario}: criou ${usuario} (${p.nome})`);
  res.status(201).json({ ok: true });
}));

usuariosRouter.put('/usuarios/:id(\\d+)', exige('usuarios', 'agir'), envolve(async (req, res) => {
  const alvo = await one('SELECT u.*, p.admin perfil_admin, p.permissoes perfil_perm FROM usuarios u LEFT JOIN perfis p ON p.id=u.perfil_id WHERE u.id=?', [req.params.id]);
  if (!alvo) throw erro(404, 'Usuário não encontrado.');
  // não mexe em quem tem mais acesso que você
  if (alvo.perfil_id && !contem(req.user, lerPerfil({ admin: alvo.perfil_admin, permissoes: alvo.perfil_perm }))) throw erro(403, 'Este usuário tem acessos que o seu perfil não tem.');
  const b = req.body || {};
  const set = {};
  if (b.nome != null) set.nome = String(b.nome).slice(0, 120) || alvo.nome;
  if (b.email !== undefined) set.email = b.email ? String(b.email).slice(0, 160) : null;
  if (b.perfil_id != null && Number(b.perfil_id) !== alvo.perfil_id) {
    if (alvo.id === req.user.id) throw erro(400, 'Você não pode trocar o seu próprio perfil.');
    const p = await podeDar(req, b.perfil_id);
    set.perfil_id = p.id; set.perfil = p.admin ? 'admin' : 'operador';
  }
  if (b.ativo != null) {
    if (alvo.id === req.user.id && !b.ativo) throw erro(400, 'Você não pode desativar o seu próprio usuário.');
    set.ativo = b.ativo ? 1 : 0;
  }
  if (b.senha) {
    if (String(b.senha).length < 6) throw erro(400, 'Senha com no mínimo 6 caracteres.');
    set.senha_hash = await bcrypt.hash(String(b.senha), 10); set.tentativas_falha = 0; set.bloqueado_ate = null;
    // senha dada pelo administrador a outra pessoa: ela troca no próximo acesso (a menos que ele desmarque)
    if (alvo.id !== req.user.id) set.trocar_senha = b.trocar_senha === false ? 0 : 1;
  }
  if (b.desbloquear) { set.tentativas_falha = 0; set.bloqueado_ate = null; }
  const cols = Object.keys(set);
  if (cols.length) await q(`UPDATE usuarios SET ${cols.map((c) => `\`${c}\`=?`).join(', ')} WHERE id=?`, [...cols.map((c) => set[c]), alvo.id]);
  esquecerAcessos();
  console.warn(`[usuários] ${req.user.usuario}: alterou ${alvo.usuario} (${cols.filter((c) => c !== 'senha_hash').join(', ')}${set.senha_hash ? ', senha' : ''})`);
  res.json({ ok: true });
}));

// ---------- perfis ----------
usuariosRouter.get('/perfis', exige('usuarios'), envolve(async (req, res) => {
  const rows = await q('SELECT p.*, (SELECT COUNT(*) FROM usuarios u WHERE u.perfil_id=p.id) usuarios FROM perfis p ORDER BY p.admin DESC, p.sistema DESC, p.id');
  res.json({ itens: ITENS, perfis: rows.map((r) => ({ ...lerPerfil(r), usuarios: Number(r.usuarios), pode_dar: contem(req.user, lerPerfil(r)) })) });
}));

function perfilDoCorpo(b = {}) {
  const nome = String(b.nome || '').trim().slice(0, 60);
  if (!nome) throw erro(400, 'Informe o nome do perfil.');
  return { nome, descricao: b.descricao ? String(b.descricao).slice(0, 200) : null, permissoes: normalizarPermissoes(b.permissoes) };
}
usuariosRouter.post('/perfis', requireAdmin, envolve(async (req, res) => {
  const p = perfilDoCorpo(req.body);
  const r = await q('INSERT INTO perfis (nome, descricao, admin, permissoes) VALUES (?,?,0,?)', [p.nome, p.descricao, JSON.stringify(p.permissoes)]);
  console.warn(`[perfis] ${req.user.usuario}: criou o perfil "${p.nome}"`);
  res.status(201).json({ id: r.insertId });
}));
usuariosRouter.put('/perfis/:id(\\d+)', requireAdmin, envolve(async (req, res) => {
  const atual = await perfilPorId(req.params.id);
  if (!atual) throw erro(404, 'Perfil não encontrado.');
  const p = perfilDoCorpo(req.body);
  if (atual.admin) { // o perfil administrador sempre tem tudo: só nome e descrição mudam
    await q('UPDATE perfis SET nome=?, descricao=? WHERE id=?', [p.nome, p.descricao, atual.id]);
  } else await q('UPDATE perfis SET nome=?, descricao=?, permissoes=? WHERE id=?', [p.nome, p.descricao, JSON.stringify(p.permissoes), atual.id]);
  esquecerAcessos();
  console.warn(`[perfis] ${req.user.usuario}: alterou o perfil "${p.nome}"`);
  res.json({ ok: true });
}));
usuariosRouter.delete('/perfis/:id(\\d+)', requireAdmin, envolve(async (req, res) => {
  const atual = await perfilPorId(req.params.id);
  if (!atual) throw erro(404, 'Perfil não encontrado.');
  if (atual.sistema) throw erro(409, 'Perfil que veio com o sistema: edite as permissões em vez de excluir.');
  const [{ n }] = await q('SELECT COUNT(*) n FROM usuarios WHERE perfil_id=?', [atual.id]);
  if (Number(n)) throw erro(409, `${n} usuário(s) usam este perfil. Troque o perfil deles antes de excluir.`);
  await q('DELETE FROM perfis WHERE id=?', [atual.id]);
  console.warn(`[perfis] ${req.user.usuario}: excluiu o perfil "${atual.nome}"`);
  res.json({ ok: true });
}));
