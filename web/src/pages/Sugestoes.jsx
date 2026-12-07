// Sistema → Sugestões e melhorias: tudo o que os usuários enviaram pelo botão "Sugestões" do topo.
// Item de perfil "sugestoes": ver = ler todas; agir = responder e mudar o status (o autor vê em "Minhas").
import { useCallback, useEffect, useState } from 'react';
import { api, baixar, media } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { Head, Icon, fmtDT } from '../ui.jsx';
import { STATUS, TIPOS, TIPO_NOME } from '../components/Sugestoes.jsx';
import { IconePlanilha } from '../components/ExportarTriagem.jsx';
import ImageZoom from '../components/ImageZoom.jsx';

export default function Sugestoes() {
  const { toast, pode } = useApp();
  const podeAgir = pode('sugestoes', 'agir');
  const [f, setF] = useState({ status: 'nova', tipo: '', q: '' });
  const [d, setD] = useState(null);
  const [zoom, setZoom] = useState(null);
  const qs = new URLSearchParams(Object.fromEntries(Object.entries(f).filter(([, v]) => v))).toString();
  const ler = useCallback(() => api(`/sugestoes?${qs}`).then(setD).catch((e) => toast(e.message, 'bad')), [qs, toast]);
  useEffect(() => { ler(); }, [ler]);
  useEffect(() => { const on = () => ler(); bus.addEventListener('sugestoes', on); return () => bus.removeEventListener('sugestoes', on); }, [ler]);
  const total = d ? Object.values(d.contagem).reduce((a, b) => a + b, 0) : 0;
  const exportar = async () => { try { toast(`Planilha ${await baixar(`/sugestoes/exportar.xlsx?${qs}`)} baixada.`); } catch (e) { toast(e.message, 'bad'); } };

  return (
    <>
      <Head crumb="Sistema" title="Sugestões e melhorias">
        <button className="btn" onClick={exportar}><IconePlanilha />Exportar Excel</button>
      </Head>
      <div className="sug-filtros">
        <div className="segtabs">
          {[...Object.entries(STATUS).map(([k, [n]]) => [k, n]), ['', 'Todas']].map(([k, n]) => (
            <button key={k || 'todas'} className={f.status === k ? 'on' : ''} onClick={() => setF({ ...f, status: k })}>{n}<em className="sug-c">{k ? d?.contagem[k] || 0 : total}</em></button>))}
        </div>
        <select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}><option value="">Todos os tipos</option>{TIPOS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
        <input type="search" placeholder="Buscar no texto, tela, usuário…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
      </div>
      {!d ? <div className="empty">Carregando…</div> : !d.itens.length ? (
        <div className="panel empty"><Icon n="bulb" style={{ width: 26, height: 26 }} /><p style={{ marginTop: 8 }}>Nada por aqui{f.status ? ` com o status "${STATUS[f.status][0]}"` : ''}.</p>
          <small className="muted">Os usuários enviam pelo botão <b>Sugestões</b>, no topo da tela.</small></div>
      ) : (
        <div className="sug-cards">{d.itens.map((s) => <Cartao key={s.id} s={s} podeAgir={podeAgir} onZoom={setZoom} onSalvo={ler} />)}</div>
      )}
      {zoom && <ImageZoom imagens={[{ src: media(zoom.imagem_url), label: `Print da sugestão #${zoom.id}` }]} onClose={() => setZoom(null)} />}
    </>
  );
}

function Cartao({ s, podeAgir, onZoom, onSalvo }) {
  const { toast } = useApp();
  const [st, setSt] = useState(s.status);
  const [resp, setResp] = useState(s.resposta || '');
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { setSt(s.status); setResp(s.resposta || ''); }, [s.status, s.resposta]);
  const mudou = st !== s.status || resp !== (s.resposta || '');
  const salvar = async () => {
    setSalvando(true);
    try { await api(`/sugestoes/${s.id}`, { method: 'PATCH', body: { status: st, resposta: resp } }); toast(`#${s.id} atualizada. ${s.usuario_txt} vê a resposta em "Minhas".`); onSalvo(); } catch (e) { toast(e.message, 'bad'); }
    setSalvando(false);
  };
  const ctx = s.contexto || {};
  const ic = TIPOS.find((t) => t[0] === s.tipo)?.[2] || 'bulb';
  return (
    <div className={`panel sug-card t-${s.tipo}`}>
      <div className="sug-card-h">
        <span className="sug-tipo"><Icon n={ic} />{TIPO_NOME[s.tipo]}</span>
        <b>#{s.id}</b>{s.tela && <span className="badge st-mute">{s.tela}</span>}
        <span className={`badge ${STATUS[s.status][1]}`}>{STATUS[s.status][0]}</span>
        <span className="muted sug-quem">{s.usuario_nome || s.usuario_txt} ({s.usuario_txt}){ctx.perfil ? ` · ${ctx.perfil}` : ''} · {fmtDT(s.criado_em)}</span>
      </div>
      <div className="sug-card-c">
        <p>{s.texto}</p>
        {s.imagem_url && <button className="sug-thumb" onClick={() => onZoom(s)} title="Abrir o print"><img src={media(s.imagem_url)} alt="Print" /></button>}
      </div>
      <small className="sug-meta">Rota {s.rota || '—'} · janela {ctx.janela || '—'}{ctx.navegador ? ` · ${/Edg\//.test(ctx.navegador) ? 'Edge' : /Chrome\//.test(ctx.navegador) ? 'Chrome' : /Firefox\//.test(ctx.navegador) ? 'Firefox' : /Safari\//.test(ctx.navegador) ? 'Safari' : 'navegador'}` : ''}</small>
      {podeAgir ? (
        <div className="sug-acao">
          <select value={st} onChange={(e) => setSt(e.target.value)}>{Object.entries(STATUS).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}</select>
          <textarea rows={2} maxLength={1000} placeholder="Resposta para quem enviou (opcional): o que vai ser feito, previsão, como contornar…" value={resp} onChange={(e) => setResp(e.target.value)} />
          <button className="btn pri" disabled={!mudou || salvando} onClick={salvar}><Icon n="check" />Salvar</button>
        </div>
      ) : s.resposta && <div className="sug-resp"><small>Resposta de {s.respondido_por} · {fmtDT(s.respondido_em)}</small>{s.resposta}</div>}
      {podeAgir && s.respondido_por && <small className="sug-meta">Última alteração por {s.respondido_por} · {fmtDT(s.respondido_em)}</small>}
    </div>
  );
}
