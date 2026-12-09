// Enquadramentos (artigos do CTB / códigos da PRF) dos registros e "mesma passagem".
// Regras: docs/TRIAGEM.md, seção 5.2.
//
// - Cada analítico sugere um ou mais enquadramentos (analitico_enquadramentos); os marcados como padrão já vêm
//   selecionados. Velocidade: o padrão sai pela faixa de excesso (regra {excesso_min, excesso_max} em %).
// - O agente confirma, tira ou acrescenta (qualquer item ativo da lista). Ao validar/aprovar, se o registro
//   ainda não tem enquadramento gravado, grava o padrão; sem nenhum, não valida (config triagemEnqObrigatorio).
// - Mesma passagem: outros registros de infração da mesma câmera, ± triagemPassagemS segundos, com a mesma placa
//   (ou a mesma faixa quando falta a placa). O agente junta: os enquadramentos do outro vêm para este e o outro
//   sai como descartado ("Juntado a outro registro"). O juntar em si fica em services/triagem.js (muda estado).
import { q, one } from '../db.js';
import { config } from '../config.js';

export const GRAVIDADES = { leve: 'Leve', media: 'Média', grave: 'Grave', gravissima: 'Gravíssima' };
const erro = (status, msg) => Object.assign(new Error(msg), { status });
const json = (v) => { if (typeof v !== 'string') return v ?? null; try { return JSON.parse(v); } catch { return null; } };
export const rotulo = (x) => `${x.codigo ? `${x.codigo} · ` : ''}${x.artigo}`;

export async function catalogo(todos = false) {
  return q(`SELECT id, codigo, artigo, descricao, gravidade, ativo, ordem FROM enquadramentos ${todos ? '' : 'WHERE ativo=1'} ORDER BY ordem, id`);
}

/** Excesso de velocidade em % (velocidade média: o calculado no trecho; pontual: velocidade x limite do ponto). */
async function excesso(ev) {
  const d = json(ev.dados);
  if (d?.vel_media?.excesso_pct != null) return Number(d.vel_media.excesso_pct);
  const v = Number(ev.velocidade);
  const sl = d?.Events?.[0]?.TrafficCar?.SpeedLimit; // Dahua: [mínima, máxima] quando a câmera manda
  let lim = Number(d?.limite_kmh) || Number(Array.isArray(sl) ? sl[sl.length - 1] : sl) || null;
  if (!lim && ev.camera_id) lim = Number((await one('SELECT limite_kmh FROM cameras WHERE id=?', [ev.camera_id]))?.limite_kmh) || null;
  return v && lim ? Math.round(((v - lim) / lim) * 1000) / 10 : null;
}

/** O que o analítico sugere para o registro: [{id, padrao, regra}] */
export async function sugeridos(ev) {
  if (!ev?.chave) return [];
  const links = await q(`SELECT ae.enquadramento_id id, ae.padrao, ae.regra FROM analitico_enquadramentos ae
      JOIN enquadramentos x ON x.id=ae.enquadramento_id AND x.ativo=1 WHERE ae.chave=? ORDER BY x.ordem, x.id`, [ev.chave]);
  const precisa = links.some((l) => json(l.regra));
  const exc = precisa ? await excesso(ev) : null;
  return links.map((l) => {
    const r = json(l.regra);
    let padrao = !!l.padrao;
    if (r && (r.excesso_min != null || r.excesso_max != null)) {
      padrao = padrao && exc != null && (r.excesso_min == null || exc > Number(r.excesso_min)) && (r.excesso_max == null || exc <= Number(r.excesso_max));
    }
    return { id: l.id, padrao, regra: r, excesso: r ? exc : undefined };
  });
}

/** Enquadramentos gravados no registro. */
export async function marcados(id) {
  return q(`SELECT ee.enquadramento_id id, ee.origem, ee.de_evento_id, ee.criado_em, u.usuario
      FROM evento_enquadramentos ee LEFT JOIN usuarios u ON u.id=ee.usuario_id
      JOIN enquadramentos x ON x.id=ee.enquadramento_id WHERE ee.evento_id=? ORDER BY x.ordem, x.id`, [id]);
}

const EV = 'SELECT id, chave, camera_id, velocidade, dados, triagem, triagem_usuario_id, juntado_a, enq_definido FROM eventos WHERE id=?';

/** Gravados ou, se ainda nada foi gravado, os padrões do analítico (ids). */
export async function efetivos(ev) {
  const m = await marcados(ev.id);
  if (m.length || ev.enq_definido) return { ids: m.map((x) => x.id), salvo: true, linhas: m };
  const s = await sugeridos(ev);
  return { ids: s.filter((x) => x.padrao).map((x) => x.id), salvo: false, linhas: [] };
}

