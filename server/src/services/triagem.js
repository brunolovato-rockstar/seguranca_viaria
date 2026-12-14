// Triagem de infrações: fila, agentes ao vivo, passivo, revisão (2ª etapa), descarte, lotes e trilha.
// Regras completas (para consultar e mudar): docs/TRIAGEM.md
//
// Estados do registro (eventos.triagem):
//   na          não é infração (ANPR etc.): não passa pela triagem
//   pendente    passivo: chegou sem agente ativo, ou foi devolvido sem ninguém para receber
//   fila        fila ao vivo: espera o próximo agente livre
//   analise     com um agente (1ª etapa), ao vivo ou pelo passivo  (triagem_usuario_id, triagem_origem)
//   validado    1ª etapa feita, espera a revisão
//   revisao     com um revisor (2ª etapa)
//   aprovado    pronto: entra no lote do dia (lote_id) e vai para a PRF quando o lote fecha
//   descartado  com motivo; também entra no lote do dia e vai para a PRF (só os dados, com a situação e o motivo);
//               o supervisor pode reabrir (volta para pendente e sai do lote)
//
// Toda mudança de estado passa por mudar(), uma de cada vez (o servidor é um processo só),
// e grava uma linha em evento_log com quem, quando, de → para, motivo e o tempo no estado anterior.
import { q, one } from '../db.js';
import { config } from '../config.js';
import { broadcast, enviarPara } from '../ws.js';
import * as Enq from './enquadramento.js';

export const ESTADOS = {
  na: 'Não se aplica', pendente: 'Pendente (passivo)', fila: 'Na fila', analise: 'Em análise', validado: 'Validado (1ª etapa)',
  revisao: 'Em revisão', aprovado: 'Aprovado', descartado: 'Descartado',
};
const ABERTOS = ['fila', 'analise', 'pendente', 'validado', 'revisao']; // ainda não decididos (contam no prazo)

// Uma mudança de cada vez: duas pessoas nunca pegam o mesmo registro.
let corrente = Promise.resolve();
function serial(fn) {
  const r = corrente.then(fn, fn);
  corrente = r.catch(() => {});
  return r;
}

const erro = (status, msg) => Object.assign(new Error(msg), { status });
const AGORA = Symbol('agora'); // vira NOW(3) no SQL: todas as datas da triagem usam o relógio do banco, como o resto dos registros
const quem = (u) => (u ? { id: u.id, txt: u.usuario } : { id: null, txt: 'sistema' });

