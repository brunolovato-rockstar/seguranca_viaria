// Cria o banco, as tabelas, o catálogo de analíticos, o usuário admin e a CAM-01 (túnel).
// Uso: npm run db:init     (pode rodar de novo: não apaga dados)
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { encrypt } from '../src/crypto.js';
import { PERFIS_PADRAO } from '../src/permissoes.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const dbDir = path.resolve(dir, '../../db');
const name = process.env.DB_NAME || 'seguranca_viaria';

const conn = await mysql.createConnection({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  multipleStatements: true,
});

console.log(`→ Banco "${name}"`);
await conn.query(`CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
await conn.query(`USE \`${name}\``);

console.log('→ Tabelas (db/schema.sql)');
await conn.query(fs.readFileSync(path.join(dbDir, 'schema.sql'), 'utf8'));
// colunas novas em bancos já existentes (MySQL não tem ADD COLUMN IF NOT EXISTS)
const addCol = async (tabela, coluna, def) => {
  const [[c]] = await conn.query('SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND COLUMN_NAME=?', [name, tabela, coluna]);
  if (!c.n) { await conn.query(`ALTER TABLE \`${tabela}\` ADD COLUMN \`${coluna}\` ${def}`); console.log(`→ Coluna ${tabela}.${coluna} criada`); return true; }
  return false;
};
await addCol('analiticos', 'laboratorio', 'TINYINT(1) NOT NULL DEFAULT 0');
// valor novo num ENUM existente
const addEnum = async (tabela, coluna, valor, def) => {
  const [[c]] = await conn.query('SELECT COLUMN_TYPE t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND COLUMN_NAME=?', [name, tabela, coluna]);
  if (c && !c.t.includes(`'${valor}'`)) { await conn.query(`ALTER TABLE \`${tabela}\` MODIFY \`${coluna}\` ${def}`); console.log(`→ ${tabela}.${coluna} aceita '${valor}'`); }
};
await addEnum('cameras', 'acesso', 'itscam_rest', "ENUM('http_api','sdk','itsapi_push','itscam_rest') NOT NULL DEFAULT 'http_api'");
await addCol('cameras', 'chave_envio', 'VARCHAR(40) NULL UNIQUE');
await addEnum('cameras', 'acesso', 'itscam_sat', "ENUM('http_api','sdk','itsapi_push','itscam_rest','itscam_sat') NOT NULL DEFAULT 'http_api'");
await addCol('cameras', 'limite_kmh', 'INT UNSIGNED NULL');
await addCol('cameras', 'zona_m', 'DECIMAL(4,1) NULL');
await addEnum('eventos', 'origem', 'itscam', "ENUM('http_api','itsapi','mock','itscam') NOT NULL");
await addEnum('log_acesso', 'resultado', 'senha', "ENUM('sucesso','falha','bloqueio','logout','senha') NOT NULL");
await addEnum('eventos_brutos', 'origem', 'itscam', "ENUM('http_api','itsapi','mock','itscam') NOT NULL");
await addCol('analiticos', 'execucao', "ENUM('camera','servidor') NOT NULL DEFAULT 'camera'");
await addCol('analiticos', 'gatilho', 'VARCHAR(300) NULL');
// Histórico do veículo: busca das passagens pela placa
{
  const [[ix]] = await conn.query("SELECT COUNT(*) n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=? AND TABLE_NAME='passagens' AND INDEX_NAME='ix_pass_placa'", [name]);
  if (!ix.n) { await conn.query('ALTER TABLE passagens ADD INDEX ix_pass_placa (placa, ocorrido_em)'); console.log('→ Índice passagens.ix_pass_placa criado'); }
}
// Clipe de vídeo automático da infração
await addCol('eventos', 'clipe', 'VARCHAR(200) NULL');
await addCol('eventos', 'clipe_offset_s', 'DECIMAL(5,1) NULL');
await addCol('cameras', 'clipe_ajuste_s', 'DECIMAL(4,1) NOT NULL DEFAULT 0'); // correção da marca da infração no clipe (aprendida)
await addCol('eventos', 'clipe_bytes', 'INT UNSIGNED NULL');
// Integração PRF: momento em que o registro ficou disponível para a API (validação ou reenvio após correção)
await addCol('eventos', 'prf_fila_em', 'DATETIME(3) NULL');
{
  const [[ix]] = await conn.query("SELECT COUNT(*) n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=? AND TABLE_NAME='eventos' AND INDEX_NAME='ix_ev_prf_fila'", [name]);
  if (!ix.n) { await conn.query('ALTER TABLE eventos ADD INDEX ix_ev_prf_fila (prf_fila_em)'); console.log('→ Índice eventos.ix_ev_prf_fila criado'); }
  const [r] = await conn.query("UPDATE eventos SET prf_fila_em = COALESCE(validado_em, recebido_em) WHERE prf_fila_em IS NULL AND status_prf IN ('fila','enviado')");
  if (r.affectedRows) console.log(`→ ${r.affectedRows} registro(s) já validados liberados para a API da PRF`);
}

