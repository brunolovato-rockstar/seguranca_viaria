// Lotes de envio à PRF: um lote aberto por tipo de infração e dia. A rotina da noite fecha e libera;
// o supervisor também pode fechar à mão. A PRF coleta pela API (/api/prf/v1). Regras: docs/TRIAGEM.md
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { AN_ICON, Head, Icon, Plate, PrfBadge, fmtDT, groupOf } from '../ui.jsx';
import EventModal from '../components/EventModal.jsx';

const SIT = { aberto: ['st-acc', 'Aberto'], liberado: ['st-warn', 'Liberado · aguardando coleta'], coletado: ['st-ok', 'Coletado pela PRF'], confirmado: ['st-ok', 'Confirmado pela PRF'] };
const sitDe = (l) => (l.confirmado_em ? 'confirmado' : l.status);
const diaBr = (d) => (d ? d.split('-').reverse().join('/') : '—');

export default function TriagemLotes() {
  const { toast, pode } = useApp();
  const [f, setF] = useState({ status: '', dias: 30 });
  const [d, setD] = useState(null);
  const [exp, setExp] = useState(null);
  const [det, setDet] = useState(null);
  const [aberto, setAberto] = useState(null);
  const ler = useCallback(() => api(`/triagem/lotes?${new URLSearchParams(Object.entries(f).filter(([, v]) => v))}`).then(setD).catch((e) => toast(e.message, 'bad')), [f, toast]);
  useEffect(() => { ler(); }, [ler]);
  useEffect(() => { let t; const on = () => { clearTimeout(t); t = setTimeout(ler, 2000); }; bus.addEventListener('triagem', on); return () => { bus.removeEventListener('triagem', on); clearTimeout(t); }; }, [ler]);
  useEffect(() => { if (exp) api(`/triagem/lotes/${exp}`).then(setDet).catch(() => setDet(null)); else setDet(null); }, [exp, d]);

  const fechar = async (l) => {
    try { const r = await api(`/triagem/lotes/${l.id}/fechar`, { method: 'POST' }); toast(`Lote #${l.id} fechado: ${r.registros} registro(s) liberados para a PRF.`); ler(); } catch (e) { toast(e.message, 'bad'); }
  };
  return (
    <>
      <Head crumb="Triagem" title="Lotes de envio">
        <div className="segtabs">{[['', 'Todos'], ['aberto', 'Abertos'], ['liberado', 'Liberados'], ['coletado', 'Coletados'], ['confirmado', 'Confirmados']].map(([v, n]) => <button key={v} className={f.status === v ? 'on' : ''} onClick={() => setF({ ...f, status: v })}>{n}</button>)}</div>
        <select className="btn" value={f.dias} onChange={(e) => setF({ ...f, dias: Number(e.target.value) })}><option value={7}>7 dias</option><option value={30}>30 dias</option><option value={90}>90 dias</option></select>
      </Head>
      {d && <p className="cfg-nota">Um lote por tipo de infração e por dia. O que é <b>aprovado ou descartado</b> entra no lote aberto do dia (a PRF recebe os dois, com a situação de cada um); às <b>{d.hora}h</b> a rotina da noite fecha os lotes e eles ficam liberados para a PRF coletar pela API. Lote de hoje: <b>{diaBr(d.dia_atual)}</b>.</p>}
      <div className="panel tablewrap">
        <table>
          <thead><tr><th /><th>Lote</th><th>Tipo de infração</th><th>Dia</th><th>Situação</th><th>Registros</th><th>Aprovados</th><th>Descartados</th><th>Coletados</th><th>Fechado</th><th>Coletado em</th><th /></tr></thead>
          <tbody>
            {!d ? <tr><td colSpan={12} className="empty">Carregando…</td></tr> : !d.lotes.length ? <tr><td colSpan={12} className="empty">Nenhum lote no período.</td></tr> : d.lotes.map((l) => (
              <Fragment key={l.id}>
                <tr className="click" onClick={() => setExp(exp === l.id ? null : l.id)}>
                  <td><Icon n="down" style={{ transform: exp === l.id ? 'rotate(180deg)' : 'none', width: 15, height: 15 }} /></td>
                  <td className="mono">#{l.id}</td>
                  <td><Icon n={AN_ICON[l.chave]} style={{ color: groupOf(l.analitico_grupo).c, width: 15, height: 15, verticalAlign: -3 }} /> {l.analitico_nome || l.chave}</td>
                  <td className="mono">{diaBr(l.dia)}</td>
                  <td><span className={`badge ${SIT[sitDe(l)][0]}`} title={l.confirmado_em ? `A PRF confirmou pela API que gravou o lote (${fmtDT(l.confirmado_em)}${l.confirmado_por ? ` · ${l.confirmado_por}` : ''})` : undefined}>{SIT[sitDe(l)][1]}</span></td>
                  <td>{l.registros}</td>
                  <td>{l.aprovados ? <span className="badge st-ok">{l.aprovados}</span> : <span className="muted">0</span>}</td>
                  <td>{l.descartados ? <span className="badge st-bad">{l.descartados}</span> : <span className="muted">0</span>}</td>
                  <td>{l.status === 'aberto' ? '—' : `${l.coletados} de ${l.registros}`}</td>
                  <td>{l.fechado_em ? <>{fmtDT(l.fechado_em)}<br /><small className="muted">{l.fechado_por === 'rotina' ? 'rotina da noite' : l.fechado_por}</small></> : '—'}</td>
                  <td className="mono">{fmtDT(l.coletado_em)}</td>
                  <td onClick={(e) => e.stopPropagation()}>{l.status === 'aberto' && pode('triagem_lotes', 'agir') && <button className="btn sm" onClick={() => fechar(l)} title="Fecha agora e libera para a PRF"><Icon n="box" />Fechar agora</button>}</td>
                </tr>
                {exp === l.id && (
                  <tr className="tri-lote-det"><td colSpan={12}>
                    {!det ? 'Carregando…' : !det.registros.length ? <span className="muted">Sem registros.</span> : (
                      <table>
                        <thead><tr><th>Registro</th><th>Infração em</th><th>Câmera</th><th>Placa</th><th>Decisão</th><th>1ª etapa</th><th>2ª etapa</th><th>PRF</th></tr></thead>
                        <tbody>{det.registros.map((r) => (
                          <tr key={r.id} className="click" onClick={() => setAberto(r.id)}>
                            <td className="mono">#{r.id}</td><td className="mono">{fmtDT(r.ocorrido_em)}</td><td>{r.camera_codigo}</td><td><Plate p={r.placa} /></td>
                            <td>{r.triagem === 'descartado'
                              ? <><span className="badge st-bad">Descartado</span>{(r.descarte_motivo || r.juntado_a) && <><br /><small className="muted">{r.juntado_a ? `juntado ao #${r.juntado_a}` : r.descarte_motivo}</small></>}</>
                              : <span className="badge st-ok">Aprovado</span>}</td>
                            <td>{r.validado_por || '—'}</td><td>{r.revisado_por || '—'}</td><td><PrfBadge s={r.status_prf} tri={r.triagem} /></td>
                          </tr>
                        ))}</tbody>
                      </table>
                    )}
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {aberto && <EventModal id={aberto} ids={det?.registros.map((r) => r.id) || []} onClose={() => setAberto(null)} />}
    </>
  );
}