/** Muda o estado de um registro. Só muda se o estado atual estiver em "de" (e, com "dono", se o registro estiver com ele). */
async function mudar(id, { de, para, user, dono, set = {}, acao, detalhe = null, motivo = null }) {
  const e = await one(`SELECT id, chave, triagem, triagem_usuario_id, triagem_origem, validado_por,
                              TIMESTAMPDIFF(MICROSECOND, triagem_desde, NOW(3)) / 1000000 dur FROM eventos WHERE id=?`, [id]);
  if (!e) throw erro(404, 'Registro não encontrado.');
  if (de && !de.includes(e.triagem)) throw erro(409, `O registro #${id} está "${ESTADOS[e.triagem] || e.triagem}" e não pode mudar para "${ESTADOS[para]}".`);
  if (dono && e.triagem_usuario_id !== dono.id) throw erro(409, `O registro #${id} não está com você.`);
  const dur = e.dur == null ? null : Math.max(0, Number(e.dur));
  const campos = { triagem: para, triagem_desde: AGORA, ...set };
  const cols = Object.keys(campos);
  await q(`UPDATE eventos SET ${cols.map((c) => `\`${c}\`=${campos[c] === AGORA ? 'NOW(3)' : '?'}`).join(', ')} WHERE id=?`,
    [...cols.filter((c) => campos[c] !== AGORA).map((c) => campos[c]), id]);
  const u = quem(user);
  await q('INSERT INTO evento_log (evento_id, usuario_id, usuario_txt, acao, detalhe, motivo, estado_de, estado_para, duracao_s) VALUES (?,?,?,?,?,?,?,?,?)',
    [id, u.id, u.txt, acao, detalhe, motivo, e.triagem, para, dur == null ? null : Math.round(dur * 10) / 10]);
  // aviso leve para as telas que mostram o registro (feed do Vídeo Ao Vivo, listas)
  broadcast('triagem_evento', { id, triagem: para, triagem_usuario: set.triagem_usuario_id ? (user?.usuario || null) : null });
  return e;
}
const log = (id, user, acao, detalhe = null) => {
  const u = quem(user);
  return q('INSERT INTO evento_log (evento_id, usuario_id, usuario_txt, acao, detalhe) VALUES (?,?,?,?,?)', [id, u.id, u.txt, acao, detalhe]);
};

// ---------------------------------------------------------------- agentes e telas abertas
// Agente ao vivo = usuário com a tela Triagem ao vivo (ou Vídeo Ao Vivo) aberta e que escolheu Disponível ou Pausa.
// No Vídeo Ao Vivo o agente acompanha as câmeras e a infração abre num pop-up por cima.
const PAG = { aovivo: '/triagem/ao-vivo', video: '/ao-vivo', passivo: '/triagem/passivo', revisao: '/triagem/revisao' };
const TELAS_AOVIVO = [PAG.aovivo, PAG.video];
const telas = new Map();   // socket → { user, path }
const agentes = new Map(); // userId → { id, usuario, nome, modo: 'disponivel'|'pausa', desde, livreDesde }

const naTela = (userId, path) => [...telas.values()].some((t) => t.user.id === userId && (Array.isArray(path) ? path.includes(t.path) : t.path === path));
const agenteOnline = (a) => naTela(a.id, TELAS_AOVIVO);

/** WebSocket avisou: a pessoa abriu outra tela (path) ou fechou o sistema (path = null). */
export function paginaMudou(socket, user, path) {
  const antes = telas.get(socket)?.path;
  if (path) telas.set(socket, { user, path }); else telas.delete(socket);
  const eraTriagem = Object.values(PAG).includes(antes);
  if (eraTriagem && antes !== path) {
    setTimeout(() => verificarSoltos().catch((e) => console.error('[triagem]', e.message)), 20000); // tolera recarregar a página
    avisar();
  }
  if (TELAS_AOVIVO.includes(path)) avisar();
}

/** Há alguém triando ao vivo (disponível ou com um registro aberto)? */
async function haAgenteAtivo() {
  for (const a of agentes.values()) if (agenteOnline(a) && a.modo === 'disponivel') return true;
  const r = await q("SELECT DISTINCT triagem_usuario_id id FROM eventos WHERE triagem='analise' AND triagem_origem='aovivo'");
  return r.some((x) => { const a = agentes.get(x.id); return a && agenteOnline(a); });
}

/** Disponível ou Pausa (tela Triagem ao vivo). */
export function modoAgente(user, modo) {
  return serial(async () => {
    if (!config.triagemAtiva) throw erro(409, 'A triagem está desligada (Triagem → Regras e motivos).');
    if (!['disponivel', 'pausa'].includes(modo)) throw erro(400, 'Modo inválido.');
    const a = agentes.get(user.id) || { id: user.id, usuario: user.usuario, nome: user.nome, modo: null, desde: Date.now(), livreDesde: Date.now() };
    if (a.modo !== modo) { a.modo = modo; a.desde = Date.now(); if (modo === 'disponivel') a.livreDesde = Date.now(); }
    agentes.set(user.id, a);
    if (modo === 'pausa' && !(await haAgenteAtivo())) await esvaziarFila('Nenhum agente ativo');
    await distribuirInterno();
  }).then(() => { avisar(); return minha(user); });
}

/** Fila ao vivo → passivo (quando ninguém mais está triando ao vivo). */
async function esvaziarFila(motivo) {
  const ids = await q("SELECT id FROM eventos WHERE triagem='fila'");
  for (const { id } of ids) await mudar(id, { de: ['fila'], para: 'pendente', acao: 'Foi para o passivo', detalhe: motivo });
  return ids.length;
}

/** Entrega o registro mais antigo da fila a cada agente livre (o livre há mais tempo primeiro). */
async function distribuirInterno() {
  if (!config.triagemAtiva) return;
  const ocupados = new Set((await q("SELECT triagem_usuario_id id FROM eventos WHERE triagem='analise' AND triagem_origem='aovivo'")).map((r) => r.id));
  const livres = [...agentes.values()].filter((a) => a.modo === 'disponivel' && agenteOnline(a) && !ocupados.has(a.id)).sort((x, y) => x.livreDesde - y.livreDesde);
  for (const a of livres) {
    const e = await one(`SELECT id FROM eventos WHERE triagem='fila' AND (triagem_evitar_id IS NULL OR triagem_evitar_id<>?)
                         ORDER BY ocorrido_em, id LIMIT 1`, [a.id]);
    if (!e) break;
    await mudar(e.id, { de: ['fila'], para: 'analise', user: a, set: { triagem_usuario_id: a.id, triagem_origem: 'aovivo' }, acao: 'Em análise', detalhe: 'Triagem ao vivo' });
    enviarPara(a.id, 'triagem_atribuido', { id: e.id });
  }
}
export const distribuir = () => serial(distribuirInterno).then(avisar);

/** Infração nova (ingest, velocidade média, regra do servidor): fila ao vivo se houver agente ativo; senão fica no passivo. */
export function entrou(id) {
  if (!config.triagemAtiva) return Promise.resolve();
  return serial(async () => {
    if (await haAgenteAtivo()) {
      await mudar(id, { de: ['pendente'], para: 'fila', acao: 'Entrou na fila de triagem' });
      await distribuirInterno();
    }
  }).then(avisar).catch((e) => console.error('[triagem] entrada', id, e.message));
}

/** Registros presos com quem saiu da tela voltam; sem agente ativo, a fila vai para o passivo. */
const INICIO = Date.now();
export function verificarSoltos() {
  if (Date.now() - INICIO < 45000) return Promise.resolve(); // logo depois de reiniciar: espera as telas reconectarem
  return serial(async () => {
    const presos = await q("SELECT id, triagem, triagem_origem, triagem_usuario_id FROM eventos WHERE triagem IN ('analise','revisao')");
    let n = 0;
    for (const e of presos) {
      const pag = e.triagem === 'revisao' ? PAG.revisao : e.triagem_origem === 'aovivo' ? TELAS_AOVIVO : PAG.passivo;
      if (naTela(e.triagem_usuario_id, pag)) continue;
      await soltarInterno(e, null, 'O usuário saiu da tela');
      n += 1;
    }
    for (const a of [...agentes.values()]) if (!agenteOnline(a)) agentes.delete(a.id); // fechou a tela: sai da distribuição (volta clicando em Disponível)
    if (!(await haAgenteAtivo())) n += await esvaziarFila('Nenhum agente ativo');
    if (n) await distribuirInterno();
    return n;
  }).then((n) => { if (n) avisar(); });
}

/** Devolve um registro preso ao lugar de onde saiu. */
async function soltarInterno(e, user, detalhe) {
  if (e.triagem === 'revisao') {
    return mudar(e.id, { de: ['revisao'], para: 'validado', user, set: { triagem_usuario_id: null }, acao: 'Solto', detalhe });
  }
  const volta = e.triagem_origem === 'aovivo' && (await haAgenteAtivo()) ? 'fila' : 'pendente';
  return mudar(e.id, { de: ['analise'], para: volta, user, set: { triagem_usuario_id: null, triagem_origem: null }, acao: 'Solto', detalhe });
}

// ---------------------------------------------------------------- decisões
async function motivoValido(motivoId, obs) {
  const m = await one('SELECT * FROM descarte_motivos WHERE id=? AND ativo=1', [motivoId]);
  if (!m) throw erro(400, 'Escolha um motivo de descarte.');
  if (m.exige_texto && !String(obs || '').trim()) throw erro(400, `O motivo "${m.nome}" exige uma observação.`);
  return m;
}

/** Dia do lote: depois da hora da rotina da noite, já conta para o dia seguinte. */
export function loteDia(d = new Date()) {
  const x = new Date(d);
  if (config.triagemLoteHora > 0 && x.getHours() >= config.triagemLoteHora) x.setDate(x.getDate() + 1);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

/** Aprovado: entra no lote aberto do dia do seu tipo de infração. revisor = 2ª etapa; dono = quem precisa estar com o registro. */
async function aprovarInterno(id, user, { revisor, dono = null }) {
  const e = await one('SELECT id, chave, triagem FROM eventos WHERE id=?', [id]);
  const set = { triagem_usuario_id: null, triagem_origem: null, triagem_evitar_id: null, status_validacao: 'validado' };
  if (revisor) { set.revisado_por = user.id; set.revisado_em = AGORA; }
  else if (e.triagem === 'analise') { set.validado_por = user.id; set.validado_em = AGORA; } // etapa única: o agente assina
  await mudar(id, { de: revisor ? ['revisao'] : ['analise', 'validado'], para: 'aprovado', user, dono, set,
    acao: revisor ? 'Aprovado (2ª etapa)' : e.triagem === 'analise' ? 'Validado e aprovado' : 'Aprovado',
    detalhe: revisor ? 'Revisão concluída' : e.triagem === 'analise' ? 'Etapa única: assinatura do agente' : '2ª etapa desligada: vale a validação da 1ª etapa' });
  await entrarNoLote(id, e.chave);
}

/**
 * Decisão final (aprovado ou descartado) entra no lote aberto do dia do seu tipo de infração.
 * A PRF recebe as duas: quando o lote fecha (rotina da noite), tudo fica disponível na API, com a situação de cada um.
 */
async function entrarNoLote(id, chave) {
  const dia = loteDia();
  let lote = await one("SELECT id FROM lotes WHERE status='aberto' AND chave=? AND dia=? ORDER BY id DESC LIMIT 1", [chave, dia]);
  if (!lote) lote = { id: (await q('INSERT INTO lotes (chave, dia) VALUES (?,?)', [chave, dia])).insertId };
  await q("UPDATE eventos SET lote_id=?, status_prf='aguardando' WHERE id=?", [lote.id, id]);
  await q('UPDATE lotes SET qtd=qtd+1 WHERE id=?', [lote.id]);
  await log(id, null, `Entrou no lote #${lote.id}`, `Lote do dia ${dia.split('-').reverse().join('/')} · sai para a PRF quando o lote fechar`);
}

