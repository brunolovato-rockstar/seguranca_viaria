// Consulta do veículo no cadastro pela placa (Denatran / Renavam), para a triagem conferir se o veículo da foto
// é o da placa lida (tipo, marca/modelo, cor) e ver situação e restrições. Regras: docs/TRIAGEM.md, "Conferência do veículo".
//
// Tudo configurável em Sistema → Configurações → "Consulta do veículo" (padrões no .env: CADASTRO_VEICULO_*):
// endereço, caminho ({placa}), chave e como enviá-la, nome da base, tempo de cache e de espera.
// Formato aceito: PTX API Plate Gateway, contrato v1 (GET /api/v1/plates/{placa} → PlateResponseV1), e o formato
// simples antigo (marca_modelo, cor, tipo, ano, municipio, uf, situacao). 404 = placa não encontrada na base.
import { config } from '../config.js';

const cache = new Map(); // placa → { em, dados }
export const limparCacheCadastro = () => cache.clear();

const txt = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
const primeiro = (o, ...k) => { for (const x of k) { const v = o?.[x]; if (v != null && v !== '') return Array.isArray(v) ? v.join(', ') : String(v); } return null; };
const SEM_RESTRICAO = /^(sem|nao ha|nenhuma|inexistente|0+$|-+$)/i;
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Converte a resposta da base para o formato da tela. */
function normalizar(j, placa) {
  const v = j?.veiculo || j?.dados || j || {};
  const x = v.extra || {};
  const restricoes = [x.restricao_1, x.restricao_2, x.restricao_3, x.restricao_4, v.restricao, v.restricoes]
    .flat().map(txt).filter((r) => r && !SEM_RESTRICAO.test(semAcento(r)));
  const marca = txt(v.marca);
  const modelo = txt(v.modelo);
  return {
    placa: txt(v.placa) || placa,
    tipo: primeiro(x, 'tipo_veiculo', 'especie') || primeiro(v, 'tipo', 'especie', 'tipoVeiculo', 'segmento'),
    especie: txt(x.especie),
    marca, modelo,
    marca_modelo: primeiro(v, 'marcaModelo', 'marca_modelo') || [marca, modelo].filter(Boolean).join(' ') || null,
    cor: txt(v.cor),
    ano: txt(v.ano ?? x.ano_fabricacao ?? v.ano_fabricacao),
    ano_modelo: txt(v.anoModelo ?? x.ano_modelo ?? v.ano_modelo),
    municipio: txt(v.municipio ?? x.municipio),
    uf: txt(v.uf ?? x.uf),
    combustivel: txt(x.combustivel),
    situacao: txt(v.situacao ?? x.situacao_veiculo),
    restricoes: [...new Set(restricoes)],
  };
}

function montarPedido(placa) {
  const base = config.cadastroUrl.replace(/\/+$/, '');
  const cam = config.cadastroCaminho || '/{placa}';
  let url = base + (cam.includes('{placa}') ? cam.replace('{placa}', encodeURIComponent(placa)) : `${cam.replace(/\/+$/, '')}/${encodeURIComponent(placa)}`);
  const headers = { Accept: 'application/json' };
  const k = config.cadastroChave;
  if (k) {
    if (config.cadastroAuth === 'x-api-key') headers['X-API-Key'] = k;
    else if (config.cadastroAuth === 'x-client-token') headers['X-Client-Token'] = k;
    else if (config.cadastroAuth === 'authorization') headers.Authorization = k;
    else if (config.cadastroAuth === 'query') url += `${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(k)}`;
    else headers.Authorization = `Bearer ${k}`;
  }
  return { url, headers };
}

