// Cria os usuários da PRF (lista enviada pelo Deleon em 08/12/2026) com o perfil Agente.
// Uso (no servidor, na pasta /opt/seguranca-viaria/server, como o usuário do serviço):
//   sudo -u svapp node scripts/usuarios-prf.js --senha <senha inicial>   cria quem ainda não existe
//   sudo -u svapp node scripts/usuarios-prf.js --senha <senha> --resetar-senha   também volta a senha de quem já existe
//   sudo -u svapp node scripts/usuarios-prf.js --senha <senha> --exigir-troca    quem já existe troca a senha no próximo acesso
//   sudo -u svapp node scripts/usuarios-prf.js --senha <senha> --perfil "Supervisor de triagem"
// Login = parte do e-mail antes do @ (ex.: danilo.carvalho). Rodar de novo não duplica nada.
// A senha não fica no código: vai pela linha de comando. Quem é criado aqui troca a senha no primeiro acesso.
import 'dotenv/config';
import fs from 'node:fs';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';

const USUARIOS = [ // nome (pode corrigir depois na tela Usuários e perfis), e-mail funcional
  ['Danilo Carvalho', 'danilo.carvalho@prf.gov.br'],
  ['Rafael Silva', 'rafael.tsilva@prf.gov.br'],
  ['Danielle Piazza', 'danielle.piazza@prf.gov.br'],
  ['Aline Braunstein', 'aline.braunstein@prf.gov.br'],
  ['Alberto Torres', 'alberto.torres@prf.gov.br'],
  ['Luiz do Nascimento', 'luiz.donascimento@prf.gov.br'],
  ['Elieser Hirye', 'elieser.hirye@prf.gov.br'],
  ['Emerson Deleon', 'emerson.deleon@prf.gov.br'],
  ['Renato Perez', 'renato.perez@prf.gov.br'],
];

const args = process.argv.slice(2);
const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const senha = arg('--senha');
const perfilNome = arg('--perfil') || 'Agente';
const resetar = args.includes('--resetar-senha');
const exigir = args.includes('--exigir-troca'); // quem já existe também troca a senha no próximo acesso
if (!senha || senha.length < 6) {
  console.error('Informe a senha inicial (mín. 6 caracteres): node scripts/usuarios-prf.js --senha <senha>');
  process.exit(1);
}

// No servidor o .env é do usuário do serviço (svapp, permissão 600): rodando como outro usuário, a senha do banco não é lida
try { fs.accessSync('.env', fs.constants.R_OK); } catch (e) {
  if (e.code === 'EACCES') {
    console.error('Sem permissão para ler o .env (é do usuário do serviço). Rode assim:\n  sudo -u svapp node scripts/usuarios-prf.js --senha <senha>');
    process.exit(1);
  }
}

const conn = await mysql.createConnection({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'seguranca_viaria',
});

const [[perfil]] = await conn.query('SELECT id, nome, admin FROM perfis WHERE nome=?', [perfilNome]);
if (!perfil) {
  const [ps] = await conn.query('SELECT nome FROM perfis ORDER BY id');
  console.error(`Perfil "${perfilNome}" não existe. Perfis: ${ps.map((p) => p.nome).join(', ')}`);
  await conn.end(); process.exit(1);
}

const hash = await bcrypt.hash(senha, 10);
const res = [];
for (const [nome, emailBruto] of USUARIOS) {
  const email = emailBruto.replace(/\s+/g, '').toLowerCase();
  const usuario = email.split('@')[0];
  const [[ja]] = await conn.query('SELECT id, ativo FROM usuarios WHERE usuario=?', [usuario]);
  if (!ja) {
    await conn.query('INSERT INTO usuarios (usuario, nome, email, perfil, perfil_id, senha_hash, trocar_senha) VALUES (?,?,?,?,?,?,1)',
      [usuario, nome, email, perfil.admin ? 'admin' : 'operador', perfil.id, hash]);
    res.push([usuario, email, 'criado']);
  } else if (resetar) {
    await conn.query('UPDATE usuarios SET senha_hash=?, tentativas_falha=0, bloqueado_ate=NULL, ativo=1, trocar_senha=1 WHERE id=?', [hash, ja.id]);
    res.push([usuario, email, 'já existia: senha redefinida (troca no próximo acesso)']);
  } else if (exigir) {
    await conn.query('UPDATE usuarios SET trocar_senha=1 WHERE id=?', [ja.id]);
    res.push([usuario, email, 'já existia: vai trocar a senha no próximo acesso']);
  } else {
    res.push([usuario, email, `já existia: não mexido${ja.ativo ? '' : ' (está inativo)'}`]);
  }
}
await conn.end();

console.log(`\nPerfil: ${perfil.nome}\n`);
const w = Math.max(...res.map((r) => r[0].length));
for (const [u, e, s] of res) console.log(`  ${u.padEnd(w)}  ${e.padEnd(30)}  ${s}`);
console.log(`\n${res.filter((r) => r[2] === 'criado').length} criado(s). Login = usuário acima; a senha é a informada em --senha.`);