/**
 * Decisão sobre o registro que está com o usuário.
 * acao: validar | descartar | devolver | pular | aprovar
 */
export function decidir(user, id, acao, { motivo_id: motivoId, obs } = {}) {
  id = Number(id);
  obs = obs ? String(obs).slice(0, 300) : null;
  return serial(async () => {
    if (!config.triagemAtiva) throw erro(409, 'A triagem está desligada.');
    const e = await one('SELECT id, triagem, triagem_usuario_id, triagem_origem, validado_por FROM eventos WHERE id=?', [id]);
    if (!e) throw erro(404, 'Registro não encontrado.');
    if (e.triagem_usuario_id !== user.id) throw erro(409, `O registro #${id} não está com você (${ESTADOS[e.triagem] || e.triagem}).`);
    if (acao === 'validar') {
      if (e.triagem !== 'analise') throw erro(409, 'Só dá para validar um registro em análise.');
      await Enq.garantir(id, user); // grava o enquadramento padrão se o agente não mexeu; sem nenhum, não valida
      if (config.triagemEtapas >= 2) {
        await mudar(id, { de: ['analise'], para: 'validado', user, dono: user,
          set: { triagem_usuario_id: null, triagem_origem: null, triagem_evitar_id: null, validado_por: user.id, validado_em: AGORA },
          acao: 'Validado (1ª etapa)', detalhe: 'Assinatura do agente · segue para a revisão' });
      } else await aprovarInterno(id, user, { revisor: false, dono: user });
    } else if (acao === 'aprovar') {
      if (e.triagem !== 'revisao') throw erro(409, 'Só dá para aprovar um registro em revisão.');
      if (e.validado_por === user.id) throw erro(409, 'Você validou este registro na 1ª etapa: outra pessoa precisa revisar.');
      await Enq.garantir(id, user);
      await aprovarInterno(id, user, { revisor: true, dono: user });
    } else if (acao === 'descartar') {
      if (!['analise', 'revisao'].includes(e.triagem)) throw erro(409, 'Só dá para descartar um registro em análise ou em revisão.');
      const m = await motivoValido(motivoId, obs);
      await mudar(id, { de: ['analise', 'revisao'], para: 'descartado', user, dono: user,
        set: { triagem_usuario_id: null, triagem_origem: null, status_validacao: 'descartado', descarte_motivo_id: m.id, descarte_obs: obs },
        acao: 'Descartado', detalhe: obs || (e.triagem === 'revisao' ? 'Na revisão (2ª etapa)' : null), motivo: m.nome });
      await entrarNoLote(id, (await one('SELECT chave FROM eventos WHERE id=?', [id])).chave); // a PRF recebe os descartados também
    } else if (acao === 'devolver' || acao === 'pular') {
      if (e.triagem === 'revisao') { // revisor devolve à 1ª etapa: outro agente valida de novo
        const volta = (await haAgenteAtivo()) ? 'fila' : 'pendente';
        await mudar(id, { de: ['revisao'], para: volta, user, dono: user,
          set: { triagem_usuario_id: null, triagem_origem: null, validado_por: null, validado_em: null, triagem_evitar_id: e.validado_por },
          acao: 'Devolvido à 1ª etapa', detalhe: obs, motivo: null });
      } else if (e.triagem === 'analise') {
        const volta = e.triagem_origem === 'aovivo' && (await haAgenteAtivo()) ? 'fila' : 'pendente';
        await mudar(id, { de: ['analise'], para: volta, user, dono: user,
          set: { triagem_usuario_id: null, triagem_origem: null, triagem_evitar_id: user.id },
          acao: acao === 'pular' ? 'Pulado' : 'Devolvido', detalhe: obs || (acao === 'pular' ? 'Pulou no passivo' : 'Não consegui decidir: vai para outro agente') });
      } else throw erro(409, 'Este registro não pode ser devolvido agora.');
      if (acao === 'devolver') await q('UPDATE eventos SET devolucoes=devolucoes+1 WHERE id=?', [id]);
    } else throw erro(400, 'Ação inválida.');
    if (e.triagem_origem === 'aovivo') { const a = agentes.get(user.id); if (a) a.livreDesde = Date.now(); }
    await distribuirInterno();
  }).then(() => { avisar(); return minha(user); });
}

