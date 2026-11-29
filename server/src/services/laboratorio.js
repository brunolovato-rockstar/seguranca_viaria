// Analíticos "Em laboratório": IA que vai rodar NO SERVIDOR sobre a foto que chega da câmera.
// Cada um tem um gatilho (analiticos.gatilho) que diz quais fotos ele analisa:
//   {"chaves":["cinto","celular"]}   → fotos dos eventos desses analíticos da câmera
//   {"veiculos":["Caminhonete"]}     → fotos de veículos com essa classificação (inclusive ANPR não gravado)
// Hoje nenhum algoritmo está ligado: o servidor só conta as fotos elegíveis, para medir o volume.
// Quando um modelo ficar pronto, registre-o em MODELOS (mesma chave do analítico).
import { tipoPt } from '../dahua/normalize.js';

/**
 * chave → async ({ camera, ev, imagens }) => ({ detectado: bool, confianca: 0..1, detalhe?: string })
 * Exemplo futuro:  crianca_banco: (ctx) => rodarModelo('crianca_banco.onnx', ctx.imagens),
 */
const MODELOS = {};

const sem = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

let dia = '';
const cont = new Map(); // chave → { elegiveis, ultimo, analisadas, detectadas }

function zeraSeVirouODia() {
  const hoje = new Date().toDateString();
  if (hoje !== dia) { dia = hoje; cont.clear(); }
}

function parseGatilho(txt) {
  try { const g = JSON.parse(txt || '{}'); return { chaves: (g.chaves || []).map(sem), veiculos: (g.veiculos || []).map(sem) }; } catch { return { chaves: [], veiculos: [] }; }
}

/** Analíticos que rodam no servidor e cujo gatilho casa com este evento. */
export function elegiveis(analiticos, { chave, ev, imagens }) {
  if (!imagens?.length) return [];
  const veic = sem(tipoPt(ev.tipo_veiculo));
  const out = [];
  for (const a of analiticos.values()) {
    if (a.execucao !== 'servidor' || !a.ativo) continue; // Habilitado = Não: nem olha a foto
    const g = parseGatilho(a.gatilho);
    if ((chave && g.chaves.includes(sem(chave))) || (veic && g.veiculos.includes(veic))) out.push(a);
  }
  return out;
}

/**
 * Chamado pelo ingest para TODO evento com foto (antes de decidir se grava).
 * Nunca atrasa nem derruba a gravação: roda em segundo plano e engole erros.
 */
export function avaliar(analiticos, ctx) {
  zeraSeVirouODia();
  for (const a of elegiveis(analiticos, ctx)) {
    const c = cont.get(a.chave) || { elegiveis: 0, ultimo: null, analisadas: 0, detectadas: 0 };
    c.elegiveis++; c.ultimo = new Date().toISOString();
    cont.set(a.chave, c);
    const modelo = MODELOS[a.chave];
    if (!modelo) continue; // em laboratório sem algoritmo: só conta
    Promise.resolve().then(() => modelo(ctx)).then((r) => {
      c.analisadas++;
      if (r?.detectado) c.detectadas++;
      // próximo passo (quando o modelo existir): se detectado e o analítico estiver liberado, gravar o registro
    }).catch((e) => console.error(`[LAB] ${a.chave}: ${e.message}`));
  }
}

/** Ocorrência de um analítico em laboratório calculado sobre dados que não são foto (ex.: SAT). */
export function contarOcorrencia(chave, n = 1) {
  zeraSeVirouODia();
  const c = cont.get(chave) || { elegiveis: 0, ultimo: null, analisadas: 0, detectadas: 0 };
  c.elegiveis += n; c.ultimo = new Date().toISOString();
  cont.set(chave, c);
}

/** Contadores do dia, para a tela Analíticos. */
export function contadores() {
  zeraSeVirouODia();
  return Object.fromEntries([...cont].map(([k, v]) => [k, { ...v, modelo: !!MODELOS[k] }]));
}
export const temModelo = (chave) => !!MODELOS[chave];