// ---------- Perfis de acesso (docs/TRIAGEM.md, "Perfis e menu") ----------
await addCol('usuarios', 'perfil_id', 'INT UNSIGNED NULL');
for (const p of PERFIS_PADRAO) { // só cria o que falta: perfil já existente pode ter sido editado na tela
  const [[ja]] = await conn.query('SELECT id FROM perfis WHERE nome=?', [p.nome]);
  if (!ja) {
    await conn.query('INSERT INTO perfis (nome, descricao, admin, permissoes, sistema) VALUES (?,?,?,?,1)', [p.nome, p.descricao, p.admin, JSON.stringify(p.permissoes)]);
    console.log(`→ Perfil "${p.nome}" criado`);
  }
}
const [[pAdm]] = await conn.query("SELECT id FROM perfis WHERE nome='Administrador'");
const [[pOp]] = await conn.query("SELECT id FROM perfis WHERE nome='Operador'");
{
  const [r] = await conn.query("UPDATE usuarios SET perfil_id = IF(perfil='admin', ?, ?) WHERE perfil_id IS NULL", [pAdm.id, pOp.id]);
  if (r.affectedRows) console.log(`→ ${r.affectedRows} usuário(s) ligados ao perfil Administrador/Operador`);
}

// ---------- Triagem de infrações (docs/TRIAGEM.md) ----------
const temCol = async (tabela, coluna) => (await conn.query('SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND COLUMN_NAME=?', [name, tabela, coluna]))[0][0].n > 0;
const triagemNova = !(await temCol('eventos', 'triagem'));
await addCol('eventos', 'triagem', "ENUM('na','fila','analise','pendente','validado','revisao','aprovado','descartado') NOT NULL DEFAULT 'na'");
await addCol('eventos', 'triagem_usuario_id', 'INT UNSIGNED NULL');
await addCol('eventos', 'triagem_origem', "ENUM('aovivo','passivo') NULL");
await addCol('eventos', 'triagem_desde', 'DATETIME(3) NULL');
await addCol('eventos', 'triagem_evitar_id', 'INT UNSIGNED NULL');
await addCol('eventos', 'devolucoes', 'SMALLINT UNSIGNED NOT NULL DEFAULT 0');
await addCol('eventos', 'revisado_por', 'INT UNSIGNED NULL');
await addCol('eventos', 'revisado_em', 'DATETIME NULL');
await addCol('eventos', 'descarte_motivo_id', 'INT UNSIGNED NULL');
await addCol('eventos', 'descarte_obs', 'VARCHAR(300) NULL');
await addCol('eventos', 'lote_id', 'INT UNSIGNED NULL');
await addCol('evento_log', 'estado_de', 'VARCHAR(20) NULL');
await addCol('evento_log', 'estado_para', 'VARCHAR(20) NULL');
await addCol('evento_log', 'duracao_s', 'DECIMAL(10,1) NULL');
await addCol('evento_imagens', 'tarjas', 'JSON NULL'); // áreas ocultadas na imagem (motorista, passageiros)
await addCol('eventos', 'juntado_a', 'BIGINT UNSIGNED NULL'); // mesma passagem (enquadramentos)
await addCol('eventos', 'enq_definido', 'TINYINT(1) NOT NULL DEFAULT 0'); // o agente mexeu no enquadramento
await addCol('lotes', 'confirmado_em', 'DATETIME NULL'); // API PRF: confirmação de recebimento do lote
await addCol('lotes', 'confirmado_por', 'VARCHAR(80) NULL');
// troca de senha no primeiro acesso: quem ainda não entrou nenhuma vez (senha inicial dada por alguém) troca ao entrar
if (await addCol('usuarios', 'trocar_senha', 'TINYINT(1) NOT NULL DEFAULT 0')) {
  const [r] = await conn.query('UPDATE usuarios SET trocar_senha=1 WHERE ultimo_acesso IS NULL');
  if (r.affectedRows) console.log(`→ ${r.affectedRows} usuário(s) que nunca entraram vão trocar a senha no primeiro acesso`);
}
await addCol('usuarios', 'senha_trocada_em', 'DATETIME NULL');
for (const [ix, def] of [['ix_ev_triagem', '(triagem, ocorrido_em)'], ['ix_ev_lote', '(lote_id)']]) {
  const [[c]] = await conn.query("SELECT COUNT(*) n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=? AND TABLE_NAME='eventos' AND INDEX_NAME=?", [name, ix]);
  if (!c.n) { await conn.query(`ALTER TABLE eventos ADD INDEX ${ix} ${def}`); console.log(`→ Índice eventos.${ix} criado`); }
}
if (triagemNova) { // registros que já existiam: aguardando vão para o passivo; validados contam como aprovados (já foram para a PRF)
  const [r] = await conn.query(`UPDATE eventos e JOIN analiticos a ON a.chave=e.chave AND a.infracao=1
     SET e.triagem = CASE e.status_validacao WHEN 'validado' THEN 'aprovado' WHEN 'descartado' THEN 'descartado' ELSE 'pendente' END,
         e.triagem_desde = COALESCE(e.validado_em, e.recebido_em)`);
  console.log(`→ Triagem: ${r.affectedRows} infração(ões) existentes classificadas (aguardando → passivo)`);
}
{
  const [[m]] = await conn.query('SELECT COUNT(*) n FROM descarte_motivos');
  if (!m.n) {
    const MOTIVOS = [ // nome, grupo, erro do analítico, exige texto
      ['Leitura de placa', 'imagem', 0, 0], ['Imagem incompatível', 'imagem', 0, 0], ['Vídeo não conclusivo', 'video', 0, 0],
      ['Infração não confirmada', 'analitico', 1, 0], ['Veículo oficial ou de emergência', 'regra', 0, 0],
      ['Duplicado (mesmo veículo e infração)', 'sistema', 0, 0], ['Imagem com falha (escura, borrada, corte)', 'camera', 0, 0], ['Outro', 'outros', 0, 1],
    ];
    for (const [i, x] of MOTIVOS.entries()) await conn.query('INSERT INTO descarte_motivos (nome, grupo, erro_analitico, exige_texto, ordem) VALUES (?,?,?,?,?)', [...x, (i + 1) * 10]);
    console.log(`→ ${MOTIVOS.length} motivos de descarte pré-cadastrados`);
  }
}

