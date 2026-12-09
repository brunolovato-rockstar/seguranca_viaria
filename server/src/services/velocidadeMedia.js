// Velocidade média: placa lida na câmera A (entrada) e depois na B (saída) de um trecho.
//   velocidade média = distância do trecho ÷ (hora em B − hora em A)
// Toda leitura de placa nas câmeras de um trecho vira uma "passagem" (só texto, 48 h). A foto fica num
// cache temporário e só é guardada se a passagem virar prova de infração. Quando a média passa do
// limite + tolerância: grava as duas passagens como registros LPR (com foto) e a infração ligada a elas.
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { q, one } from '../db.js';
import { broadcast } from '../ws.js';

const TMP = 'tmp/passagens';
const V_MAX_PLAUSIVEL = 300;      // km/h: abaixo deste tempo de percurso é leitura errada, não carro
const DEDUP_S = 10;               // a mesma câmera manda a placa duas vezes (passagem + infração): ignora
const RETER_PASSAGENS_H = 48;
const RETER_PARES_DIAS = 180;

let trechos = [];
let camerasDeTrecho = new Set();
let carregadoEm = 0;

export async function carregarTrechos(force = false) {
  if (!force && Date.now() - carregadoEm < 30000) return trechos;
  trechos = await q(`SELECT t.*, ce.codigo cam_entrada_codigo, cs.codigo cam_saida_codigo
                       FROM trechos t JOIN cameras ce ON ce.id = t.cam_entrada_id JOIN cameras cs ON cs.id = t.cam_saida_id
                      WHERE t.ativo = 1`);
  camerasDeTrecho = new Set(trechos.flatMap((t) => [t.cam_entrada_id, t.cam_saida_id]));
  carregadoEm = Date.now();
  return trechos;
}

const normPlaca = (p) => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const placaValida = (p) => /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(p);

// Confusões comuns do OCR: um caractere trocado por um destes ainda conta como a mesma placa (marcado "aproximado")
const PARECIDOS = [['O', '0'], ['D', '0'], ['Q', '0'], ['I', '1'], ['L', '1'], ['B', '8'], ['S', '5'], ['Z', '2'], ['G', '6'], ['T', '7'], ['A', '4']];
const parecido = (a, b) => a === b || PARECIDOS.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
function quaseIgual(a, b) {
  if (a.length !== b.length) return false;
  let dif = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (!parecido(a[i], b[i]) || ++dif > 1) return false;
  }
  return dif === 1;
}

const diaPath = (d) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('/');

/**
 * Chamado pelo ingest para todo evento com placa.
 * eventoId: quando o evento já virou registro (infração da câmera ou ANPR gravado), a passagem aponta para ele.
 * Roda em segundo plano: nunca atrasa nem derruba a gravação do evento.
 */
let fila = Promise.resolve(); // uma passagem de cada vez: evita duas linhas para o mesmo carro chegando junto
export function registrarPassagem({ camera, ev, imagens = [], eventoId = null }) {
  if (!camera?.id || !ev?.placa) return;
  fila = fila.then(() => processar({ camera, ev, imagens, eventoId })).catch((e) => console.error(`[VM] ${camera.codigo}: ${e.message}`));
}

