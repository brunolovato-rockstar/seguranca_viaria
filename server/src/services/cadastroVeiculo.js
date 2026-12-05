// Consulta do veículo no cadastro (Renavam / Senatran) pela placa, para a triagem conferir se o veículo da foto
// é o da placa lida (tipo, marca/modelo, cor). Regras: docs/TRIAGEM.md, "Conferência do veículo".
//
// Ainda sem integração oficial: ligue com CADASTRO_VEICULO_URL no .env. O servidor faz GET <url>/<PLACA>
// (cabeçalho Authorization: Bearer <CADASTRO_VEICULO_TOKEN>, se houver) e aceita um JSON com estes campos
// (nomes alternativos entre parênteses): marca_modelo (marcaModelo, modelo), cor, tipo (especie, tipoVeiculo),
// ano (ano_modelo, anoModelo), municipio, uf, situacao (restricao, restricoes). Resposta guardada por 1 h.
const URL_BASE = (process.env.CADASTRO_VEICULO_URL || '').replace(/\/+$/, '');
const TOKEN = process.env.CADASTRO_VEICULO_TOKEN || '';
const FONTE = process.env.CADASTRO_VEICULO_FONTE || 'Renavam';
const cache = new Map(); // placa → { em, dados }

const primeiro = (o, ...k) => { for (const x of k) if (o?.[x] != null && o[x] !== '') return Array.isArray(o[x]) ? o[x].join(', ') : String(o[x]); return null; };

export async function consultarVeiculo(placa) {
  placa = String(placa || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(placa)) return { disponivel: false, motivo: 'Placa em formato inválido' };
  if (!URL_BASE) return { disponivel: false, motivo: 'Consulta ao cadastro (Renavam) ainda não ligada neste servidor' };
  const c = cache.get(placa);
  if (c && Date.now() - c.em < 3600000) return c.dados;
  let dados;
  try {
    const r = await fetch(`${URL_BASE}/${placa}`, { headers: TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}, signal: AbortSignal.timeout(6000) });
    if (r.status === 404) dados = { disponivel: false, motivo: 'Placa não encontrada no cadastro' };
    else if (!r.ok) dados = { disponivel: false, motivo: `Cadastro respondeu ${r.status}` };
    else {
      const j = await r.json();
      const v = j?.veiculo || j?.dados || j;
      dados = { disponivel: true, fonte: FONTE, placa, marca_modelo: primeiro(v, 'marca_modelo', 'marcaModelo', 'modelo'), cor: primeiro(v, 'cor'),
        tipo: primeiro(v, 'tipo', 'especie', 'tipoVeiculo'), ano: primeiro(v, 'ano', 'ano_modelo', 'anoModelo'), municipio: primeiro(v, 'municipio'),
        uf: primeiro(v, 'uf'), situacao: primeiro(v, 'situacao', 'restricao', 'restricoes') };
    }
  } catch (e) {
    return { disponivel: false, motivo: `Cadastro indisponível (${e.name === 'TimeoutError' ? 'sem resposta em 6 s' : e.message})` }; // erro não fica no cache
  }
  cache.set(placa, { em: Date.now(), dados });
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return dados;
}