/** Passivo e revisão: pega um registro (o escolhido ou o próximo dos filtros). Solta o que a pessoa tinha antes. */
export function pegar(user, tipo, { id, filtros = {} } = {}) {
  return serial(async () => {
    if (!config.triagemAtiva) throw erro(409, 'A triagem está desligada.');
    const estado = tipo === 'revisao' ? 'validado' : 'pendente';
    const preso = tipo === 'revisao' ? "triagem='revisao'" : "triagem='analise' AND triagem_origem='passivo'";
    const atual = await one(`SELECT id, triagem, triagem_origem FROM eventos WHERE ${preso} AND triagem_usuario_id=?`, [user.id]);
    if (atual && Number(id) === atual.id) return atual.id;
    let alvo;
    if (id) {
      alvo = await one('SELECT id, triagem, validado_por FROM eventos WHERE id=?', [id]);
      if (!alvo || alvo.triagem !== estado) throw erro(409, `O registro #${id} já não está ${tipo === 'revisao' ? 'aguardando revisão' : 'no passivo'}: outra pessoa pegou ou ele mudou.`);
      if (tipo === 'revisao' && alvo.validado_por === user.id) throw erro(409, 'Você validou este registro na 1ª etapa: outra pessoa precisa revisar.');
    } else {
      const { where, params } = filtrosSql(filtros);
      const extra = tipo === 'revisao' ? 'AND (e.validado_por IS NULL OR e.validado_por<>?)' : 'AND (e.triagem_evitar_id IS NULL OR e.triagem_evitar_id<>?)';
      alvo = await one(`SELECT e.id FROM eventos e WHERE e.triagem=? ${extra} ${where} ORDER BY e.ocorrido_em, e.id LIMIT 1`, [estado, user.id, ...params]);
      if (!alvo) { if (atual) await soltarInterno(atual, user, 'Passou para o próximo'); return null; }
    }
    if (atual) await soltarInterno(atual, user, 'Passou para outro registro');
    await mudar(alvo.id, { de: [estado], para: tipo === 'revisao' ? 'revisao' : 'analise', user,
      set: tipo === 'revisao' ? { triagem_usuario_id: user.id } : { triagem_usuario_id: user.id, triagem_origem: 'passivo' },
      acao: tipo === 'revisao' ? 'Em revisão' : 'Em análise', detalhe: tipo === 'revisao' ? 'Revisão (2ª etapa)' : 'Passivo' });
    return alvo.id;
  }).then((r) => { avisar(); return r; });
}