{ // motivo novo: conferência do veículo com o cadastro (Renavam)
  const [[v]] = await conn.query("SELECT COUNT(*) n FROM descarte_motivos WHERE nome='Veículo não confere com o cadastro'");
  if (!v.n) { await conn.query("INSERT INTO descarte_motivos (nome, grupo, erro_analitico, exige_texto, ordem) VALUES ('Veículo não confere com o cadastro', 'regra', 0, 0, 25)"); console.log('→ Motivo "Veículo não confere com o cadastro" criado'); }
}

{ // motivo do "juntar" (mesma passagem): o registro juntado sai como descartado com este motivo
  const [[j]] = await conn.query("SELECT COUNT(*) n FROM descarte_motivos WHERE nome='Juntado a outro registro (mesma passagem)'");
  if (!j.n) { await conn.query("INSERT INTO descarte_motivos (nome, grupo, erro_analitico, exige_texto, ordem) VALUES ('Juntado a outro registro (mesma passagem)', 'sistema', 0, 0, 65)"); console.log('→ Motivo "Juntado a outro registro (mesma passagem)" criado'); }
}

console.log('→ Analíticos e códigos (db/seed.sql)');
await conn.query(fs.readFileSync(path.join(dbDir, 'seed.sql'), 'utf8'));

{ // Enquadramentos provisórios (artigos do CTB, sem código): só na primeira vez. Depois a lista é da tela
  // Triagem → Regras e motivos → Enquadramentos (dá para colar a lista oficial da PRF com os códigos).
  const [[n]] = await conn.query('SELECT COUNT(*) n FROM enquadramentos');
  if (!n.n) {
    const ENQ = [ // ref, artigo, descrição, gravidade
      ['167c', 'Art. 167', 'Deixar o condutor de usar o cinto de segurança', 'grave'],
      ['167p', 'Art. 167', 'Deixar o passageiro de usar o cinto de segurança', 'grave'],
      ['252pu', 'Art. 252, parágrafo único', 'Dirigir segurando ou manuseando telefone celular', 'gravissima'],
      ['252vi', 'Art. 252, VI', 'Dirigir utilizando-se de fones nos ouvidos conectados a aparelhagem sonora ou de telefone celular', 'media'],
      ['252v', 'Art. 252, V', 'Dirigir com apenas uma das mãos (exceto para sinais, mudar marcha ou acionar equipamentos)', 'media'],
      ['244i', 'Art. 244, I', 'Conduzir motocicleta sem usar capacete de segurança', 'gravissima'],
      ['244ii', 'Art. 244, II', 'Conduzir motocicleta transportando passageiro sem capacete de segurança', 'gravissima'],
      ['244v', 'Art. 244, V', 'Conduzir motocicleta transportando criança menor de 10 anos ou que não tenha condições de cuidar da própria segurança', 'gravissima'],
      ['231vii', 'Art. 231, VII', 'Transitar com lotação excedente', 'media'],
      ['218i', 'Art. 218, I', 'Transitar em velocidade superior à máxima permitida em até 20%', 'media'],
      ['218ii', 'Art. 218, II', 'Transitar em velocidade superior à máxima permitida em mais de 20% até 50%', 'grave'],
      ['218iii', 'Art. 218, III', 'Transitar em velocidade superior à máxima permitida em mais de 50%', 'gravissima'],
      ['219', 'Art. 219', 'Transitar em velocidade inferior à metade da máxima estabelecida para a via', 'media'],
      ['186i', 'Art. 186, I', 'Transitar pela contramão em vias com duplo sentido de circulação (exceto para ultrapassar)', 'grave'],
      ['186ii', 'Art. 186, II', 'Transitar pela contramão em vias com sinalização de sentido único de circulação', 'gravissima'],
      ['203v', 'Art. 203, V', 'Ultrapassar pela contramão onde houver linha contínua (simples ou dupla) amarela', 'gravissima'],
      ['181xviii', 'Art. 181, XVIII', 'Estacionar em local e horário proibidos especificamente pela sinalização', 'media'],
      ['168', 'Art. 168', 'Transportar crianças em veículo automotor sem observância das normas de segurança', 'gravissima'],
      ['230ii', 'Art. 230, II', 'Conduzir o veículo transportando passageiros em compartimento de carga', 'gravissima'],
      ['192', 'Art. 192', 'Deixar de guardar distância de segurança lateral e frontal', 'grave'],
      ['185ii', 'Art. 185, II', 'Deixar de conservar nas faixas da direita os veículos lentos e de maior porte', 'media'],
    ];
    const ids = {};
    for (const [i, [ref, art, desc, grav]] of ENQ.entries()) {
      const [r] = await conn.query('INSERT INTO enquadramentos (ref, artigo, descricao, gravidade, ordem) VALUES (?,?,?,?,?)', [ref, art, desc, grav, (i + 1) * 10]);
      ids[ref] = r.insertId;
    }
    const V = (min, max) => JSON.stringify({ excesso_min: min, excesso_max: max });
    const LIG = [ // analítico, ref, padrão, regra
      ['cinto', '167c', 1], ['cinto', '167p', 0], ['passageiro', '167p', 1],
      ['celular', '252pu', 1], ['celular', '252vi', 0], ['fumar', '252v', 1],
      ['capacete', '244i', 1], ['capacete', '244ii', 0], ['sobrecarga', '231vii', 1],
      ['velocidade', '218i', 1, V(null, 20)], ['velocidade', '218ii', 1, V(20, 50)], ['velocidade', '218iii', 1, V(50, null)],
      ['vel_media', '218i', 1, V(null, 20)], ['vel_media', '218ii', 1, V(20, 50)], ['vel_media', '218iii', 1, V(50, null)],
      ['devagar', '219', 1], ['contramao', '186i', 1], ['contramao', '186ii', 0], ['faixa', '203v', 1], ['estacionamento', '181xviii', 1],
      ['crianca_banco', '168', 1], ['cacamba', '230ii', 1], ['crianca_moto', '244v', 1], ['distancia_seg', '192', 1], ['faixa_direita', '185ii', 1],
    ];
    const [an] = await conn.query('SELECT chave FROM analiticos');
    const existe = new Set(an.map((a) => a.chave));
    for (const [chave, ref, padrao, regra = null] of LIG) {
      if (existe.has(chave)) await conn.query('INSERT IGNORE INTO analitico_enquadramentos (chave, enquadramento_id, padrao, regra) VALUES (?,?,?,?)', [chave, ids[ref], padrao, regra]);
    }
    console.log(`→ ${ENQ.length} enquadramentos provisórios (CTB, sem código) e vínculos com os analíticos`);
  }
}