/** Ao validar/aprovar: grava o padrão se nada foi gravado. Devolve quantos o registro tem. */
export async function garantir(id, user) {
  const n = Number((await one('SELECT COUNT(*) n FROM evento_enquadramentos WHERE evento_id=?', [id])).n);
  const ev = await one(EV, [id]);
  let pad = [];
  if (!n && !ev.enq_definido) { // ninguém mexeu: vale o padrão do analítico
    pad = (await sugeridos(ev)).filter((x) => x.padrao);
    for (const p of pad) await q("INSERT IGNORE INTO evento_enquadramentos (evento_id, enquadramento_id, origem, usuario_id) VALUES (?,?, 'analitico', ?)", [id, p.id, user?.id || null]);
  }
  if (n) return n;
  if (!pad.length && config.triagemEnqObrigatorio) {
    const c = await one('SELECT COUNT(*) n FROM enquadramentos WHERE ativo=1');
    if (Number(c.n)) throw erro(409, 'Escolha ao menos um enquadramento antes de validar.');
  }
  return pad.length;
}

/** Agente troca os enquadramentos do registro que está com ele. */
export async function definir(user, id, ids) {
  const ev = await one(EV, [id]);
  if (!ev) throw erro(404, 'Registro não encontrado.');
  if (ev.triagem_usuario_id !== user.id || !['analise', 'revisao'].includes(ev.triagem)) throw erro(409, 'Só quem está com o registro (em análise ou em revisão) muda o enquadramento.');
  const quer = [...new Set((ids || []).map(Number).filter(Boolean))].slice(0, 20);
  const atual = await marcados(id);
  const tem = new Set(atual.map((x) => x.id));
  const partida = !atual.length && !ev.enq_definido;
  if (partida) { // nada gravado ainda: o ponto de partida é o padrão (não conta como mudança do agente)
    for (const s of (await sugeridos(ev)).filter((x) => x.padrao)) tem.add(s.id);
  }
  const validos = new Set((await catalogo()).map((x) => x.id));
  for (const i of quer) if (!validos.has(i) && !tem.has(i)) throw erro(400, `Enquadramento ${i} não existe ou está inativo.`);
  const entra = quer.filter((i) => !atual.some((a) => a.id === i));
  const sai = atual.filter((a) => !quer.includes(a.id)).map((a) => a.id);
  if (sai.length) await q(`DELETE FROM evento_enquadramentos WHERE evento_id=? AND enquadramento_id IN (${sai.map(() => '?').join(',')})`, [id, ...sai]);
  for (const i of entra) {
    await q('INSERT IGNORE INTO evento_enquadramentos (evento_id, enquadramento_id, origem, usuario_id) VALUES (?,?,?,?)',
      [id, i, partida && tem.has(i) ? 'analitico' : 'agente', user.id]);
  }
  await q('UPDATE eventos SET enq_definido=1 WHERE id=?', [id]);
  // trilha: só o que mudou em relação ao que valia (padrão ou gravado)
  const mais = quer.filter((i) => !tem.has(i)), menos = [...tem].filter((i) => !quer.includes(i));
  if (mais.length || menos.length) {
    const nomes = new Map((await catalogo(true)).map((x) => [x.id, rotulo(x)]));
    const det = [...mais.map((i) => `+ ${nomes.get(i)}`), ...menos.map((i) => `− ${nomes.get(i)}`)].join(' · ');
    await q('INSERT INTO evento_log (evento_id, usuario_id, usuario_txt, acao, detalhe) VALUES (?,?,?,?,?)', [id, user.id, user.usuario, 'Enquadramento', det.slice(0, 500)]);
  }
  return estado(id, user);
}