/** Solta o registro que a pessoa tem na tela (fechou o painel, trocou de filtro). */
export function soltar(user, tipo) {
  return serial(async () => {
    const preso = tipo === 'revisao' ? "triagem='revisao'" : tipo === 'aovivo' ? "triagem='analise' AND triagem_origem='aovivo'" : "triagem='analise' AND triagem_origem='passivo'";
    const atual = await one(`SELECT id, triagem, triagem_origem FROM eventos WHERE ${preso} AND triagem_usuario_id=?`, [user.id]);
    if (atual) await soltarInterno(atual, user, 'Fechou o registro');
    await distribuirInterno();
  }).then(avisar);
}

/** Supervisor: descartado volta para o passivo. Se tinha sido juntado, separa de novo (o principal perde o que veio dele, se ainda não foi aprovado). */
export function reabrir(user, id, obs) {
  return serial(async () => {
    id = Number(id);
    const e = await one('SELECT juntado_a, lote_id FROM eventos WHERE id=?', [id]);
    await mudar(id, { de: ['descartado'], para: 'pendente', user,
      set: { status_validacao: 'aguardando', status_prf: 'aguardando', descarte_motivo_id: null, descarte_obs: null, validado_por: null, validado_em: null, revisado_por: null, revisado_em: null, juntado_a: null, lote_id: null, prf_fila_em: null },
      acao: 'Reaberto', detalhe: obs ? String(obs).slice(0, 300) : 'Volta para o passivo' });
    // saiu do lote: se ele ainda está aberto, desconta (se já foi para a PRF, a nova decisão vai de novo, como reenvio)
    if (e?.lote_id) await q("UPDATE lotes SET qtd=GREATEST(qtd-1,0) WHERE id=? AND status='aberto'", [e.lote_id]);
    if (e?.juntado_a) {
      const p = await one('SELECT triagem FROM eventos WHERE id=?', [e.juntado_a]);
      if (p && p.triagem !== 'aprovado') await q("DELETE FROM evento_enquadramentos WHERE evento_id=? AND origem='juntado' AND de_evento_id=?", [e.juntado_a, id]);
      await log(e.juntado_a, user, 'Separado', `O registro #${id}, que tinha sido juntado a este, foi reaberto${p && p.triagem !== 'aprovado' ? ': os enquadramentos que vieram dele saíram' : ''}`);
    }
  }).then(avisar);
}

/**
 * Mesma passagem: junta o registro "outro" ao registro que está com o usuário (id).
 * Os enquadramentos do outro vêm para este (origem 'juntado'); o outro sai como descartado com o motivo
 * "Juntado a outro registro (mesma passagem)" e juntado_a = id. O outro precisa estar livre (pendente, fila ou validado).
 */
export function juntar(user, id, outroId) {
  id = Number(id); outroId = Number(outroId);
  return serial(async () => {
    if (!config.triagemAtiva) throw erro(409, 'A triagem está desligada.');
    const e = await one('SELECT id, triagem, triagem_usuario_id FROM eventos WHERE id=?', [id]);
    if (!e) throw erro(404, 'Registro não encontrado.');
    if (e.triagem_usuario_id !== user.id || !['analise', 'revisao'].includes(e.triagem)) throw erro(409, 'Só quem está com o registro (em análise ou em revisão) pode juntar.');
    const mp = (await Enq.mesmaPassagem(id)).find((x) => x.id === outroId);
    if (!mp) throw erro(409, `O registro #${outroId} não é da mesma passagem (câmera, placa/faixa e ± ${config.triagemPassagemS} s).`);
    if (!mp.pode_juntar) {
      throw erro(409, mp.com ? `O registro #${outroId} está com ${mp.com} (${ESTADOS[mp.triagem]}). Espere ou peça para soltar.`
        : `O registro #${outroId} já está "${ESTADOS[mp.triagem] || mp.triagem}" e não pode ser juntado.`);
    }
    const m = await one("SELECT id, nome FROM descarte_motivos WHERE nome LIKE 'Juntado a outro registro%' ORDER BY ativo DESC, id LIMIT 1");
    const cat = new Map((await Enq.catalogo(true)).map((x) => [x.id, x]));
    // se o principal ainda não tinha nada gravado, grava antes o padrão dele (senão o padrão some ao juntar)
    await Enq.garantir(id, user).catch(() => {});
    const trouxe = [];
    for (const enqId of mp.enquadramentos) {
      const r = await q("INSERT IGNORE INTO evento_enquadramentos (evento_id, enquadramento_id, origem, de_evento_id, usuario_id) VALUES (?,?, 'juntado', ?, ?)", [id, enqId, outroId, user.id]);
      if (r.affectedRows) trouxe.push(Enq.rotulo(cat.get(enqId)));
    }
    await mudar(outroId, { de: ['pendente', 'fila', 'validado'], para: 'descartado', user,
      set: { triagem_usuario_id: null, triagem_origem: null, status_validacao: 'descartado', descarte_motivo_id: m?.id || null, descarte_obs: `Juntado ao #${id}`, juntado_a: id },
      acao: 'Juntado', detalhe: `Mesma passagem: juntado ao registro #${id}`, motivo: m?.nome || 'Juntado a outro registro (mesma passagem)' });
    await entrarNoLote(outroId, (await one('SELECT chave FROM eventos WHERE id=?', [outroId])).chave);
    await q('UPDATE eventos SET juntado_a=? WHERE juntado_a=?', [id, outroId]); // o que estava juntado ao outro passa para este
    await log(id, user, 'Juntou registro', `#${outroId} (${mp.analitico}, ${mp.dif_s >= 0 ? '+' : ''}${String(mp.dif_s).replace('.', ',')} s)${trouxe.length ? ` · trouxe ${trouxe.join(', ')}` : ' · sem enquadramento novo'}`);
    await distribuirInterno();
  }).then(() => { avisar(); return Enq.estado(id, user); });
}

