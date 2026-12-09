// Enquadramento do registro (artigos do CTB / códigos da PRF) e "mesma passagem".
// Quem está com o registro (triagem ou revisão) marca, tira e acrescenta; os outros só veem.
// Regras: docs/TRIAGEM.md, seção 5.2.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, media } from '../api.js';
import { useApp } from '../App.jsx';
import { Icon, Plate, TriBadge, fmtT } from '../ui.jsx';

export const GRAV = { leve: 'Leve', media: 'Média', grave: 'Grave', gravissima: 'Gravíssima' };
export const rotuloEnq = (x) => `${x.codigo ? `${x.codigo} · ` : ''}${x.artigo}`;
const pct = (v) => `${v > 0 ? '+' : ''}${String(Math.round(v * 10) / 10).replace('.', ',')}%`;
const seg = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${String(Math.abs(v)).replace('.', ',')} s`;
const semAcento = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export default function Enquadramento({ ev, onMudou, onAbrir, onResumo }) {
  const { toast } = useApp();
  const [d, setD] = useState(null);
  const [busca, setBusca] = useState('');
  const [addAberto, setAddAberto] = useState(false);
  const [confirma, setConfirma] = useState(null); // id do registro a juntar
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(() => api(`/triagem/${ev.id}/enquadramento`).then(setD).catch(() => setD(false)), [ev.id]);
  // recarrega quando o registro muda de mãos ou de estado (pegou, soltou, juntou)
  useEffect(() => { setConfirma(null); setBusca(''); setAddAberto(false); carregar(); }, [carregar, ev.triagem, ev.triagem_usuario_id, ev.log?.length]);

  const cat = useMemo(() => new Map((d?.catalogo || []).map((x) => [x.id, x])), [d]);
  // resumo para o cabeçalho do registro (fica sempre à vista, mesmo com a coluna rolada)
  useEffect(() => {
    if (!onResumo) return;
    if (!d) { onResumo(null); return; }
    onResumo({ itens: d.juntado_a ? [] : d.marcados.map((i) => cat.get(i)).filter(Boolean), salvo: d.salvo, edit: d.pode_editar,
      passagem: d.juntado_a ? 0 : d.mesma_passagem.filter((m) => m.juntado_a !== ev.id && m.triagem !== 'descartado').length, juntados: d.juntados.length, juntado_a: d.juntado_a });
  }, [d, cat, onResumo, ev.id]);
  if (d === false) return null;
  if (!d) return <section className="enq carregando"><header className="enq-h"><Icon n="lei" /><b>Enquadramento</b></header></section>;

  const edit = d.pode_editar;
  const marcados = d.marcados.map((i) => cat.get(i)).filter(Boolean);
  const sug = d.sugeridos.filter((s) => !d.marcados.includes(s.id) && cat.get(s.id)?.ativo);
  const exc = d.sugeridos.find((s) => s.excesso != null)?.excesso;
  const semLimite = d.sugeridos.some((s) => s.regra) && exc == null; // velocidade sem o limite da via: o agente escolhe o inciso
  // outro registro da mesma passagem (ainda não juntado) com um enquadramento igual a um daqui: risco de ir em dobro
  const soltos = d.juntado_a ? [] : d.mesma_passagem.filter((m) => m.juntado_a !== ev.id && m.triagem !== 'descartado');
  const dobro = marcados.filter((x) => soltos.some((m) => m.enquadramentos.includes(x.id)));

  const salvar = async (ids) => {
    setOcupado(true);
    try { setD(await api(`/triagem/${ev.id}/enquadramento`, { method: 'PUT', body: { ids } })); } catch (e) { toast(e.message, 'bad'); }
    setOcupado(false);
  };
  const tirar = (id) => salvar(d.marcados.filter((i) => i !== id));
  const por = (id) => { salvar([...d.marcados, id]); setBusca(''); setAddAberto(false); };
  const juntar = async (outro) => {
    setOcupado(true);
    try {
      setD(await api(`/triagem/${ev.id}/juntar`, { method: 'POST', body: { outro } }));
      toast(`Registro #${outro} juntado a este. Ele sai como descartado ("Juntado a outro registro").`);
      setConfirma(null); onMudou?.();
    } catch (e) { toast(e.message, 'bad'); carregar(); }
    setOcupado(false);
  };

  const achados = addAberto
    ? d.catalogo.filter((x) => x.ativo && !d.marcados.includes(x.id) && (!busca || semAcento(`${x.codigo || ''} ${x.artigo} ${x.descricao}`).includes(semAcento(busca)))).slice(0, 8)
    : [];
  const origem = (id) => {
    const o = d.origem[id];
    if (!o) return d.salvo ? null : <span className="enq-or pad" title="Vem do analítico. Fica gravado ao validar.">padrão</span>;
    if (o.origem === 'juntado') return <button className="enq-or junt" onClick={() => onAbrir?.(o.de_evento_id)} title="Veio do registro juntado (mesma passagem)">veio do #{o.de_evento_id}</button>;
    if (o.origem === 'agente') return <span className="enq-or ag" title={o.usuario ? `Acrescentado por ${o.usuario}` : ''}>{o.usuario || 'agente'}</span>;
    return null;
  };

  return (
    <section className={`enq${edit ? ' edit' : ''}${!marcados.length ? ' vazio' : ''}${ocupado ? ' ocupado' : ''}`}>
      <header className="enq-h">
        <Icon n="lei" /><b>Enquadramento</b>{!d.juntado_a && <span className="enq-n">{marcados.length}</span>}
        {exc != null && <span className="enq-exc" title="Excesso sobre o limite: decide o inciso do art. 218">excesso {pct(exc)}</span>}
        <span className="enq-sub">{d.juntado_a ? 'juntado a outro registro' : edit ? (ev.triagem === 'revisao' ? 'confira antes de aprovar' : d.salvo ? 'confirme antes de validar' : 'padrão do analítico · confirme') : d.salvo ? 'confirmado na triagem' : 'padrão do analítico'}</span>
      </header>

      {d.juntado_a && (
        <div className="enq-aviso junt"><Icon n="juntar" /><span>Este registro foi <b>juntado ao #{d.juntado_a}</b> (mesma passagem). Os enquadramentos dele seguem naquele registro.</span>
          <button className="btn sm" onClick={() => onAbrir?.(d.juntado_a)}>Abrir #{d.juntado_a}<Icon n="chevR" /></button></div>
      )}

      {semLimite && edit && !marcados.length && (
        <div className="enq-aviso dobro"><Icon n="info" /><span>Sem o limite da via neste ponto (cadastro da câmera), o sistema não sabe o excesso. Escolha o inciso abaixo.</span></div>
      )}
      {d.juntado_a ? null : marcados.length ? (
        <ul className="enq-lista">
          {marcados.map((x) => (
            <li key={x.id} className={`enq-it g-${x.gravidade || 'na'}`}>
              <div className="enq-tx">
                <span className="enq-art">{x.codigo && <i className="mono">{x.codigo}</i>}{x.artigo}</span>
                <span className="enq-desc">{x.descricao}</span>
              </div>
              <div className="enq-meta">
                {x.gravidade && <span className={`enq-grav g-${x.gravidade}`}>{GRAV[x.gravidade]}</span>}
                {origem(x.id)}
              </div>
              {edit && <button className="enq-x" onClick={() => tirar(x.id)} disabled={ocupado} title="Tirar este enquadramento"><Icon n="x" /></button>}
            </li>
          ))}
        </ul>
      ) : (
        <div className="enq-nada"><Icon n="alert" />{edit ? (d.obrigatorio ? 'Nenhum enquadramento: marque ao menos um para validar.' : 'Nenhum enquadramento marcado.') : 'Sem enquadramento.'}</div>
      )}

      {edit && (
        <div className="enq-add">
          {sug.map((s) => { const x = cat.get(s.id); return (
            <button key={s.id} className={`enq-sug g-${x.gravidade || 'na'}`} onClick={() => por(s.id)} disabled={ocupado} title={x.descricao}>
              <Icon n="plus" /><span className="enq-sug-a">{rotuloEnq(x)}</span><small>{x.descricao}</small>
            </button>
          ); })}
          <div className="enq-busca">
            {addAberto ? (
              <>
                <input autoFocus value={busca} placeholder="Buscar artigo, código ou descrição…" onChange={(e) => setBusca(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setAddAberto(false); setBusca(''); } if (e.key === 'Enter' && achados[0]) por(achados[0].id); }} />
                <ul className="enq-res">
                  {achados.map((x) => (
                    <li key={x.id}><button onClick={() => por(x.id)}><span className="enq-art">{x.codigo && <i className="mono">{x.codigo}</i>}{x.artigo}</span>
                      <span className="enq-desc">{x.descricao}</span>{x.gravidade && <span className={`enq-grav g-${x.gravidade}`}>{GRAV[x.gravidade]}</span>}</button></li>
                  ))}
                  {!achados.length && <li className="muted">Nada encontrado na lista de enquadramentos.</li>}
                </ul>
              </>
            ) : <button className="btn sm" onClick={() => setAddAberto(true)}><Icon n="plus" />Outro enquadramento</button>}
          </div>
        </div>
      )}

      {dobro.length > 0 && (
        <div className="enq-aviso dobro"><Icon n="alert" /><span><b>{dobro.map(rotuloEnq).join(', ')}</b> também {dobro.length > 1 ? 'estão' : 'está'} em outro registro desta passagem. Junte para não enviar em dobro à PRF.</span></div>
      )}

      {d.mesma_passagem.length === 0 && d.janela_s > 0 && !d.juntado_a && (
        <div className="enq-mp-ok"><Icon n="check" /><span>Nenhuma outra infração deste veículo nesta câmera em ±{d.janela_s} s: só esta passagem gerou infração.</span></div>
      )}
      {(d.mesma_passagem.length > 0) && (
        <div className="enq-mp">
          <div className="enq-mp-h"><Icon n="juntar" /><b>Mesma passagem</b><span>{d.mesma_passagem.length} registro{d.mesma_passagem.length > 1 ? 's' : ''} da mesma câmera em ±{d.janela_s} s</span></div>
          {d.mesma_passagem.map((m) => {
            const junto = m.juntado_a === ev.id;
            const recebeu = m.id === d.juntado_a;
            return (
              <div key={m.id} className={`enq-mp-it${junto ? ' junto' : ''}${m.com ? ' preso' : ''}`}>
                {m.img ? <img src={media(m.img)} alt="" onClick={() => onAbrir?.(m.id)} /> : <span className="enq-mp-sem" />}
                <div className="enq-mp-tx">
                  <div className="enq-mp-l1"><button className="lnk" onClick={() => onAbrir?.(m.id)}>#{m.id}</button><b>{m.analitico}</b></div>
                  <div className="enq-mp-t muted">{fmtT(m.ocorrido_em)} · <b>{seg(m.dif_s)}</b> deste</div>
                  <div className="enq-mp-l2">
                    {m.placa ? <Plate p={m.placa} /> : <span className="muted">faixa {m.faixa}</span>}
                    {m.enquadramentos.map((i) => cat.get(i)).filter(Boolean).map((x) => <span key={x.id} className={`enq-mini g-${x.gravidade || 'na'}`} title={x.descricao}>{x.artigo.replace('Art. ', 'art. ')}</span>)}
                  </div>
                </div>
                <div className="enq-mp-ac">
                  {junto ? <span className="enq-or junt">juntado a este</span>
                    : recebeu ? <span className="enq-or junt">este foi juntado a ele</span>
                    : m.com ? <span className="enq-com" title={`${m.com} está com este registro. Fica livre quando ele decidir ou soltar.`}><Icon n="lock" />com {m.com}</span>
                      : !m.pode_juntar ? <TriBadge s={m.triagem} />
                        : !edit ? <TriBadge s={m.triagem} />
                          : confirma === m.id ? (
                            <span className="enq-conf"><span>Juntar #{m.id} a este?</span>
                              <button className="btn sm pri" disabled={ocupado} onClick={() => juntar(m.id)}>Juntar</button>
                              <button className="btn sm" onClick={() => setConfirma(null)}>Não</button></span>
                          ) : <button className="btn sm enq-jbtn" onClick={() => setConfirma(m.id)} title="Traz os enquadramentos dele para este registro e descarta o outro como “Juntado a outro registro (mesma passagem)”"><Icon n="juntar" />Juntar</button>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
