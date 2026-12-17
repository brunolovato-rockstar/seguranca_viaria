// Configurações do sistema (tela Sistema → Configurações, só administrador).
// O .env continua dando os valores padrão; o que o administrador muda na tela fica no banco (tabela configuracoes),
// vale na hora (sem reiniciar) e sobrevive a reinícios e atualizações.
import { q } from '../db.js';
import { config } from '../config.js';
import { getCaptura, setCaptura } from './cameraManager.js';
import { encrypt, decrypt } from '../crypto.js';

const padraoEnv = {}; // valor de cada chave vindo do .env (antes de qualquer mudança pela tela)

/** O que aparece na tela. tipo: 'bool' | 'int' | 'texto' | 'opcao' (opcoes: [[valor, nome]]) | 'segredo' (guardado criptografado,
 *  nunca volta para a tela: só "definida · termina em …"). get/set especiais quando o valor não mora no config. */
export const DEFS = [
  { grupo: 'video', chave: 'clipesAtivo', tipo: 'bool', nome: 'Clipe de vídeo em cada infração',
    desc: 'Guarda os últimos minutos do vídeo de cada câmera com RTSP e salva um MP4 curto junto de cada infração (aba "Vídeo da infração" e API da PRF).',
    aplicar: async () => (await import('./clipes.js')).aplicarClipes() },
  { grupo: 'video', chave: 'clipesPreS', tipo: 'int', min: 1, max: 30, unidade: 's', nome: 'Clipe: segundos antes da infração', depende: 'clipesAtivo' },
  { grupo: 'video', chave: 'clipesPosS', tipo: 'int', min: 1, max: 30, unidade: 's', nome: 'Clipe: segundos depois da infração', depende: 'clipesAtivo' },
  { grupo: 'video', chave: 'clipesRetencaoDias', tipo: 'int', min: 90, max: 365, unidade: 'dias', nome: 'Guardar clipes de infrações não validadas por',
    desc: 'Clipes de infrações validadas nunca são apagados (são prova). Mínimo 3 meses; o projeto pede 1 ano (365). O que passar disso sai pelo backup mensal.', depende: 'clipesAtivo' },
  { grupo: 'video', chave: 'gravacaoMaxMin', tipo: 'int', min: 1, max: 240, unidade: 'min', nome: 'Duração máxima de uma gravação (Ao Vivo → Gravar vídeo)' },
  { grupo: 'video', chave: 'gravacaoRetencaoDias', tipo: 'int', min: 1, max: 365, unidade: 'dias', nome: 'Guardar gravações por' },
  { grupo: 'video', chave: 'gravacaoMinLivreGB', tipo: 'int', min: 0, max: 2000, unidade: 'GB', nome: 'Espaço livre mínimo para gravar',
    desc: 'Abaixo disso, novas gravações e clipes são recusados para o disco não encher.' },

  { grupo: 'registros', chave: 'captura', tipo: 'bool', nome: 'Captura de eventos das câmeras',
    desc: 'Desligada, o vídeo ao vivo continua, mas nenhum evento vira registro. É o mesmo botão da tela Vídeo Ao Vivo.',
    get: () => getCaptura(), set: (v) => setCaptura(v), semPadrao: true },
  { grupo: 'registros', chave: 'salvarAnpr', tipo: 'bool', nome: 'Salvar todas as leituras de placa (LPR)',
    desc: 'Desligado, só as infrações viram registro. As placas lidas continuam sendo usadas na velocidade média, mas as passagens sem infração não ficam guardadas (economiza disco).' },
  { grupo: 'registros', chave: 'satRetencaoDias', tipo: 'int', min: 1, max: 90, unidade: 'dias', nome: 'Guardar os veículos individuais do SAT por',
    desc: 'Os totais de 5 em 5 minutos (gráficos do Tráfego) ficam por 400 dias.' },
  { grupo: 'registros', chave: 'brutosRetencaoDias', tipo: 'int', min: 1, max: 90, unidade: 'dias', nome: 'Guardar o texto bruto dos envios das câmeras por',
    desc: 'Usado só no Diagnóstico (o que a câmera mandou, como chegou). Os registros, fotos e histórico não são afetados.' },

  { grupo: 'uso', chave: 'presencaAlertaUsuarios', tipo: 'int', min: 1, max: 1000, unidade: 'usuários', nome: 'Avisar "servidor carregado" a partir de' },
  { grupo: 'uso', chave: 'redeLimiteMbps', tipo: 'int', min: 0, max: 100000, unidade: 'Mbps', nome: 'Velocidade de saída do link do servidor',
    desc: 'Usada para mostrar o % de uso da rede no topo. 0 = não mostrar.' },

  { grupo: 'cadastro', chave: 'cadastroAtivo', tipo: 'bool', nome: 'Consultar o cadastro do veículo pela placa',
    desc: 'Ligada, a triagem mostra o que a base diz da placa (tipo, marca/modelo, cor, ano, município, situação e restrições) ao lado do que a câmera viu, e marca as divergências. Corrigir a placa consulta de novo. Desligada (padrão), a triagem mostra só o que a câmera viu e nenhuma consulta é feita (o serviço é pago).',
    aplicar: async () => { (await import('./cadastroVeiculo.js')).limparCacheCadastro(); (await import('./triagem.js')).avisar(); } },
  { grupo: 'cadastro', chave: 'cadastroUrl', tipo: 'texto', nome: 'Endereço do serviço', placeholder: 'https://servidor-da-api', depende: 'cadastroAtivo',
    desc: 'Endereço base da API de consulta (sem a placa).', validar: (v) => (!v || /^https?:\/\/[^\s]+$/i.test(v) ? v.replace(/\/+$/, '') : null),
    aplicar: async () => (await import('./cadastroVeiculo.js')).limparCacheCadastro() },
  { grupo: 'cadastro', chave: 'cadastroCaminho', tipo: 'texto', nome: 'Caminho da consulta', depende: 'cadastroAtivo',
    desc: '{placa} vira a placa consultada. PTX API Plate Gateway (contrato v1): /api/v1/plates/{placa}.', validar: (v) => (v && v.startsWith('/') ? v : null),
    aplicar: async () => (await import('./cadastroVeiculo.js')).limparCacheCadastro() },
  { grupo: 'cadastro', chave: 'cadastroChave', tipo: 'segredo', nome: 'Chave de acesso (token)', depende: 'cadastroAtivo',
    desc: 'Guardada criptografada no banco; depois de salva, a tela mostra só o final.',
    aplicar: async () => (await import('./cadastroVeiculo.js')).limparCacheCadastro() },
  { grupo: 'cadastro', chave: 'cadastroAuth', tipo: 'opcao', nome: 'Como enviar a chave', depende: 'cadastroAtivo',
    opcoes: [['bearer', 'Authorization: Bearer <chave>'], ['x-api-key', 'X-API-Key: <chave>'], ['x-client-token', 'X-Client-Token: <chave>'], ['authorization', 'Authorization: <chave>'], ['query', 'Na URL: ?token=<chave>']] },
  { grupo: 'cadastro', chave: 'cadastroFonte', tipo: 'texto', nome: 'Nome da base (aparece na triagem)', depende: 'cadastroAtivo', validar: (v) => (v ? v.slice(0, 40) : null) },
  { grupo: 'cadastro', chave: 'cadastroCacheH', tipo: 'int', min: 0, max: 720, unidade: 'h', nome: 'Guardar cada consulta por', depende: 'cadastroAtivo',
    desc: 'A mesma placa não é consultada de novo nesse tempo (a consulta pode ser cobrada por requisição). 0 = sempre consultar. Erros e falhas de conexão não ficam guardados.',
    aplicar: async () => (await import('./cadastroVeiculo.js')).limparCacheCadastro() },
  { grupo: 'cadastro', chave: 'cadastroTimeoutS', tipo: 'int', min: 2, max: 60, unidade: 's', nome: 'Tempo máximo de espera da resposta', depende: 'cadastroAtivo' },

  { grupo: 'acesso', chave: 'sessaoUnica', tipo: 'bool', nome: 'Uma sessão por usuário',
    desc: 'Ligado, o mesmo usuário não entra em dois lugares ao mesmo tempo: o segundo login é recusado enquanto a primeira sessão estiver em uso. O administrador pode encerrar a sessão pelo selo "online" do topo ou pela tela Usuários e perfis.' },
  { grupo: 'acesso', chave: 'sessaoInativaMin', tipo: 'int', min: 2, max: 240, unidade: 'min', nome: 'Sessão sem uso libera um novo login depois de',
    desc: 'Se a outra janela foi fechada sem sair (ou o computador desligou), depois desse tempo sem uso o usuário pode entrar de novo, e a sessão antiga é encerrada. Com a tela aberta, a sessão continua em uso.', depende: 'sessaoUnica' },

  { grupo: 'triagem', chave: 'triagemAtiva', tipo: 'bool', nome: 'Triagem de infrações',
    desc: 'Ligada, toda infração passa pela mesa de triagem (fila, agentes, revisão e lotes) antes da PRF. Desligada, valida-se direto na tela Registros e o registro vai na hora para a API.',
    aplicar: async () => (await import('./triagem.js')).regrasMudaram() },
  { grupo: 'triagem', chave: 'triagemEtapas', tipo: 'int', min: 1, max: 2, unidade: 'etapas', nome: 'Etapas antes do envio',
    desc: '2 = o agente valida e um revisor confere tudo antes do lote. 1 = o que o agente valida já entra no lote.', depende: 'triagemAtiva',
    aplicar: async () => (await import('./triagem.js')).regrasMudaram() },
  { grupo: 'triagem', chave: 'triagemPrazoDias', tipo: 'int', min: 1, max: 365, unidade: 'dias', nome: 'Prazo da infração até a notificação', depende: 'triagemAtiva' },
  { grupo: 'triagem', chave: 'triagemAlerta1Dias', tipo: 'int', min: 0, max: 365, unidade: 'dias', nome: 'Alerta 1: registro com mais de', desc: '0 = sem este alerta.', depende: 'triagemAtiva' },
  { grupo: 'triagem', chave: 'triagemAlerta2Dias', tipo: 'int', min: 0, max: 365, unidade: 'dias', nome: 'Alerta 2: registro com mais de', depende: 'triagemAtiva' },
  { grupo: 'triagem', chave: 'triagemAlerta3Dias', tipo: 'int', min: 0, max: 365, unidade: 'dias', nome: 'Alerta 3: registro com mais de', depende: 'triagemAtiva' },
  { grupo: 'triagem', chave: 'triagemEnqObrigatorio', tipo: 'bool', nome: 'Exigir enquadramento para validar',
    desc: 'Ligado, o agente só valida (e o revisor só aprova) com ao menos um enquadramento marcado. O registro já vem com o enquadramento padrão do analítico.', depende: 'triagemAtiva' },
  { grupo: 'triagem', chave: 'triagemPassagemS', tipo: 'int', min: 0, max: 60, unidade: 's', nome: 'Mesma passagem: janela na mesma câmera',
    desc: 'Na triagem, mostra os outros registros de infração da mesma câmera com a mesma placa (ou a mesma faixa, sem placa) até este tempo antes ou depois, para o agente juntar num registro só. 0 = não procura.', depende: 'triagemAtiva' },
  { grupo: 'triagem', chave: 'triagemTarjaPrf', tipo: 'bool', nome: 'Enviar à PRF as fotos com as áreas ocultadas',
    desc: 'Ligado, a foto que a PRF baixa pela API sai com as áreas que o agente ocultou (motorista, passageiros) borradas. O arquivo original continua guardado sem alteração. O vídeo não é borrado.', depende: 'triagemAtiva' },
  { grupo: 'triagem', chave: 'triagemLoteHora', tipo: 'int', min: 0, max: 23, unidade: 'h', nome: 'Hora da rotina da noite (fecha os lotes do dia)',
    desc: 'Nesta hora os lotes abertos fecham e ficam liberados para a PRF. O que for aprovado ou descartado depois entra no lote do dia seguinte.', depende: 'triagemAtiva' },

  { grupo: 'integracao', chave: 'prfMidia', tipo: 'bool', nome: 'Enviar fotos e vídeo pela API da PRF',
    desc: 'Desligado (padrão), a API entrega só os dados de cada registro (aprovados e descartados), sem links de foto ou vídeo, e as rotas de foto e vídeo da API ficam fechadas. Ligado, cada registro aprovado traz os links das fotos e do clipe.' },
];
export const GRUPOS = { video: 'Vídeo', registros: 'Registros e dados', uso: 'Uso do sistema', acesso: 'Acesso e sessões', cadastro: 'Consulta do veículo (cadastro pela placa)', triagem: 'Triagem de infrações', integracao: 'Integração PRF (API)' };