/** Passivo: descarta vários de uma vez com o mesmo motivo (só os que estão pendentes, sem ninguém com eles). */
export function descartarGrupo(user, ids, motivoId, obs) {
  obs = obs ? String(obs).slice(0, 300) : null;
  return serial(async () => {
    const m = await motivoValido(motivoId, obs);
    let ok = 0; const falhas = [];
    for (const id of (ids || []).slice(0, 500).map(Number)) {
      try {
        await mudar(id, { de: ['pendente'], para: 'descartado', user,
          set: { status_validacao: 'descartado', descarte_motivo_id: m.id, descarte_obs: obs, triagem_evitar_id: null },
          acao: 'Descartado', detalhe: obs ? `Em grupo · ${obs}` : 'Em grupo (passivo)', motivo: m.nome });
        await entrarNoLote(id, (await one('SELECT chave FROM eventos WHERE id=?', [id])).chave);
        ok += 1;
      } catch { falhas.push(id); }
    }
    return { descartados: ok, ignorados: falhas };
  }).then((r) => { avisar(); return r; });
}

/** Triagem desligada (Registros → Validar, como antes): o registro fica aprovado sem lote. */
export async function validacaoDireta(id, user) {
  await q("UPDATE eventos SET triagem='aprovado', triagem_desde=NOW(3), triagem_usuario_id=NULL, triagem_origem=NULL WHERE id=? AND triagem<>'na'", [id]);
  void user;
}

// ---------------------------------------------------------------- lotes
/** Fecha o lote: fica liberado para a PRF coletar pela API. */
export function fecharLote(id, por) {
  return serial(() => fecharLoteInterno(Number(id), por)).then((r) => { avisar(); return r; });
}
async function fecharLoteInterno(id, por) {
  const l = await one('SELECT * FROM lotes WHERE id=?', [id]);
  if (!l) throw erro(404, 'Lote não encontrado.');
  if (l.status !== 'aberto') throw erro(409, `O lote #${id} já foi fechado.`);
  await q("UPDATE lotes SET status='liberado', fechado_em=NOW(), fechado_por=? WHERE id=?", [por, id]);
  const evs = await q("SELECT id FROM eventos WHERE lote_id=? AND triagem IN ('aprovado','descartado') AND status_prf='aguardando'", [id]);
  if (evs.length) await q(`UPDATE eventos SET status_prf='fila', prf_fila_em=NOW(3) WHERE id IN (${evs.map(() => '?').join(',')})`, evs.map((x) => x.id));
  for (const e of evs) await log(e.id, null, 'Disponível para a PRF (API)', `Lote #${id} liberado${por === 'rotina' ? ' pela rotina da noite' : ` por ${por}`}`);
  return { id, registros: evs.length };
}

/** Rotina (a cada minuto): fecha os lotes de dias que já passaram da hora da rotina da noite. */
async function rotinaLotes() {
  if (!config.triagemAtiva) return;
  const velhos = await q("SELECT id FROM lotes WHERE status='aberto' AND dia < ?", [loteDia()]);
  if (!velhos.length) return;
  for (const l of velhos) await serial(() => fecharLoteInterno(l.id, 'rotina')).catch((e) => console.error('[triagem] lote', l.id, e.message));
  console.log(`[triagem] rotina da noite: ${velhos.length} lote(s) fechado(s) e liberado(s) para a PRF`);
  avisar();
}

/** API da PRF coletou: lote com tudo entregue vira "coletado". */
export async function conferirColeta(loteIds) {
  const ids = [...new Set(loteIds.filter(Boolean))];
  if (!ids.length) return;
  await q(`UPDATE lotes l SET l.status='coletado', l.coletado_em=NOW() WHERE l.status='liberado' AND l.id IN (${ids.map(() => '?').join(',')})
           AND NOT EXISTS (SELECT 1 FROM eventos e WHERE e.lote_id=l.id AND e.triagem IN ('aprovado','descartado') AND e.status_prf<>'enviado')`, ids);
}

