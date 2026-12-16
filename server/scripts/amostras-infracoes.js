// Gera um ZIP com amostras de infrações: até N de cada tipo (padrão 5), de qualquer data, com fotos, clipe e dados.
// Uso (no servidor, na pasta /opt/seguranca-viaria/server, como o usuário do serviço):
//   sudo -u svapp node scripts/amostras-infracoes.js                    5 de cada tipo, fotos com as áreas ocultadas borradas
//   sudo -u svapp node scripts/amostras-infracoes.js --por-tipo 10      10 de cada tipo
//   sudo -u svapp node scripts/amostras-infracoes.js --originais        fotos originais (sem borrar o que o agente ocultou)
//   sudo -u svapp node scripts/amostras-infracoes.js --sem-video        sem os clipes (ZIP bem menor)
//   sudo -u svapp node scripts/amostras-infracoes.js --saida /tmp/x     pasta de saída (padrão /tmp/amostras_infracoes_AAAAMMDD_HHMM)
// Escolha em cada tipo: primeiro os aprovados, depois validados, depois em triagem; descartados só se faltar.
// Dentro de cada grupo, os que têm foto e os mais recentes primeiro. Só lê o banco: não muda nada no sistema.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

try { fs.accessSync('.env', fs.constants.R_OK); } catch (e) {
  if (e.code === 'EACCES') {
    console.error('Sem permissão para ler o .env (é do usuário do serviço). Rode assim:\n  sudo -u svapp node scripts/amostras-infracoes.js');
    process.exit(1);
  }
}

const { config } = await import('../src/config.js');
const { q, pool } = await import('../src/db.js');
const { dosRegistros } = await import('../src/services/enquadramento.js');
const { fotoComTarjas } = await import('../src/services/tarjas.js');

const args = process.argv.slice(2);
const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const porTipo = Math.min(100, Math.max(1, parseInt(arg('--por-tipo'), 10) || 5));
const originais = args.includes('--originais');
const semVideo = args.includes('--sem-video');
const agora = new Date();
const carimbo = `${agora.getFullYear()}${String(agora.getMonth() + 1).padStart(2, '0')}${String(agora.getDate()).padStart(2, '0')}_${String(agora.getHours()).padStart(2, '0')}${String(agora.getMinutes()).padStart(2, '0')}`;
const saida = path.resolve(arg('--saida') || `/tmp/amostras_infracoes_${carimbo}`);
const STORAGE = path.resolve(config.storageDir);