/** Outros registros de infração da mesma passagem (mesma câmera, ± janela, mesma placa ou mesma faixa sem placa). */
export async function mesmaPassagem(id) {
  const s = config.triagemPassagemS;
  if (!s) return [];
  const rows = await q(`SELECT o.id, o.chave, a.nome analitico, o.ocorrido_em, o.placa, o.faixa, o.triagem, o.triagem_usuario_id, u.usuario com,
        o.juntado_a, o.velocidade, o.dados, o.camera_id, ROUND(TIMESTAMPDIFF(MICROSECOND, b.ocorrido_em, o.ocorrido_em) / 1000000, 1) dif_s,
        (SELECT ei.caminho FROM evento_imagens ei WHERE ei.evento_id=o.id ORDER BY FIELD(ei.tipo,'evento','composta','placa'), ei.id LIMIT 1) img
      FROM eventos b
      JOIN eventos o ON o.camera_id=b.camera_id AND o.id<>b.id
        AND o.ocorrido_em BETWEEN b.ocorrido_em - INTERVAL ? SECOND AND b.ocorrido_em + INTERVAL ? SECOND
      JOIN analiticos a ON a.chave=o.chave AND a.infracao=1
      LEFT JOIN usuarios u ON u.id=o.triagem_usuario_id
      WHERE b.id=? AND o.triagem<>'na'
        AND ( (b.placa IS NOT NULL AND b.placa NOT IN ('','NAO_LIDA') AND o.placa=b.placa)
           OR ((b.placa IS NULL OR b.placa IN ('','NAO_LIDA') OR o.placa IS NULL OR o.placa IN ('','NAO_LIDA')) AND b.faixa IS NOT NULL AND o.faixa=b.faixa) )
      ORDER BY ABS(TIMESTAMPDIFF(MICROSECOND, b.ocorrido_em, o.ocorrido_em)), o.id LIMIT 10`, [s, s, id]);
  const out = [];
  for (const r of rows) {
    const ef = await efetivos(r);
    out.push({ id: Number(r.id), chave: r.chave, analitico: r.analitico, ocorrido_em: r.ocorrido_em, dif_s: Number(r.dif_s), placa: r.placa, faixa: r.faixa,
      triagem: r.triagem, com: r.com, com_id: r.triagem_usuario_id, juntado_a: r.juntado_a ? Number(r.juntado_a) : null,
      img: r.img ? `/media/${r.img}` : null, enquadramentos: ef.ids,
      pode_juntar: ['pendente', 'fila', 'validado'].includes(r.triagem) && !r.triagem_usuario_id });
  }
  return out;
}

/** Tudo o que o painel de enquadramento precisa. */
export async function estado(id, user) {
  const ev = await one(EV, [id]);
  if (!ev) throw erro(404, 'Registro não encontrado.');
  const [cat, sug, ef, mp, juntados] = await Promise.all([
    catalogo(true), sugeridos(ev), efetivos(ev), mesmaPassagem(id),
    q(`SELECT e.id, e.chave, a.nome analitico FROM eventos e LEFT JOIN analiticos a ON a.chave=e.chave WHERE e.juntado_a=? ORDER BY e.id`, [id]),
  ]);
  const usados = new Set([...ef.ids, ...sug.map((s) => s.id)]);
  return {
    catalogo: cat.filter((x) => x.ativo || usados.has(x.id)),
    sugeridos: sug, marcados: ef.ids, salvo: ef.salvo,
    origem: Object.fromEntries(ef.linhas.map((l) => [l.id, { origem: l.origem, de_evento_id: l.de_evento_id ? Number(l.de_evento_id) : null, usuario: l.usuario }])),
    pode_editar: !!user && ev.triagem_usuario_id === user.id && ['analise', 'revisao'].includes(ev.triagem),
    obrigatorio: config.triagemEnqObrigatorio, janela_s: config.triagemPassagemS,
    mesma_passagem: mp, juntados: juntados.map((j) => ({ ...j, id: Number(j.id) })), juntado_a: ev.juntado_a ? Number(ev.juntado_a) : null,
  };
}

/** Para a API da PRF e a planilha: id → [{codigo, artigo, descricao, gravidade}] (gravados ou, nos antigos, o padrão). */
export async function dosRegistros(evs) {
  const mapa = new Map();
  if (!evs.length) return mapa;
  const ids = evs.map((e) => e.id);
  const cat = new Map((await catalogo(true)).map((x) => [x.id, x]));
  const rows = await q(`SELECT evento_id, enquadramento_id FROM evento_enquadramentos WHERE evento_id IN (${ids.map(() => '?').join(',')})`, ids);
  for (const r of rows) { const k = Number(r.evento_id); if (!mapa.has(k)) mapa.set(k, []); mapa.get(k).push(cat.get(r.enquadramento_id)); }
  for (const e of evs) {
    if (mapa.has(Number(e.id))) continue;
    const s = await sugeridos(e);
    mapa.set(Number(e.id), s.filter((x) => x.padrao).map((x) => cat.get(x.id)));
  }
  for (const [k, v] of mapa) mapa.set(k, v.filter(Boolean).sort((a, b) => a.ordem - b.ordem || a.id - b.id)
    .map((x) => ({ codigo: x.codigo || null, artigo: x.artigo, descricao: x.descricao, gravidade: x.gravidade || null })));
  return mapa;
}