const def = (k) => DEFS.find((d) => d.chave === k);
const ler = (d) => (d.get ? d.get() : config[d.chave]);
async function gravar(d, v) { if (d.set) await d.set(v); else config[d.chave] = v; }

function validar(d, bruto) {
  if (d.tipo === 'bool') return bruto === true || bruto === 'true' || bruto === 1 || bruto === '1';
  if (d.tipo === 'texto' || d.tipo === 'segredo') {
    const t = String(bruto ?? '').trim().slice(0, 400);
    if (d.validar && t) { const v = d.validar(t); if (v == null) throw Object.assign(new Error(`${d.nome}: valor inválido.`), { status: 400 }); return v; }
    return t;
  }
  if (d.tipo === 'opcao') {
    if (!d.opcoes.some(([v]) => v === bruto)) throw Object.assign(new Error(`${d.nome}: opção inválida.`), { status: 400 });
    return bruto;
  }
  const n = Math.round(Number(bruto));
  if (!Number.isFinite(n)) throw Object.assign(new Error(`${d.nome}: informe um número.`), { status: 400 });
  if (n < d.min || n > d.max) throw Object.assign(new Error(`${d.nome}: use um valor entre ${d.min} e ${d.max}.`), { status: 400 });
  return n;
}

/** Na subida do servidor: guarda os padrões do .env e aplica o que estiver salvo no banco. */
export async function carregarConfiguracoes() {
  for (const d of DEFS) if (!d.semPadrao) padraoEnv[d.chave] = config[d.chave];
  let rows = [];
  try { rows = await q('SELECT chave, valor FROM configuracoes'); } catch { return; } // tabela ainda não criada (rode db:init)
  for (const r of rows) {
    const d = def(r.chave);
    if (!d || d.semPadrao) continue;
    try {
      const bruto = JSON.parse(r.valor);
      await gravar(d, validar(d, d.tipo === 'segredo' ? decrypt(bruto) : bruto));
    } catch { /* valor antigo inválido: fica o do .env */ }
  }
  if (rows.length) console.log(`[configurações] ${rows.length} ajuste(s) da tela aplicados sobre o .env`);
}

