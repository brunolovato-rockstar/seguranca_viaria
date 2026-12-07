// Perfis de acesso: o que cada perfil vê no menu e o que pode fazer em cada tela.
// Cada item tem até dois níveis: "ver" (abre a tela, só consulta) e "agir" (faz as ações da tela).
// Sem o item no perfil, a tela some do menu e a API responde 403.
// Regras completas em docs/TRIAGEM.md (seção "Perfis e menu").

export const NIVEIS = { ver: 1, agir: 2 };

/** grupo, chave, nome e o que cada nível significa naquele item (só os níveis listados existem). */
export const ITENS = [
  { grupo: 'Monitoramento', chave: 'dashboard', nome: 'Dashboard', niveis: { ver: 'Ver' } },
  { grupo: 'Monitoramento', chave: 'ao_vivo', nome: 'Vídeo Ao Vivo', niveis: { ver: 'Ver', agir: 'Gravar vídeo e pausar a captura' } },
  { grupo: 'Monitoramento', chave: 'gravacoes', nome: 'Gravações', niveis: { ver: 'Ver e baixar', agir: 'Excluir' } },
  { grupo: 'Monitoramento', chave: 'registros', nome: 'Registros', niveis: { ver: 'Ver', agir: 'Corrigir placa e marca do vídeo' } },
  { grupo: 'Monitoramento', chave: 'veiculo', nome: 'Consulta de placa', niveis: { ver: 'Ver' } },
  { grupo: 'Monitoramento', chave: 'mapa', nome: 'Mapa', niveis: { ver: 'Ver' } },
  { grupo: 'Monitoramento', chave: 'velocidade_media', nome: 'Velocidade Média', niveis: { ver: 'Ver', agir: 'Cadastrar trechos' } },
  { grupo: 'Monitoramento', chave: 'trafego', nome: 'Tráfego (SAT)', niveis: { ver: 'Ver' } },

  { grupo: 'Triagem', chave: 'triagem_painel', nome: 'Painel da triagem', niveis: { ver: 'Só os próprios números', agir: 'Equipe toda' } },
  { grupo: 'Triagem', chave: 'triagem_aovivo', nome: 'Triagem ao vivo (1ª etapa)', niveis: { agir: 'Triar' } },
  { grupo: 'Triagem', chave: 'triagem_revisao', nome: 'Revisão (2ª etapa)', niveis: { ver: 'Ver a lista', agir: 'Revisar' } },
  { grupo: 'Triagem', chave: 'triagem_passivo', nome: 'Passivo', niveis: { ver: 'Ver a lista', agir: 'Triar e descartar em grupo' } },
  { grupo: 'Triagem', chave: 'triagem_lotes', nome: 'Lotes', niveis: { ver: 'Ver', agir: 'Fechar lote à mão' } },
  { grupo: 'Triagem', chave: 'triagem_reabrir', nome: 'Reabrir descartados', niveis: { agir: 'Reabrir' }, acao: true },
  { grupo: 'Triagem', chave: 'triagem_regras', nome: 'Regras e motivos', niveis: { ver: 'Ver', agir: 'Alterar' } },

  { grupo: 'Dispositivos', chave: 'cameras', nome: 'Câmeras', niveis: { ver: 'Ver', agir: 'Cadastrar e editar' } },
  { grupo: 'Dispositivos', chave: 'analiticos', nome: 'Analíticos de IA', niveis: { ver: 'Ver', agir: 'Ligar, desligar e liberar' } },

  { grupo: 'Sistema', chave: 'diagnostico', nome: 'Diagnóstico', niveis: { ver: 'Eventos das câmeras', agir: 'Também sistema, log e ações' } },
  { grupo: 'Sistema', chave: 'telemetria', nome: 'Telemetria', niveis: { ver: 'Ver' } },
  { grupo: 'Sistema', chave: 'log_acesso', nome: 'Log de acesso', niveis: { ver: 'Só o próprio', agir: 'De todos' } },
  { grupo: 'Sistema', chave: 'usuarios', nome: 'Usuários', niveis: { ver: 'Ver', agir: 'Criar e editar' } },
  { grupo: 'Sistema', chave: 'integracao_prf', nome: 'Integração PRF', niveis: { agir: 'Gerenciar tokens' } },
  { grupo: 'Sistema', chave: 'configuracoes', nome: 'Configurações', niveis: { agir: 'Alterar' } },
  { grupo: 'Sistema', chave: 'sugestoes', nome: 'Sugestões e melhorias', niveis: { ver: 'Ver as de todos', agir: 'Responder e mudar o status' } },
];
export const CHAVES = new Set(ITENS.map((i) => i.chave));