async function processar({ camera, ev, imagens, eventoId }) {
  await carregarTrechos();
  if (!camerasDeTrecho.has(camera.id)) return;
  const placa = normPlaca(ev.placa);
  if (!placaValida(placa)) return;
  const quando = ev.ocorrido_em instanceof Date ? ev.ocorrido_em : new Date(ev.ocorrido_em);

  // mesma placa na mesma câmera há poucos segundos: é o mesmo carro (passagem + infração na mesma mensagem)
  const dup = await one(`SELECT id, evento_id FROM passagens WHERE camera_id=? AND placa=? AND ocorrido_em BETWEEN ? AND ? ORDER BY id DESC LIMIT 1`,
    [camera.id, placa, new Date(quando - DEDUP_S * 1000), new Date(+quando + DEDUP_S * 1000)]);
  if (dup) {
    if (eventoId && !dup.evento_id) await q('UPDATE passagens SET evento_id=? WHERE id=?', [eventoId, dup.id]);
    return;
  }

  // foto no cache temporário (só se a passagem ainda não tem registro com foto)
  let fotos = null;
  if (!eventoId && imagens.length) {
    const rel = path.posix.join(TMP, diaPath(quando));
    await fs.mkdir(path.join(config.storageDir, rel), { recursive: true });
    fotos = [];
    let n = 0;
    for (const img of imagens) {
      // sufixo aleatório: duas placas da mesma câmera no mesmo segundo não podem dividir o arquivo
      const caminho = path.posix.join(rel, `${camera.id}_${+quando}_${Math.random().toString(36).slice(2, 8)}_${n++}_${img.tipo}.jpg`);
      await fs.writeFile(path.join(config.storageDir, caminho), img.buf);
      fotos.push({ tipo: img.tipo, caminho });
    }
  }
  const r = await q(`INSERT INTO passagens (camera_id, placa, ocorrido_em, faixa, tipo_veiculo, cor_veiculo, marca, placa_confianca, velocidade, fotos_tmp, evento_id)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [camera.id, placa, quando, ev.faixa ?? null, ev.tipo_veiculo || null, ev.cor_veiculo || null, ev.marca || null, ev.placa_confianca ?? null,
      ev.velocidade ?? null, fotos ? JSON.stringify(fotos) : null, eventoId]);
  const saida = await one('SELECT * FROM passagens WHERE id=?', [r.insertId]);
  broadcast('vm_passagem', { camera_id: camera.id, placa, ts: +quando });

  // esta câmera é a saída (B) de algum trecho? procura a mesma placa na entrada (A)
  for (const t of trechos.filter((x) => x.cam_saida_id === camera.id)) await parear(t, saida);
}

async function parear(t, saida) {
  const tSaida = new Date(saida.ocorrido_em);
  const tMinS = (t.distancia_m / 1000) / V_MAX_PLAUSIVEL * 3600;
  const de = new Date(tSaida - t.tempo_max_min * 60000);
  const ate = new Date(tSaida - tMinS * 1000);
  // candidatas: passagens em A dentro da janela que ainda não foram usadas neste trecho
  const cand = await q(`SELECT p.* FROM passagens p
                         WHERE p.camera_id=? AND p.ocorrido_em BETWEEN ? AND ?
                           AND NOT EXISTS (SELECT 1 FROM trecho_pares x WHERE x.trecho_id=? AND x.entrada_id=p.id)
                         ORDER BY p.ocorrido_em DESC LIMIT 2000`, [t.cam_entrada_id, de, ate, t.id]);
  let entrada = cand.find((c) => c.placa === saida.placa);
  let aproximado = 0;
  if (!entrada) {
    const parecidas = cand.filter((c) => quaseIgual(c.placa, saida.placa));
    if (parecidas.length !== 1) return; // nenhuma, ou mais de uma possível: não arrisca
    entrada = parecidas[0];
    aproximado = 1;
  }
  const tempo = (tSaida - new Date(entrada.ocorrido_em)) / 1000;
  const vel = Math.round((t.distancia_m / tempo) * 3.6 * 10) / 10;
  const excesso = vel > t.limite_kmh + t.tolerancia_kmh ? 1 : 0;
  const par = await q(`INSERT INTO trecho_pares (trecho_id, placa, entrada_id, saida_id, entrada_em, saida_em, tempo_s, vel_media, tipo_veiculo, aproximado, excesso)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [t.id, saida.placa, entrada.id, saida.id, entrada.ocorrido_em, saida.ocorrido_em, tempo.toFixed(1), vel, saida.tipo_veiculo || entrada.tipo_veiculo, aproximado, excesso]);
  let eventoId = null;
  if (excesso) {
    const an = await one("SELECT ativo FROM analiticos WHERE chave='vel_media'");
    if (an?.ativo) eventoId = await gerarInfracao(t, entrada, saida, { tempo, vel, aproximado });
    if (eventoId) await q('UPDATE trecho_pares SET evento_id=? WHERE id=?', [eventoId, par.insertId]);
  }
  broadcast('vm_par', {
    par: { id: par.insertId, trecho_id: t.id, placa: saida.placa, placa_entrada: entrada.placa, entrada_em: entrada.ocorrido_em, saida_em: saida.ocorrido_em,
      tempo_s: tempo, vel_media: vel, aproximado, excesso, evento_id: eventoId, tipo_veiculo: saida.tipo_veiculo },
  });
}

