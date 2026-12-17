// Zera os REGISTROS para recomeçar (ex.: câmera mudou de lugar) e mantém toda a configuração.
// Faça antes o backup:  sudo bash /opt/seguranca-viaria/deploy/linux/backup-completo.sh
// Uso (no servidor, com o sistema PARADO):
//   sudo systemctl stop seguranca-viaria
//   cd /opt/seguranca-viaria/server && sudo -u svapp node scripts/zerar-registros.js            mostra o que vai apagar e pede "ZERAR"
//   sudo -u svapp node scripts/zerar-registros.js --gravacoes                                    apaga também as gravações manuais do Ao Vivo
//   sudo systemctl start seguranca-viaria
//
// Apaga: infrações e leituras (eventos), fotos, vídeos, histórico, enquadramentos marcados, lotes, passagens e pares da
//        velocidade média, dados do SAT, envios brutos, telemetria e log da API da PRF.
// Mantém: câmeras, trechos, analíticos, enquadramentos e motivos, usuários e perfis, configurações, tokens da PRF,
//         log de acesso e sugestões.
// A numeração NÃO recomeça (DELETE, não TRUNCATE): um registro novo nunca repete o id de um que a PRF já coletou.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import readline from 'node:readline/promises';

try { fs.accessSync('.env', fs.constants.R_OK); } catch (e) {
  if (e.code === 'EACCES') { console.error('Sem permissão para ler o .env. Rode assim:\n  sudo -u svapp node scripts/zerar-registros.js'); process.exit(1); }
}
const { config } = await import('../src/config.js');
const { q, pool } = await import('../src/db.js');
const comGravacoes = process.argv.includes('--gravacoes');

// o sistema precisa estar parado: senão continua gravando enquanto apaga
const ligado = await new Promise((ok) => {
  const r = http.get({ host: '127.0.0.1', port: config.port, path: '/api/health', timeout: 2000 }, (res) => { res.resume(); ok(true); });
  r.on('error', () => ok(false)); r.on('timeout', () => { r.destroy(); ok(false); });
});
if (ligado) {
  console.error(`O sistema está rodando (porta ${config.port}). Pare antes:\n  sudo systemctl stop seguranca-viaria`);
  await pool.end(); process.exit(1);
}

// ordem: filhos antes dos pais (as chaves estrangeiras apagam em cascata, mas assim fica explícito)
const TABELAS = ['evento_enquadramentos', 'evento_imagens', 'evento_log', 'trecho_pares', 'passagens', 'eventos', 'lotes',
  'eventos_brutos', 'sat_passagens', 'sat_agregado', 'telemetria', 'telemetria_cameras', 'api_log', ...(comGravacoes ? ['gravacoes'] : [])];
const ST = path.resolve(config.storageDir);
const anos = fs.existsSync(ST) ? fs.readdirSync(ST).filter((n) => /^\d{4}$/.test(n)) : [];
const PASTAS = [...anos, 'clipes', path.join('tmp', 'passagens'), path.join('cache', 'tarjas'), ...(comGravacoes ? ['gravacoes'] : [])]
  .map((p) => path.join(ST, p)).filter((p) => fs.existsSync(p));

function tamanho(p) {
  let t = 0;
  for (const d of fs.readdirSync(p, { withFileTypes: true })) {
    const f = path.join(p, d.name);
    if (d.isDirectory()) t += tamanho(f); else if (d.isFile()) t += fs.statSync(f).size;
  }
  return t;
}

console.log('\nVai apagar:');
for (const t of TABELAS) {
  const r = await q(`SELECT COUNT(*) n FROM \`${t}\``).catch(() => null);
  if (r) console.log(`  ${t.padEnd(22)} ${Number(r[0].n).toLocaleString('pt-BR')} linhas`);
}
let bytes = 0;
for (const p of PASTAS) { const b = tamanho(p); bytes += b; console.log(`  ${path.relative(ST, p).padEnd(22)} ${(b / 1073741824).toFixed(1)} GB`); }
const [ult] = await q('SELECT COALESCE(MAX(id),0) n FROM eventos');
console.log(`\nMantém câmeras, trechos, analíticos, enquadramentos, motivos, usuários, configurações e tokens da PRF.`);
console.log(`Os próximos registros continuam a numeração (depois do #${ult.n}).${comGravacoes ? '' : ' As gravações manuais ficam (use --gravacoes para apagar).'}`);
console.log(`Libera ~${(bytes / 1073741824).toFixed(1)} GB no disco.\n`);

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const resp = await rl.question('Já fez o backup? Para apagar, digite ZERAR: ');
rl.close();
if (resp.trim() !== 'ZERAR') { console.log('Nada foi apagado.'); await pool.end(); process.exit(0); }

for (const t of TABELAS) {
  let total = 0;
  for (;;) { // aos poucos: tabelas grandes (SAT) não travam nem estouram o log do banco
    const r = await q(`DELETE FROM \`${t}\` LIMIT 50000`).catch((e) => { console.warn(`  ${t}: ${e.message}`); return { affectedRows: 0 }; });
    total += r.affectedRows;
    if (r.affectedRows < 50000) break;
  }
  console.log(`  ${t}: ${total.toLocaleString('pt-BR')} apagadas`);
}
await q("UPDATE passagens SET fotos_tmp=NULL").catch(() => {});
for (const p of PASTAS) {
  if (p === path.join(ST, 'clipes')) { // mantém a pasta (e o clipe de teste do Diagnóstico)
    for (const n of fs.readdirSync(p)) if (n !== 'teste') fs.rmSync(path.join(p, n), { recursive: true, force: true });
  } else fs.rmSync(p, { recursive: true, force: true });
  console.log(`  ${path.relative(ST, p)}: apagada`);
}
await pool.end();
console.log('\nPronto. Ligue o sistema:  sudo systemctl start seguranca-viaria');