const MONIT_VER = { dashboard: 'ver', ao_vivo: 'ver', gravacoes: 'ver', registros: 'ver', veiculo: 'ver', mapa: 'ver', velocidade_media: 'ver', trafego: 'ver' };

/** Perfis que o sistema já traz (o administrador pode editar ou criar outros). */
export const PERFIS_PADRAO = [
  { nome: 'Administrador', descricao: 'Tudo, inclusive perfis, integração e configurações.', admin: 1, permissoes: {} },
  { nome: 'Supervisor de triagem', descricao: 'PRF. Acompanha a equipe, fecha lotes, reabre descartados e cuida das regras da triagem.', admin: 0,
    permissoes: { ...MONIT_VER, registros: 'agir', triagem_painel: 'agir', triagem_aovivo: 'agir', triagem_revisao: 'agir', triagem_passivo: 'agir',
      triagem_lotes: 'agir', triagem_reabrir: 'agir', triagem_regras: 'agir', cameras: 'ver', analiticos: 'ver', diagnostico: 'ver', telemetria: 'ver',
      log_acesso: 'agir', usuarios: 'agir', sugestoes: 'ver' } },
  { nome: 'Agente', descricao: 'PRF. Faz a 1ª etapa da triagem: ao vivo e passivo.', admin: 0,
    permissoes: { ...MONIT_VER, triagem_painel: 'ver', triagem_aovivo: 'agir', triagem_passivo: 'agir', log_acesso: 'ver' } },
  { nome: 'Revisor', descricao: 'PRF. Faz a 2ª etapa: revisa o que os agentes validaram.', admin: 0,
    permissoes: { ...MONIT_VER, triagem_painel: 'ver', triagem_revisao: 'agir', triagem_passivo: 'agir', triagem_lotes: 'ver', log_acesso: 'ver' } },
  { nome: 'Operador', descricao: 'Acompanhamento: vê o monitoramento, não tria.', admin: 0,
    permissoes: { ...MONIT_VER, ao_vivo: 'agir', cameras: 'ver', analiticos: 'ver', diagnostico: 'ver', telemetria: 'ver', log_acesso: 'ver' } },
  { nome: 'Técnico', descricao: 'Pumatronix. Câmeras, analíticos e diagnóstico; não vê Registros nem Consulta de placa, e não tria.', admin: 0,
    permissoes: { dashboard: 'ver', ao_vivo: 'agir', gravacoes: 'ver', mapa: 'ver', velocidade_media: 'ver', trafego: 'ver',
      cameras: 'agir', analiticos: 'agir', diagnostico: 'agir', telemetria: 'ver', log_acesso: 'ver' } },
];

/** Limpa o que veio da tela: só itens conhecidos e níveis que o item aceita. */
export function normalizarPermissoes(p) {
  const out = {};
  for (const it of ITENS) {
    const v = p?.[it.chave];
    if (v && it.niveis[v]) out[it.chave] = v;
  }
  return out;
}

/** O perfil tem o item no nível pedido? (admin tem tudo) */
export function temPermissao(perfil, chave, nivel = 'ver') {
  if (!perfil) return false;
  if (perfil.admin) return true;
  const v = perfil.permissoes?.[chave];
  return !!v && NIVEIS[v] >= NIVEIS[nivel];
}

/** A contém tudo o que B tem? (supervisor só dá a alguém um perfil que não passe do dele) */
export function contem(a, b) {
  if (a.admin) return true;
  if (b.admin) return false;
  return Object.entries(b.permissoes || {}).every(([k, v]) => temPermissao(a, k, v));
}