/** Move as fotos do cache para o armazenamento definitivo e devolve [{tipo, caminho}] */
async function guardarFotos(p, quando) {
  const fotos = typeof p.fotos_tmp === 'string' ? JSON.parse(p.fotos_tmp) : p.fotos_tmp;
  if (!fotos?.length) return [];
  const rel = path.posix.join(diaPath(new Date(quando)));
  await fs.mkdir(path.join(config.storageDir, rel), { recursive: true });
  const out = [];
  for (const f of fotos) {
    const destino = path.posix.join(rel, `vm_${p.id}_${path.posix.basename(f.caminho)}`);
    try { await fs.rename(path.join(config.storageDir, f.caminho), path.join(config.storageDir, destino)); out.push({ tipo: f.tipo, caminho: destino }); } catch { /* já limpo */ }
  }
  return out;
}

/** Garante um registro LPR (com foto) para a passagem e devolve { id, imagens:[{tipo,caminho}] } */
async function registroDaPassagem(p, papel, t, cam) {
  if (p.evento_id) {
    const imgs = await q('SELECT tipo, caminho FROM evento_imagens WHERE evento_id=? ORDER BY id', [p.evento_id]);
    return { id: p.evento_id, imagens: imgs };
  }
  const acesso = (await one('SELECT acesso FROM cameras WHERE id=?', [cam]))?.acesso;
  const r = await q(`INSERT INTO eventos (camera_id, chave, codigo_origem, origem, ocorrido_em, placa, placa_confianca, tipo_veiculo, marca, cor_veiculo, velocidade, faixa, dados, status_prf, status_validacao)
                     VALUES (?, 'anpr', 'PassagemTrecho', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'na', 'aguardando')`,
    [cam, acesso === 'itscam_rest' ? 'itscam' : 'http_api', p.ocorrido_em, p.placa, p.placa_confianca, p.tipo_veiculo, p.marca, p.cor_veiculo, p.velocidade, p.faixa,
      JSON.stringify({ passagem_trecho: { trecho_id: t.id, trecho_nome: t.nome, papel } })]);
  const id = r.insertId;
  const imgs = await guardarFotos(p, p.ocorrido_em);
  for (const i of imgs) await q('INSERT INTO evento_imagens (evento_id, tipo, caminho) VALUES (?,?,?)', [id, i.tipo, i.caminho]);
  await q('UPDATE passagens SET evento_id=?, fotos_tmp=NULL WHERE id=?', [id, p.id]);
  await q('INSERT INTO evento_log (evento_id, usuario_txt, acao, detalhe) VALUES (?,?,?,?)',
    [id, 'sistema', 'Passagem guardada como prova', `${papel === 'entrada' ? 'Entrada' : 'Saída'} do trecho ${t.nome} (velocidade média)`]);
  return { id, imagens: imgs };
}