const adminUser = (process.env.ADMIN_USER || 'admin').toLowerCase();
const [[admin]] = await conn.query('SELECT id FROM usuarios WHERE usuario=?', [adminUser]);
if (!admin) {
  await conn.query('INSERT INTO usuarios (usuario, nome, perfil, perfil_id, senha_hash) VALUES (?,?,?,?,?)',
    [adminUser, 'Administrador', 'admin', pAdm.id, await bcrypt.hash(process.env.ADMIN_PASSWORD || 'admin123', 10)]);
  console.log(`→ Usuário criado: ${adminUser} / ${process.env.ADMIN_PASSWORD || 'admin123'}`);
} else {
  console.log(`→ Usuário ${adminUser} já existe`);
}

if (process.env.CAM1_URL) {
  const [[cam]] = await conn.query("SELECT id FROM cameras WHERE codigo='CAM-01'");
  if (!cam) {
    await conn.query(
      "INSERT INTO cameras (codigo, nome, finalidade, url_base, usuario, senha_enc, acesso, modo_eventos, canal, rodovia, rtsp_url) VALUES ('CAM-01',?, 'custom', ?, ?, ?, 'http_api', 'attachFileProc', 1, 'BR-376', ?)",
      [process.env.CAM1_NOME || 'Câmera da rua (túnel)', process.env.CAM1_URL, process.env.CAM1_USER || 'admin', encrypt(process.env.CAM1_PASSWORD || ''), process.env.CAM1_RTSP_URL || null],
    );
    console.log(`→ Câmera CAM-01 cadastrada em ${process.env.CAM1_URL}`);
  } else {
    // CAM-01 já existe: completa só o que estiver vazio (não sobrescreve o que foi editado na tela)
    const [[c1]] = await conn.query("SELECT id, senha_enc, rtsp_url FROM cameras WHERE codigo='CAM-01'");
    if (!c1.senha_enc && process.env.CAM1_PASSWORD) {
      await conn.query('UPDATE cameras SET usuario=?, senha_enc=? WHERE id=?', [process.env.CAM1_USER || 'admin', encrypt(process.env.CAM1_PASSWORD), c1.id]);
      console.log('→ CAM-01: senha da câmera gravada a partir do .env');
    }
    if (!c1.rtsp_url && process.env.CAM1_RTSP_URL) {
      await conn.query('UPDATE cameras SET rtsp_url=? WHERE id=?', [process.env.CAM1_RTSP_URL, c1.id]);
      console.log('→ CAM-01: URL RTSP gravada a partir do .env');
    }
    console.log('→ CAM-01 já existe (demais dados: edite pela tela Câmeras)');
  }
  // localização da CAM-01 (mapa): CAM1_LAT / CAM1_LNG no .env
  if (process.env.CAM1_LAT && process.env.CAM1_LNG) {
    const lat = Number(process.env.CAM1_LAT).toFixed(6), lng = Number(process.env.CAM1_LNG).toFixed(6);
    const [r] = await conn.query("UPDATE cameras SET latitude=?, longitude=? WHERE codigo='CAM-01' AND (latitude IS NULL OR longitude IS NULL OR latitude<>? OR longitude<>?)", [lat, lng, lat, lng]);
    if (r.affectedRows) console.log(`→ CAM-01: localização ${lat}, ${lng} gravada (mapa)`);
  }
}

await conn.end();
console.log('\nPronto. Agora: npm run dev');