// ---------------------------------------------------------------- regras mudaram (tela Regras e motivos)
export function regrasMudaram() {
  return serial(async () => {
    if (!config.triagemAtiva) { // desligou: solta tudo e esvazia a fila
      for (const e of await q("SELECT id, triagem, triagem_origem FROM eventos WHERE triagem IN ('analise','revisao')")) await soltarInterno(e, null, 'Triagem desligada');
      await esvaziarFila('Triagem desligada');
      agentes.clear();
    }
    if (config.triagemEtapas < 2) { // sem 2ª etapa: o que esperava revisão já vale
      for (const e of await q("SELECT id, triagem FROM eventos WHERE triagem='revisao'")) await soltarInterno(e, null, '2ª etapa desligada');
      for (const { id } of await q("SELECT id FROM eventos WHERE triagem='validado'")) {
        await aprovarInterno(id, null, { revisor: false }).catch((err) => console.error('[triagem] etapa única', id, err.message));
      }
    }
  }).then(avisar);
}

// ---------------------------------------------------------------- consultas
/** Filtros do passivo e da revisão: camera, chaves, de, ate, placa, prazo (a1|a2|a3|vencido). */
export function filtrosSql(f = {}) {
  const w = []; const p = [];
  if (f.camera) { w.push('e.camera_id=?'); p.push(Number(f.camera)); }
  const ch = String(f.chaves || f.chave || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (ch.length) { w.push(`e.chave IN (${ch.map(() => '?').join(',')})`); p.push(...ch); }
  if (f.de) { w.push('e.ocorrido_em >= ?'); p.push(`${f.de} 00:00:00`); }
  if (f.ate) { w.push('e.ocorrido_em <= ?'); p.push(`${f.ate} 23:59:59.999`); }
  if (f.placa) { w.push('e.placa LIKE ?'); p.push(`%${String(f.placa).toUpperCase().replace(/[^A-Z0-9]/g, '')}%`); }
  const lim = { a1: config.triagemAlerta1Dias, a2: config.triagemAlerta2Dias, a3: config.triagemAlerta3Dias, vencido: config.triagemPrazoDias }[f.prazo];
  if (lim) { w.push('e.ocorrido_em <= NOW() - INTERVAL ? DAY'); p.push(lim); }
  return { where: w.length ? `AND ${w.join(' AND ')}` : '', params: p };
}

/** Nível do prazo pela idade do registro. */
export function prazoDe(ocorrido) {
  const idade = Math.floor((Date.now() - new Date(ocorrido).getTime()) / 86400000);
  const P = config.triagemPrazoDias;
  const nivel = idade >= P ? 'vencido' : config.triagemAlerta3Dias && idade >= config.triagemAlerta3Dias ? 'a3'
    : config.triagemAlerta2Dias && idade >= config.triagemAlerta2Dias ? 'a2' : config.triagemAlerta1Dias && idade >= config.triagemAlerta1Dias ? 'a1' : 'ok';
  return { idade, restam: P - idade, nivel };
}

export const regras = () => ({
  ativa: config.triagemAtiva, etapas: config.triagemEtapas, prazo_dias: config.triagemPrazoDias,
  alertas: [config.triagemAlerta1Dias, config.triagemAlerta2Dias, config.triagemAlerta3Dias], lote_hora: config.triagemLoteHora,
  clipes: config.clipesAtivo, // tela: sem clipe ligado, não mostra "Vídeo: gerando…"
  cadastro: config.cadastroAtivo, // tela: com a consulta da placa desligada, a conferência mostra só o que a câmera viu
});

/** Barra da fila: o que está esperando, quem está triando e os alertas de prazo. */
export async function barra() {
  const c = await one(`SELECT
      SUM(triagem='fila') fila, SUM(triagem='analise' AND triagem_origem='aovivo') analise, SUM(triagem='pendente') pendente,
      SUM(triagem='analise' AND triagem_origem='passivo') analise_passivo, SUM(triagem='validado') validado, SUM(triagem='revisao') revisao,
      TIMESTAMPDIFF(SECOND, MIN(IF(triagem='fila', triagem_desde, NULL)), NOW()) espera_s, MIN(IF(triagem='pendente', ocorrido_em, NULL)) pendente_mais_antigo,
      SUM(ocorrido_em <= NOW() - INTERVAL ? DAY) a1, SUM(ocorrido_em <= NOW() - INTERVAL ? DAY) a2, SUM(ocorrido_em <= NOW() - INTERVAL ? DAY) a3,
      SUM(ocorrido_em <= NOW() - INTERVAL ? DAY) vencidos
    FROM eventos WHERE triagem IN (${ABERTOS.map(() => '?').join(',')})`,
  [config.triagemAlerta1Dias || 100000, config.triagemAlerta2Dias || 100000, config.triagemAlerta3Dias || 100000, config.triagemPrazoDias, ...ABERTOS]);
  const lotes = await one("SELECT COUNT(*) abertos, COALESCE(SUM(qtd),0) registros FROM lotes WHERE status='aberto'");
  const ag = agentesResumo(await q("SELECT triagem_usuario_id id FROM eventos WHERE triagem='analise' AND triagem_origem='aovivo'"));
  const n = (v) => Number(v || 0);
  return {
    regras: regras(),
    fila: n(c.fila), analise: n(c.analise), pendente: n(c.pendente), analise_passivo: n(c.analise_passivo), validado: n(c.validado), revisao: n(c.revisao),
    espera_s: n(c.espera_s),
    pendente_mais_antigo: c.pendente_mais_antigo,
    alertas: { a1: n(c.a1), a2: n(c.a2), a3: n(c.a3), vencidos: n(c.vencidos) },
    lotes_abertos: n(lotes.abertos), lotes_registros: n(lotes.registros),
    agentes: ag,
  };
}
function agentesResumo(comItem) {
  const ocupados = new Set(comItem.map((r) => r.id));
  const on = [...agentes.values()].filter(agenteOnline);
  return {
    online: on.length,
    disponiveis: on.filter((a) => a.modo === 'disponivel' && !ocupados.has(a.id)).length,
    em_analise: on.filter((a) => ocupados.has(a.id)).length,
    pausa: on.filter((a) => a.modo === 'pausa' && !ocupados.has(a.id)).length,
  };
}

/** Situação do agente na tela Triagem ao vivo. */
export async function minha(user) {
  const a = agentes.get(user.id);
  const atual = await one("SELECT id, TIMESTAMPDIFF(SECOND, triagem_desde, NOW()) s FROM eventos WHERE triagem='analise' AND triagem_origem='aovivo' AND triagem_usuario_id=?", [user.id]);
  const status = !a || !agenteOnline(a) ? 'offline' : atual ? 'em_analise' : a.modo === 'pausa' ? 'pausa' : 'disponivel';
  return { modo: a?.modo || null, status, modo_s: a ? Math.round((Date.now() - a.desde) / 1000) : null, atual: atual?.id || null, atual_s: atual ? Number(atual.s) : null };
}

/** Status de cada agente para o painel. */
export async function statusAgentes() {
  const comItem = await q(`SELECT e.id, e.triagem, e.triagem_origem, e.triagem_usuario_id uid, TIMESTAMPDIFF(SECOND, e.triagem_desde, NOW()) s, e.chave, a.nome analitico_nome
                             FROM eventos e LEFT JOIN analiticos a ON a.chave=e.chave WHERE e.triagem IN ('analise','revisao')`);
  const porUser = new Map();
  for (const t of telas.values()) {
    if (!Object.values(PAG).includes(t.path)) continue;
    if (t.path === PAG.video && !agentes.has(t.user.id)) continue; // no Vídeo Ao Vivo só conta quem entrou na triagem
    const u = porUser.get(t.user.id) || { id: t.user.id, usuario: t.user.usuario, nome: t.user.nome, telas: new Set() };
    u.telas.add(t.path); porUser.set(t.user.id, u);
  }
  for (const a of agentes.values()) if (!porUser.has(a.id)) porUser.set(a.id, { id: a.id, usuario: a.usuario, nome: a.nome, telas: new Set() });
  return [...porUser.values()].map((u) => {
    const a = agentes.get(u.id);
    const item = comItem.find((x) => x.uid === u.id);
    const aoVivo = u.telas.has(PAG.aovivo) || u.telas.has(PAG.video);
    const status = item ? (item.triagem === 'revisao' ? 'em_revisao' : 'em_analise')
      : aoVivo && a?.modo === 'disponivel' ? 'disponivel' : aoVivo && a?.modo === 'pausa' ? 'pausa' : u.telas.size ? 'na_tela' : 'offline';
    return {
      id: u.id, usuario: u.usuario, nome: u.nome, status, modo: a?.modo || null, modo_s: a ? Math.round((Date.now() - a.desde) / 1000) : null,
      telas: [...u.telas], atual: item ? { id: item.id, chave: item.chave, analitico_nome: item.analitico_nome, s: Number(item.s), onde: item.triagem === 'revisao' ? 'revisao' : item.triagem_origem } : null,
    };
  });
}

// ---------------------------------------------------------------- avisos às telas
let tAviso = null;
/** Avisa todas as telas (agrupado em 1 s) que a fila mudou: barra do topo, contadores do menu, painel. */
export function avisar() {
  if (tAviso) return;
  tAviso = setTimeout(async () => {
    tAviso = null;
    try { broadcast('triagem', { barra: await barra() }); } catch (e) { console.error('[triagem] aviso', e.message); }
  }, 1000);
}

export function iniciarTriagem() {
  setInterval(() => rotinaLotes().catch((e) => console.error('[triagem] rotina', e.message)), 60000).unref();
  setInterval(() => verificarSoltos().catch((e) => console.error('[triagem]', e.message)), 60000).unref();
  setTimeout(() => verificarSoltos().catch(() => {}), 46000).unref();
  rotinaLotes().catch(() => {});
  console.log(`[triagem] ${config.triagemAtiva ? `ligada · ${config.triagemEtapas} etapa(s) · prazo ${config.triagemPrazoDias} dias · lotes fecham às ${config.triagemLoteHora}h` : 'desligada (validação direta em Registros)'}`);
}