export async function listarConfiguracoes() {
  const salvos = new Map((await q('SELECT c.chave, c.atualizado_em, u.usuario FROM configuracoes c LEFT JOIN usuarios u ON u.id=c.atualizado_por').catch(() => []))
    .map((r) => [r.chave, r]));
  const mascara = (v) => (v ? { definida: true, final: String(v).slice(-4) } : { definida: false });
  return DEFS.map((d) => ({
    grupo: d.grupo, chave: d.chave, tipo: d.tipo, nome: d.nome, desc: d.desc || null, min: d.min ?? null, max: d.max ?? null, unidade: d.unidade || null,
    opcoes: d.opcoes || null, placeholder: d.placeholder || null,
    depende: d.depende || null,
    valor: d.tipo === 'segredo' ? mascara(ler(d)) : ler(d),
    padrao: d.semPadrao ? null : d.tipo === 'segredo' ? mascara(padraoEnv[d.chave]) : padraoEnv[d.chave],
    alterado: salvos.has(d.chave) ? { por: salvos.get(d.chave).usuario, em: salvos.get(d.chave).atualizado_em } : null,
  }));
}

export async function alterarConfiguracao(chave, valor, user) {
  const d = def(chave);
  if (!d) throw Object.assign(new Error('Configuração desconhecida.'), { status: 404 });
  const v = validar(d, valor);
  const antes = ler(d);
  await gravar(d, v);
  if (!d.semPadrao && v === padraoEnv[chave]) await q('DELETE FROM configuracoes WHERE chave=?', [chave]); // igual ao .env: não precisa guardar
  else if (!d.semPadrao) {
    await q(`INSERT INTO configuracoes (chave, valor, atualizado_por) VALUES (?,?,?)
             ON DUPLICATE KEY UPDATE valor=VALUES(valor), atualizado_por=VALUES(atualizado_por), atualizado_em=NOW()`, [chave, JSON.stringify(d.tipo === 'segredo' ? encrypt(v) || '' : v), user?.id ?? null]);
  }
  if (d.aplicar) await d.aplicar();
  console.warn(`[configurações] ${user?.usuario || '?'}: ${d.nome} ${d.tipo === 'segredo' ? (v ? 'alterada' : 'apagada') : `${fmt(antes)} → ${fmt(v)}`}`); // segredo nunca no log
  return v;
}

/** Volta ao valor do .env. */
export async function restaurarConfiguracao(chave, user) {
  const d = def(chave);
  if (!d || d.semPadrao) throw Object.assign(new Error('Esta configuração não tem padrão do .env.'), { status: 400 });
  await q('DELETE FROM configuracoes WHERE chave=?', [chave]);
  await gravar(d, padraoEnv[chave]);
  if (d.aplicar) await d.aplicar();
  console.warn(`[configurações] ${user?.usuario || '?'}: ${d.nome} voltou ao padrão (${fmt(padraoEnv[chave])})`);
}

const fmt = (v) => (v === true ? 'ligado' : v === false ? 'desligado' : String(v));