const limpo = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
const dentroDoStorage = (rel) => { const a = path.resolve(STORAGE, rel); return a.startsWith(STORAGE + path.sep) && fs.existsSync(a) ? a : null; };
const dataTxt = (d) => (d ? new Date(d).toLocaleString('pt-BR') : ''); // hora como está no banco (horário de Brasília no servidor)
const csv = (v) => { const s = v == null ? '' : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const SITUACAO = (e) => (e.triagem === 'aprovado' || (e.triagem === 'na' && e.status_validacao === 'validado') ? 'aprovado'
  : e.triagem === 'descartado' || e.status_validacao === 'descartado' ? 'descartado'
    : ['validado', 'revisao'].includes(e.triagem) ? 'validado (aguarda revisão)' : 'em triagem');

console.log(`Amostras: até ${porTipo} de cada tipo de infração${originais ? ' · fotos originais' : ' · fotos com as áreas ocultadas borradas'}${semVideo ? ' · sem vídeo' : ''}`);

const regs = await q(`
  SELECT * FROM (
    SELECT e.id, e.chave, a.nome analitico_nome, e.ocorrido_em, e.placa, e.placa_ocr, e.tipo_veiculo, e.marca, e.cor_veiculo, e.velocidade, e.faixa,
           e.dados, e.triagem, e.status_validacao, e.clipe, e.clipe_offset_s, e.juntado_a, e.validado_em, e.revisado_em,
           c.codigo camera, c.rodovia, c.km, c.pista, c.latitude, c.longitude, c.limite_kmh,
           u.usuario validado_por, r.usuario revisado_por, dm.nome descarte_motivo, e.descarte_obs,
           ROW_NUMBER() OVER (PARTITION BY e.chave ORDER BY
             CASE WHEN e.triagem='aprovado' OR (e.triagem='na' AND e.status_validacao='validado') THEN 0
                  WHEN e.triagem IN ('validado','revisao') THEN 1
                  WHEN e.triagem='descartado' OR e.status_validacao='descartado' THEN 3 ELSE 2 END,
             EXISTS (SELECT 1 FROM evento_imagens i WHERE i.evento_id=e.id) DESC,
             e.ocorrido_em DESC, e.id DESC) n
      FROM eventos e
      JOIN analiticos a ON a.chave=e.chave AND a.infracao=1
      LEFT JOIN cameras c ON c.id=e.camera_id
      LEFT JOIN usuarios u ON u.id=e.validado_por
      LEFT JOIN usuarios r ON r.id=e.revisado_por
      LEFT JOIN descarte_motivos dm ON dm.id=e.descarte_motivo_id
  ) x WHERE x.n <= ? ORDER BY x.analitico_nome, x.n`, [porTipo]);

if (!regs.length) { console.log('Nenhuma infração no banco.'); await pool.end(); process.exit(0); }

const ids = regs.map((r) => r.id);
const imgs = await q(`SELECT id, evento_id, tipo, caminho, tarjas FROM evento_imagens WHERE evento_id IN (${ids.map(() => '?').join(',')})
                       ORDER BY evento_id, FIELD(tipo,'evento','composta','placa'), id`, ids);
const logs = await q(`SELECT evento_id, usuario_txt, acao, detalhe, motivo, criado_em FROM evento_log WHERE evento_id IN (${ids.map(() => '?').join(',')}) ORDER BY evento_id, id`, ids);
const aprovados = regs.filter((r) => SITUACAO(r) !== 'descartado');
const enqs = aprovados.length ? await dosRegistros(aprovados) : new Map();

fs.mkdirSync(saida, { recursive: true });
const linhas = [['tipo', 'id', 'ocorrido_em', 'placa', 'camera', 'rodovia', 'km', 'velocidade_kmh', 'situacao', 'enquadramento', 'fotos', 'video', 'pasta'].join(';')];
const porChave = new Map();
let nFotos = 0, nVideos = 0, falhasFoto = 0;

for (const r of regs) {
  const pastaTipo = `${limpo(r.analitico_nome)}`;
  const pastaRel = path.join(pastaTipo, `${r.id}_${limpo(r.placa || 'sem_placa')}`);
  const pasta = path.join(saida, pastaRel);
  fs.mkdirSync(pasta, { recursive: true });

  // fotos
  const minhas = imgs.filter((i) => Number(i.evento_id) === Number(r.id));
  let k = 0;
  for (const i of minhas) {
    let orig = dentroDoStorage(i.caminho);
    if (!orig) continue;
    let tarjas = i.tarjas;
    if (typeof tarjas === 'string') { try { tarjas = JSON.parse(tarjas); } catch { tarjas = null; } }
    if (!originais && Array.isArray(tarjas) && tarjas.length) {
      try { orig = await fotoComTarjas(orig, i.id, tarjas); } catch (e) { falhasFoto++; console.warn(`  #${r.id}: foto ${i.id} sem borrar não foi incluída (${e.message})`); continue; }
    }
    fs.copyFileSync(orig, path.join(pasta, `foto_${++k}_${limpo(i.tipo)}.jpg`));
    nFotos++;
  }
  // clipe
  let video = '';
  if (!semVideo && r.clipe) {
    const v = dentroDoStorage(r.clipe);
    if (v) { fs.copyFileSync(v, path.join(pasta, 'video.mp4')); video = 'video.mp4'; nVideos++; }
  }
  // dados
  let dados = r.dados;
  if (typeof dados === 'string') { try { dados = JSON.parse(dados); } catch { dados = null; } }
  const situacao = SITUACAO(r);
  const enq = enqs.get(Number(r.id)) || [];
  const reg = {
    id: r.id, tipo: r.chave, tipo_nome: r.analitico_nome, situacao,
    ocorrido_em: dataTxt(r.ocorrido_em), placa: r.placa || null, placa_ocr: r.placa_ocr && r.placa_ocr !== 'NAO_LIDA' ? r.placa_ocr : null,
    veiculo: { tipo: r.tipo_veiculo, marca: r.marca, cor: r.cor_veiculo }, velocidade_kmh: r.velocidade == null ? null : Number(r.velocidade), faixa: r.faixa,
    camera: r.camera, rodovia: r.rodovia, km: r.km == null ? null : Number(r.km), sentido: r.pista, latitude: r.latitude == null ? null : Number(r.latitude), longitude: r.longitude == null ? null : Number(r.longitude),
    limite_kmh: dados?.vel_media?.limite_kmh ?? (['velocidade', 'devagar'].includes(r.chave) ? r.limite_kmh : null),
    velocidade_media: dados?.vel_media ? { trecho: dados.vel_media.trecho_nome, distancia_m: dados.vel_media.distancia_m, tempo_s: dados.vel_media.tempo_s, velocidade_kmh: dados.vel_media.velocidade } : null,
    enquadramentos: situacao === 'descartado' ? [] : enq,
    descarte: situacao === 'descartado' ? { motivo: r.descarte_motivo, observacao: r.descarte_obs, juntado_a: r.juntado_a } : null,
    validado_por: r.validado_por, validado_em: dataTxt(r.validado_em), revisado_por: r.revisado_por, revisado_em: dataTxt(r.revisado_em),
    fotos: k, video: video || null, video_infracao_s: video ? Number(r.clipe_offset_s) : null,
    historico: logs.filter((l) => Number(l.evento_id) === Number(r.id)).map((l) => ({ em: dataTxt(l.criado_em), por: l.usuario_txt, acao: l.acao, detalhe: l.detalhe, motivo: l.motivo })),
  };
  fs.writeFileSync(path.join(pasta, 'dados.json'), JSON.stringify(reg, null, 2));
  linhas.push([r.analitico_nome, r.id, reg.ocorrido_em, r.placa, r.camera, r.rodovia, reg.km, reg.velocidade_kmh, situacao,
    enq.map((x) => x.artigo).join(' + '), k, video ? 'sim' : 'não', pastaRel.replace(/\\/g, '/')].map(csv).join(';'));
  porChave.set(r.analitico_nome, (porChave.get(r.analitico_nome) || 0) + 1);
}

fs.writeFileSync(path.join(saida, 'resumo.csv'), '﻿' + linhas.join('\r\n') + '\r\n'); // BOM: o Excel abre com acentos
fs.writeFileSync(path.join(saida, 'LEIAME.txt'), [
  'Amostras de infrações · Segurança Viária (Pumatronix)',
  `Gerado em ${dataTxt(agora)} · até ${porTipo} por tipo · ${regs.length} registros`,
  '',
  'Uma pasta por tipo de infração; dentro, uma pasta por registro (número_placa) com:',
  '  foto_N_*.jpg  fotos do registro' + (originais ? ' (originais)' : ' (áreas ocultadas pelo agente já borradas)'),
  '  video.mp4     clipe da infração, quando houver',
  '  dados.json    dados do registro, enquadramento e histórico',
  'resumo.csv      lista de tudo (abre no Excel)',
  '',
  'Situação: aprovado = confirmado na triagem · validado = aguarda a 2ª etapa · em triagem = ainda não decidido · descartado = não confirmado.',
].join('\r\n'));
await pool.end();

console.log('\nPor tipo:');
for (const [nome, n] of porChave) console.log(`  ${String(n).padStart(3)}  ${nome}${n < porTipo ? '   (só havia esses)' : ''}`);
console.log(`\n${regs.length} registros · ${nFotos} fotos · ${nVideos} vídeos${falhasFoto ? ` · ${falhasFoto} foto(s) não borradas ficaram de fora` : ''}`);

// compacta
const zip = `${saida}.zip`;
const z = spawnSync('zip', ['-rq', zip, path.basename(saida)], { cwd: path.dirname(saida), stdio: 'inherit' });
if (z.status === 0) {
  console.log(`\nZIP: ${zip} (${(fs.statSync(zip).size / 1048576).toFixed(1)} MB)`);
} else {
  const t = spawnSync('tar', ['-czf', `${saida}.tar.gz`, path.basename(saida)], { cwd: path.dirname(saida), stdio: 'inherit' });
  console.log(t.status === 0 ? `\n(sem o comando zip; gerado ${saida}.tar.gz · para ter .zip: sudo apt install -y zip)` : `\nPasta pronta (não compactada): ${saida}`);
}