/** Faz a consulta na base (sem cache). Devolve o resultado para a tela e o status HTTP. */
async function consultarNaBase(placa) {
  const { url, headers } = montarPedido(placa);
  const t0 = Date.now();
  let r;
  try {
    r = await fetch(url, { headers, signal: AbortSignal.timeout(config.cadastroTimeoutS * 1000) });
  } catch (e) {
    const motivo = e.name === 'TimeoutError' ? `sem resposta em ${config.cadastroTimeoutS} s` : (e.cause?.code || e.message);
    return { ms: Date.now() - t0, status: null, guardar: false, dados: { disponivel: false, motivo: `Cadastro indisponível (${motivo})` } };
  }
  const ms = Date.now() - t0;
  const fonte = config.cadastroFonte || 'Cadastro';
  const cacheHit = r.headers.get('x-cache');
  let corpo = null;
  try { corpo = await r.json(); } catch { /* sem JSON */ }
  const det = corpo?.detail || corpo?.title || corpo?.mensagemRetorno || corpo?.erro || '';
  if (r.status === 404) return { ms, status: 404, guardar: true, dados: { disponivel: true, encontrado: false, fonte, placa, motivo: `Placa não encontrada na base ${fonte}` } };
  if (r.status === 401 || r.status === 403) return { ms, status: r.status, guardar: false, dados: { disponivel: false, motivo: `A base recusou a chave de acesso (${r.status}). Confira a chave em Configurações` } };
  if (r.status === 429) return { ms, status: 429, guardar: false, dados: { disponivel: false, motivo: 'Limite de consultas da base atingido; tente de novo em instantes' } };
  if (r.status === 400) return { ms, status: 400, guardar: false, dados: { disponivel: false, motivo: `A base não aceitou a placa${det ? ` (${String(det).slice(0, 120)})` : ''}` } };
  if (!r.ok) return { ms, status: r.status, guardar: false, dados: { disponivel: false, motivo: `Cadastro respondeu ${r.status}${det ? ` (${String(det).slice(0, 120)})` : ''}` } };
  const n = normalizar(corpo, placa);
  // 200 sem nenhum dado do veículo = placa sem cadastro (algumas bases respondem assim em vez de 404)
  if (!n.marca_modelo && !n.cor && !n.tipo && !n.ano) {
    return { ms, status: 200, guardar: true, dados: { disponivel: true, encontrado: false, fonte, placa, motivo: txt(corpo?.mensagemRetorno) || `Placa não encontrada na base ${fonte}` } };
  }
  return { ms, status: 200, guardar: true, dados: { disponivel: true, encontrado: true, fonte, ...n, cache_base: cacheHit === 'HIT' } };
}

const formatoPlaca = (p) => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const valida = (p) => /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(p);

export async function consultarVeiculo(placaBruta) {
  const placa = formatoPlaca(placaBruta);
  if (!valida(placa)) return { disponivel: false, motivo: 'Placa em formato inválido' };
  if (!config.cadastroAtivo) return { disponivel: false, motivo: 'Consulta ao cadastro desligada (Configurações → Consulta do veículo)' };
  if (!config.cadastroUrl) return { disponivel: false, motivo: 'Consulta ao cadastro ainda sem endereço (Configurações → Consulta do veículo)' };
  const c = cache.get(placa);
  if (c && config.cadastroCacheH > 0 && Date.now() - c.em < config.cadastroCacheH * 3600000) return { ...c.dados, consultado_em: new Date(c.em), do_cache: true };
  const r = await consultarNaBase(placa);
  if (r.guardar && config.cadastroCacheH > 0) {
    cache.set(placa, { em: Date.now(), dados: r.dados });
    if (cache.size > 20000) cache.delete(cache.keys().next().value);
  }
  return { ...r.dados, consultado_em: new Date(), do_cache: false };
}

/** Botão "Testar consulta" da tela de Configurações: sempre vai à base (ignora o cache) e diz o status e o tempo. */
export async function testarConsulta(placaBruta) {
  const placa = formatoPlaca(placaBruta);
  if (!valida(placa)) return { ok: false, motivo: 'Placa em formato inválido (ex.: ABC1D23)' };
  if (!config.cadastroUrl) return { ok: false, motivo: 'Preencha o endereço do serviço' };
  const { url } = montarPedido(placa);
  const r = await consultarNaBase(placa);
  return { ok: r.dados.disponivel, status: r.status, ms: r.ms, url: url.replace(/token=[^&]+/, 'token=…'), dados: r.dados };
}
