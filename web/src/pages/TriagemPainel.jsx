// Painel da triagem: fila agora, quem está triando (status e tempo), produção por agente, tempos,
// descartes por motivo e por analítico, e o que está perto do prazo. "Ver" = só os próprios números; "agir" = equipe.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { AN_ICON, Head, Icon, TriBadge, fmtDT, fmtTempo, groupOf } from '../ui.jsx';
import EventModal from '../components/EventModal.jsx';
import { BarraFila, PrazoChip } from '../components/Triagem.jsx';
import ExportarTriagem, { IconePlanilha } from '../components/ExportarTriagem.jsx';

const ST = {
  disponivel: ['st-ok', 'Disponível'], em_analise: ['st-acc', 'Em análise'], em_revisao: ['st-acc', 'Em revisão'], pausa: ['st-warn', 'Pausa'],
  na_tela: ['st-mute', 'No passivo / revisão'], offline: ['st-mute', 'Offline'],
};
const ONDE = { aovivo: 'ao vivo', passivo: 'passivo', revisao: 'revisão' };

export default function TriagemPainel() {
  const { toast } = useApp();
  const [dias, setDias] = useState(1);
  const [d, setD] = useState(null);
  const [aberto, setAberto] = useState(null);
  const [exportar, setExportar] = useState(false);
  const ler = useCallback(() => api(`/triagem/painel?dias=${dias}`).then(setD).catch((e) => toast(e.message, 'bad')), [dias, toast]);
  useEffect(() => { ler(); }, [ler]);
  useEffect(() => {
    let t = null;
    const on = () => { clearTimeout(t); t = setTimeout(ler, 2000); };
    bus.addEventListener('triagem', on);
    const iv = setInterval(ler, 20000);
    return () => { bus.removeEventListener('triagem', on); clearTimeout(t); clearInterval(iv); };
  }, [ler]);

  const tot = d ? d.por_usuario.reduce((a, u) => ({ v: a.v + u.validados, ap: a.ap + u.aprovados, ds: a.ds + u.descartados, dv: a.dv + u.devolvidos }), { v: 0, ap: 0, ds: 0, dv: 0 }) : null;
  const maxMot = d ? Math.max(1, ...d.motivos.map((m) => m.n)) : 1;
  const maxH = d ? Math.max(1, ...d.horas.map((h) => h.n)) : 1;
  const per = dias === 1 ? 'hoje' : `${dias} dias`;
  return (
    <>
      <Head crumb="Triagem" title="Painel da triagem">
        {d && !d.equipe && <span className="badge st-mute">Só os seus números</span>}
        <div className="segtabs">{[[1, 'Hoje'], [7, '7 dias'], [30, '30 dias']].map(([v, n]) => <button key={v} className={dias === v ? 'on' : ''} onClick={() => setDias(v)}>{n}</button>)}</div>
        <button className="btn" onClick={() => setExportar(true)} title="Baixar em Excel as decisões (validados, aprovados, descartados…) de um período"><IconePlanilha />Exportar Excel</button>
      </Head>
      {exportar && <ExportarTriagem dias={dias} onClose={() => setExportar(false)} />}
      <BarraFila />
      {!d ? <div className="panel empty">Carregando…</div> : (
        <>
          <div className="kpis">
            <div className="panel kpi"><small>Validados (1ª etapa) · {per}</small><b>{tot.v}</b></div>
            {d.barra.regras.etapas >= 2 && <div className="panel kpi"><small>Aprovados na revisão · {per}</small><b>{tot.ap}</b></div>}
            <div className="panel kpi"><small>Descartados · {per}</small><b>{tot.ds}</b><span className="muted">{tot.v + tot.ds ? `${Math.round((tot.ds / (tot.v + tot.ds)) * 100)}% do que foi triado` : ''}</span></div>
            <div className="panel kpi"><small>Tempo médio de análise</small><b>{fmtTempo(d.tempos.analise_s)}</b><span className="muted">{d.barra.regras.etapas >= 2 ? `revisão ${fmtTempo(d.tempos.revisao_s)}` : '1ª etapa'}</span></div>
            <div className="panel kpi"><small>Espera na fila ao vivo</small><b>{fmtTempo(d.tempos.fila_s)}</b><span className="muted">passivo: {fmtTempo(d.tempos.passivo_s)}</span></div>
            <div className="panel kpi"><small>Lotes abertos</small><b>{d.barra.lotes_abertos}</b><span className="muted">{d.barra.lotes_registros} registros · fecham às {d.barra.regras.lote_hora}h</span></div>
          </div>

          <div className="tri-grid">
            <section className="panel">
              <div className="panel-h"><Icon n="users" />{d.equipe ? 'Agentes agora' : 'Você agora'}<span className="r muted">{d.agentes.length} com tela de triagem aberta</span></div>
              <div className="tablewrap"><table>
                <thead><tr><th>Agente</th><th>Status</th><th>Com o registro</th><th>Há</th></tr></thead>
                <tbody>
                  {!d.agentes.length && <tr><td colSpan={4} className="empty">Ninguém triando agora.</td></tr>}
                  {d.agentes.map((a) => (
                    <tr key={a.id}>
                      <td><b>{a.nome || a.usuario}</b><br /><small className="muted mono">{a.usuario}</small></td>
                      <td><span className={`badge ${(ST[a.status] || ST.offline)[0]}`}>{(ST[a.status] || ST.offline)[1]}</span></td>
                      <td>{a.atual ? <button className="lk" onClick={() => setAberto(a.atual.id)}>#{a.atual.id} · {a.atual.analitico_nome}</button> : '—'}{a.atual && <small className="muted"> · {ONDE[a.atual.onde]}</small>}</td>
                      <td className="mono">{a.atual ? fmtTempo(a.atual.s) : a.modo_s != null ? fmtTempo(a.modo_s) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </section>

            <section className="panel">
              <div className="panel-h"><Icon n="timer" />Perto do prazo<span className="r muted">os 10 mais antigos ainda abertos</span></div>
              <div className="tablewrap"><table>
                <tbody>
                  {!d.vencendo.length && <tr><td className="empty">Nada em aberto.</td></tr>}
                  {d.vencendo.map((v) => (
                    <tr key={v.id} className="click" onClick={() => setAberto(v.id)}>
                      <td className="mono">#{v.id}</td><td style={{ whiteSpace: 'normal' }}><Icon n={AN_ICON[v.chave]} style={{ color: groupOf(v.analitico_grupo).c, width: 15, height: 15, verticalAlign: -3 }} /> {v.analitico_nome}</td>
                      <td className="mono">{fmtDT(v.ocorrido_em).slice(0, 16)}</td><td><TriBadge s={v.triagem} /></td><td><PrazoChip prazo={v.prazo} /></td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </section>

            <section className="panel">
              <div className="panel-h"><Icon n="chart" />Produção por {d.equipe ? 'agente' : 'você'} · {per}</div>
              <div className="tablewrap"><table>
                <thead><tr><th>Usuário</th><th>Validados</th>{d.barra.regras.etapas >= 2 && <th>Revisados</th>}<th>Descartados</th><th>Devolvidos</th><th>Análise média</th>{d.barra.regras.etapas >= 2 && <th>Revisão média</th>}</tr></thead>
                <tbody>
                  {!d.por_usuario.length && <tr><td colSpan={7} className="empty">Nenhuma decisão no período.</td></tr>}
                  {d.por_usuario.map((u) => (
                    <tr key={u.usuario_id}><td className="mono">{u.usuario}</td><td>{u.validados}</td>{d.barra.regras.etapas >= 2 && <td>{u.aprovados}</td>}<td>{u.descartados}</td><td>{u.devolvidos}</td>
                      <td>{fmtTempo(u.analise_s)}</td>{d.barra.regras.etapas >= 2 && <td>{fmtTempo(u.revisao_s)}</td>}</tr>
                  ))}
                </tbody>
              </table></div>
            </section>

            <section className="panel">
              <div className="panel-h"><Icon n="chart" />Triados por hora · hoje</div>
              <div className="tri-horas">
                {Array.from({ length: 24 }, (_, h) => { const n = d.horas.find((x) => x.h === h)?.n || 0; return (
                  <div key={h} title={`${h}h: ${n} decisões`}><i style={{ height: `${(n / maxH) * 100}%` }} /><small>{h % 3 === 0 ? h : ''}</small></div>
                ); })}
              </div>
            </section>

            <section className="panel">
              <div className="panel-h"><Icon n="x" />Descartes por motivo · {per}</div>
              <div className="tri-barras">
                {!d.motivos.length && <div className="empty">Nenhum descarte.</div>}
                {d.motivos.map((m) => <div key={m.motivo}><span>{m.motivo}</span><i><em style={{ width: `${(m.n / maxMot) * 100}%` }} /></i><b>{m.n}</b></div>)}
              </div>
              {d.cameras.length > 0 && <div className="tri-cams">Câmeras com mais descartes: {d.cameras.map((c) => <span key={c.codigo || '—'}><b>{c.codigo || '—'}</b> {c.n}</span>)}</div>}
            </section>

            <section className="panel">
              <div className="panel-h"><Icon n="ai" />Acerto por analítico · {per}</div>
              <div className="tablewrap"><table>
                <thead><tr><th>Analítico</th><th>Validados</th><th>Descartados</th><th>Descarte</th><th title="Descartes com motivo marcado como erro do analítico">Erro do analítico</th></tr></thead>
                <tbody>
                  {!d.analiticos.length && <tr><td colSpan={5} className="empty">Sem decisões no período.</td></tr>}
                  {d.analiticos.map((a) => {
                    const t = a.validados + a.descartados;
                    const pe = t ? Math.round((a.erros / t) * 100) : 0;
                    return (
                      <tr key={a.chave}><td><Icon n={AN_ICON[a.chave]} style={{ color: groupOf(a.grupo).c, width: 15, height: 15, verticalAlign: -3 }} /> {a.nome || a.chave}</td>
                        <td>{a.validados}</td><td>{a.descartados}</td><td>{t ? `${Math.round((a.descartados / t) * 100)}%` : '—'}</td>
                        <td><span className={`badge ${pe >= 20 ? 'st-bad' : pe >= 10 ? 'st-warn' : 'st-mute'}`}>{a.erros} · {pe}%</span></td></tr>
                    );
                  })}
                </tbody>
              </table></div>
            </section>
          </div>
        </>
      )}
      {aberto && <EventModal id={aberto} onClose={() => { setAberto(null); ler(); }} />}
    </>
  );
}