async function gerarInfracao(t, entrada, saida, { tempo, vel, aproximado }) {
  const A = await registroDaPassagem(entrada, 'entrada', t, t.cam_entrada_id);
  const B = await registroDaPassagem(saida, 'saida', t, t.cam_saida_id);
  const excessoPct = Math.round(((vel - t.limite_kmh) / t.limite_kmh) * 1000) / 10;
  const resumo = (p, reg, cod) => ({ evento_id: reg.id, camera_id: p.camera_id, camera_codigo: cod, em: p.ocorrido_em, placa: p.placa, faixa: p.faixa, confianca: p.placa_confianca, imagens: reg.imagens.map((i) => '/media/' + i.caminho) });
  const dados = {
    vel_media: {
      trecho_id: t.id, trecho_nome: t.nome, rodovia: t.rodovia, distancia_m: t.distancia_m, limite_kmh: t.limite_kmh, tolerancia_kmh: t.tolerancia_kmh,
      tempo_s: Math.round(tempo * 10) / 10, velocidade: vel, excesso_pct: excessoPct, aproximado: !!aproximado,
      entrada: resumo(entrada, A, t.cam_entrada_codigo), saida: resumo(saida, B, t.cam_saida_codigo),
    },
  };
  const r = await q(`INSERT INTO eventos (camera_id, chave, codigo_origem, origem, ocorrido_em, placa, placa_confianca, tipo_veiculo, marca, cor_veiculo, velocidade, faixa, dados, status_prf, triagem, triagem_desde)
                     VALUES (?, 'vel_media', 'VelocidadeMediaTrecho', 'http_api', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aguardando', 'pendente', NOW(3))`,
    [t.cam_saida_id, saida.ocorrido_em, saida.placa, saida.placa_confianca, saida.tipo_veiculo, saida.marca, saida.cor_veiculo, Math.round(vel), saida.faixa, JSON.stringify(dados)]);
  const id = r.insertId;
  import('./clipes.js').then((m) => m.agendarClipe({ id, camera_id: t.cam_saida_id, ocorrido_em: saida.ocorrido_em })).catch((e) => console.warn(`[clipe #${id}] não agendado: ${e.message}`));
  // fotos: entrada primeiro, depois saída (mesmos arquivos dos registros LPR, sem duplicar)
  for (const i of A.imagens) await q('INSERT INTO evento_imagens (evento_id, tipo, caminho) VALUES (?,?,?)', [id, i.tipo === 'placa' ? 'placa' : 'evento', i.caminho]);
  for (const i of B.imagens) await q('INSERT INTO evento_imagens (evento_id, tipo, caminho) VALUES (?,?,?)', [id, i.tipo === 'placa' ? 'placa' : 'evento', i.caminho]);
  await q('INSERT INTO evento_log (evento_id, usuario_txt, acao, detalhe) VALUES (?,?,?,?)', [id, 'sistema', 'Detecção recebida',
    `Velocidade média ${vel.toLocaleString('pt-BR')} km/h no trecho ${t.nome} (limite ${t.limite_kmh}) · entrada #${A.id}, saída #${B.id}${aproximado ? ' · pareamento aproximado' : ''}`]);
  for (const [reg, papel] of [[A, 'entrada'], [B, 'saída']]) {
    await q('INSERT INTO evento_log (evento_id, usuario_txt, acao, detalhe) VALUES (?,?,?,?)', [reg.id, 'sistema', 'Usada em velocidade média', `Esta passagem (${papel}) gerou a infração #${id}`]);
    await q("UPDATE eventos SET dados = JSON_SET(COALESCE(dados, '{}'), '$.prova_de', ?) WHERE id=?", [id, reg.id]);
  }
  await (await import('./triagem.js')).entrou(id); // fila ao vivo ou passivo (docs/TRIAGEM.md)
  const { getEvento } = await import('./ingest.js');
  const full = await getEvento(id);
  broadcast('evento', { evento: full });
  console.log(`[VM] ${t.nome}: ${saida.placa} a ${vel} km/h (limite ${t.limite_kmh}) → infração #${id}`);
  return id;
}

/** Limpeza: passagens antigas, fotos do cache que não viraram prova, pares muito antigos. */
export async function limpar() {
  await carregarTrechos(true);
  const maxMin = Math.max(30, ...trechos.map((t) => t.tempo_max_min)) + 15;
  const velhas = await q('SELECT id, fotos_tmp FROM passagens WHERE fotos_tmp IS NOT NULL AND ocorrido_em < ?', [new Date(Date.now() - maxMin * 60000)]);
  for (const p of velhas) {
    const fotos = typeof p.fotos_tmp === 'string' ? JSON.parse(p.fotos_tmp) : p.fotos_tmp;
    for (const f of fotos || []) await fs.rm(path.join(config.storageDir, f.caminho), { force: true });
  }
  if (velhas.length) await q(`UPDATE passagens SET fotos_tmp=NULL WHERE id IN (${velhas.map(() => '?').join(',')})`, velhas.map((p) => p.id));
  await q('DELETE FROM passagens WHERE ocorrido_em < ?', [new Date(Date.now() - RETER_PASSAGENS_H * 3600000)]);
  await q('DELETE FROM trecho_pares WHERE saida_em < ?', [new Date(Date.now() - RETER_PARES_DIAS * 86400000)]);
}

export function iniciarLimpeza() {
  const roda = () => limpar().catch((e) => console.error('[VM] limpeza:', e.message));
  setTimeout(roda, 20000);
  setInterval(roda, 10 * 60000);
}
