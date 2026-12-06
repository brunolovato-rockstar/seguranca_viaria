// Passivo e Revisão: lista ordenada pelo prazo (o mais antigo primeiro) com o registro aberto ao lado.
// Passivo = 1ª etapa do que chegou sem agente ativo. Revisão = 2ª etapa: tudo o que os agentes validaram.
// "Próximo, próximo": depois de decidir, o seguinte dos mesmos filtros abre sozinho. Regras: docs/TRIAGEM.md
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, media } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { AN_ICON, Head, Icon, Plate, fmtDT, groupOf } from '../ui.jsx';
import EventModal from '../components/EventModal.jsx';
import { AcoesTriagem, BarraFila, BarraMini, Cronometro, DescarteDialog, PrazoChip, useAlturaTela } from '../components/Triagem.jsx';

export const TriagemPassivo = () => <Fila tipo="passivo" />;
export const TriagemRevisao = () => <Fila tipo="revisao" />;

const PRAZOS = (r) => [['', 'Todos'], ['a1', `Mais de ${r.alertas[0]} dias`], ['a2', `Mais de ${r.alertas[1]} dias`], ['a3', `Mais de ${r.alertas[2]} dias`], ['vencido', 'Vencidos']]
  .filter(([k], i) => !k || k === 'vencido' || r.alertas[i - 1]);

function Fila({ tipo }) {
  const revisao = tipo === 'revisao';
  const { toast, pode, triagem } = useApp();
  const podeAgir = pode(revisao ? 'triagem_revisao' : 'triagem_passivo', 'agir');
  const [f, setF] = useState({ chaves: '', camera: '', de: '', ate: '', prazo: '', placa: '' });
  const [lista, setLista] = useState(null);
  const [size, setSize] = useState(30);
  const [cams, setCams] = useState([]);
  const [atual, setAtual] = useState(null);
  const [desde, setDesde] = useState(0);
  const [ocupado, setOcupado] = useState(false);
  const [descartar, setDescartar] = useState(null); // 'um' | 'grupo'
  const [sel, setSel] = useState(new Set());
  const [feitos, setFeitos] = useState(0);
  const [fim, setFim] = useState(false);
  const filtros = useMemo(() => Object.fromEntries(Object.entries(f).filter(([, v]) => v)), [f]);
  // tela cheia: a lista e os filtros recolhem numa faixa à esquerda e o registro ocupa a tela, sem rolagem
  const [foco, setFoco] = useState(() => localStorage.getItem('sv_tri_foco') !== '0');
  useEffect(() => { localStorage.setItem('sv_tri_foco', foco ? '1' : '0'); }, [foco]);
  const split = useRef(null);

  const carregar = useCallback(() => {
    const qs = new URLSearchParams({ ...filtros, size });
    return api(`/triagem/${tipo}?${qs}`).then((r) => { setLista(r); setAtual((a) => (a === null || a === undefined ? r.atual : a)); }).catch((e) => toast(e.message, 'bad'));
  }, [filtros, size, tipo, toast]);
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { api('/cameras').then(setCams).catch(() => {}); }, []);
  useEffect(() => { // a fila muda o tempo todo: recarrega a lista (agrupado)
    let t = null;
    const on = () => { clearTimeout(t); t = setTimeout(carregar, 1500); };
    bus.addEventListener('triagem', on);
    return () => { bus.removeEventListener('triagem', on); clearTimeout(t); };
  }, [carregar]);
  // ao sair da tela, solta o registro que estava aberto
  useEffect(() => () => { api('/triagem/soltar', { method: 'POST', body: { tipo } }).catch(() => {}); }, [tipo]);

  const pegar = async (id) => {
    if (!podeAgir) return;
    setOcupado(true);
    try {
      const r = await api('/triagem/pegar', { method: 'POST', body: { tipo, id, filtros } });
      setAtual(r.id); setDesde(0); setFim(!r.id);
      if (!r.id && !id) toast(revisao ? 'Nada mais para revisar com estes filtros.' : 'O passivo está vazio com estes filtros.');
      carregar();
    } catch (e) { toast(e.message, 'bad'); carregar(); }
    setOcupado(false);
  };
  // vindo do pop-up do registro ("Triar agora"): ?triar=ID abre esse registro já com a pessoa, em tela cheia
  const [params, setParams] = useSearchParams();
  const triarId = Number(params.get('triar')) || null;
  useEffect(() => {
    if (!triarId) return;
    setParams((p) => { p.delete('triar'); return p; }, { replace: true });
    if (podeAgir) { setFoco(true); pegar(triarId); }
  }, [triarId]); // eslint-disable-line react-hooks/exhaustive-deps
  const decidir = async (acao, extra = {}, lancar = false) => {
    if (!atual) return;
    setOcupado(true);
    const id = atual;
    try {
      await api(`/triagem/${id}/decidir`, { method: 'POST', body: { acao, ...extra } });
      if (acao !== 'pular') setFeitos((n) => n + 1);
      toast({ validar: `#${id} validado${(triagem?.regras?.etapas ?? 2) >= 2 ? ': segue para a revisão' : ' e aprovado'}.`, aprovar: `#${id} aprovado: entrou no lote do dia.`,
        descartar: `#${id} descartado.`, devolver: revisao ? `#${id} devolvido à 1ª etapa.` : `#${id} devolvido.`, pular: `#${id} pulado.` }[acao]);
      setOcupado(false);
      setAtual(null);
      await pegar(); // próximo dos mesmos filtros
    } catch (e) {
      setOcupado(false);
      if (lancar) throw e;
      toast(e.message, 'bad'); carregar();
    }
  };
  const fechar = async () => { await api('/triagem/soltar', { method: 'POST', body: { tipo } }).catch(() => {}); setAtual(null); carregar(); };
  const descartarGrupo = async (d) => {
    const r = await api('/triagem/descartar-grupo', { method: 'POST', body: { ids: [...sel], ...d } });
    toast(`${r.descartados} descartado(s)${r.ignorados.length ? ` · ${r.ignorados.length} já estavam com alguém ou mudaram` : ''}.`);
    setSel(new Set()); setDescartar(null); setFeitos((n) => n + r.descartados); carregar();
  };
  const marcar = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setSel(new Set()); };
  const regras = triagem?.regras || { alertas: [15, 20, 23], prazo_dias: 25, etapas: 2 };
  const itemAtual = lista?.items.find((i) => i.id === atual);
  const cheia = foco && !!atual;
  const alto = useAlturaTela(split, cheia);
  useEffect(() => { // F alterna tela cheia / lista
    const k = (e) => { if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.target.closest('input,select,textarea') && !document.querySelector('.tri-dlg-bg, .zv')) setFoco((x) => !x); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const nFiltros = Object.keys(filtros).length;
  const restam = lista ? lista.total : 0;
  const pct = feitos + restam ? Math.round((feitos / (feitos + restam)) * 100) : 0;

  const acoes = revisao ? [
    { k: 'A', rotulo: 'Aprovar', icone: 'check2', cls: 'pri', fn: () => decidir('aprovar') },
    { k: 'D', rotulo: 'Descartar', icone: 'x', cls: 'danger', fn: () => setDescartar('um') },
    { k: 'N', rotulo: 'Devolver à 1ª etapa', icone: 'undo', fn: () => decidir('devolver'), title: 'Volta para outro agente validar de novo.' },
  ] : [
    { k: 'V', rotulo: 'Validar', icone: 'check', cls: 'pri', fn: () => decidir('validar') },
    { k: 'D', rotulo: 'Descartar', icone: 'x', cls: 'danger', fn: () => setDescartar('um') },
    { k: 'N', rotulo: 'Pular', icone: 'skip', fn: () => decidir('pular'), title: 'Deixa no passivo e abre o próximo.' },
  ];

  return (
    <>
      {cheia ? (
        <div className="tri-topo">
          <b>{revisao ? 'Revisão' : 'Passivo'}</b>
          <BarraMini />
        </div>
      ) : (
        <>
      <Head crumb="Triagem" title={revisao ? 'Revisão (2ª etapa)' : 'Triagem do passivo'}>
        {lista && <span className="muted tri-resumo">{lista.total} {revisao ? 'aguardando revisão' : 'pendentes'}{lista.items[0] && <> · mais antigo de {fmtDT(lista.items[0].ocorrido_em).slice(0, 10)}</>}</span>}
        {podeAgir && !atual && <button className="btn pri" disabled={ocupado || !lista?.total} onClick={() => pegar()}><Icon n="chevR" />Começar pelo mais antigo</button>}
      </Head>
      <BarraFila compacta />
        </>
      )}
      {revisao && lista && !cheia && (
        <div className="tri-tipos">
          <button className={!f.chaves ? 'on' : ''} onClick={() => setF({ ...f, chaves: '' })}>Todos os tipos <b>{lista.tipos.reduce((a, t) => a + t.n, 0)}</b></button>
          {lista.tipos.map((t) => (
            <button key={t.chave} className={f.chaves === t.chave ? 'on' : ''} onClick={() => setF({ ...f, chaves: t.chave })} style={{ '--gc': groupOf(t.grupo).c }}>
              <Icon n={AN_ICON[t.chave]} />{t.nome || t.chave}<b>{t.n}</b></button>
          ))}
        </div>
      )}
      <div ref={split} className={`tri-split ${atual ? 'com-reg' : ''} ${cheia ? 'foco' : ''}`} style={alto}>
        {cheia && (
          <button className="panel tri-recolhida" onClick={() => setFoco(false)} title="Mostrar a lista e os filtros (F)">
            <Icon n="chevR" /><span>Lista · {lista?.total ?? '…'}{revisao ? ' para revisar' : ' no passivo'}</span>
            {nFiltros > 0 && <em title="Há filtros ligados">{nFiltros} filtro{nFiltros > 1 ? 's' : ''}</em>}
            {feitos > 0 && <b>{feitos} feitos</b>}
          </button>
        )}
        <div className="panel tri-lista">
          {atual && <button className="tri-recolher" onClick={() => setFoco(true)} title="Recolher a lista: o registro ocupa a tela toda (F)"><Icon n="chevL" />Recolher lista</button>}
          <div className="filters">
            {!revisao && <div className="f"><label>Tipo</label><select value={f.chaves} onChange={set('chaves')}><option value="">Todos</option>{lista?.tipos.map((t) => <option key={t.chave} value={t.chave}>{t.nome || t.chave} ({t.n})</option>)}</select></div>}
            <div className="f"><label>Câmera</label><select value={f.camera} onChange={set('camera')}><option value="">Todas</option>{cams.map((c) => <option key={c.id} value={c.id}>{c.codigo}</option>)}</select></div>
            <div className="f"><label>Prazo</label><select value={f.prazo} onChange={set('prazo')}>{PRAZOS(regras).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></div>
            <div className="f"><label>De</label><input type="date" value={f.de} onChange={set('de')} /></div>
            <div className="f"><label>Até</label><input type="date" value={f.ate} onChange={set('ate')} /></div>
            <div className="f"><label>Placa</label><input value={f.placa} onChange={set('placa')} placeholder="ABC1D23" style={{ width: 100 }} /></div>
          </div>
          {!revisao && podeAgir && sel.size > 0 && (
            <div className="tri-selbar"><b>{sel.size} selecionado(s)</b>
              <button className="btn sm" onClick={() => setSel(new Set())}>Limpar</button>
              <button className="btn sm danger" onClick={() => setDescartar('grupo')}><Icon n="x" />Descartar em grupo</button></div>
          )}
          {podeAgir && (feitos > 0 || atual) && (
            <div className="tri-prog"><i style={{ width: `${pct}%` }} /><span><b>{feitos}</b> triados nesta sessão · faltam <b>{restam}</b>{f.chaves || f.camera || f.prazo || f.de || f.ate || f.placa ? ' com estes filtros' : ''}</span></div>
          )}
          <div className="tri-cards">
            {!lista ? <div className="empty">Carregando…</div> : !lista.items.length ? (
              <div className="empty">{revisao ? 'Nada aguardando revisão.' : 'O passivo está em dia.'}</div>
            ) : lista.items.map((i) => {
              const g = groupOf(i.analitico_grupo);
              const meu = revisao && i.validado_por === lista.eu;
              return (
                <div key={i.id} className={`tri-card ${atual === i.id ? 'on' : ''} ${meu ? 'meu' : ''}`} onClick={() => !meu && pegar(i.id)}
                  title={meu ? 'Você validou este registro: outra pessoa precisa revisar' : podeAgir ? 'Abrir este registro' : ''}>
                  {!revisao && podeAgir && <input type="checkbox" checked={sel.has(i.id)} onClick={(e) => e.stopPropagation()} onChange={() => marcar(i.id)} />}
                  <div className="im" style={{ backgroundImage: i.foto ? `url(${media(i.foto)})` : 'none' }}>{i.tem_video && <span className="im-vid"><Icon n="film" /></span>}</div>
                  <div className="tc-txt">
                    <b style={{ color: g.c }}><Icon n={AN_ICON[i.chave]} />{i.analitico_nome || i.chave}</b>
                    <span className="mono">#{i.id} · {i.camera_codigo || '—'} · {fmtDT(i.ocorrido_em)}</span>
                    <span>{i.placa ? <Plate p={i.placa} /> : <span className="muted">placa não lida</span>}
                      {revisao && <small className="muted"> · validado por <b>{i.validado_por_usuario}</b></small>}
                      {i.devolucoes > 0 && <span className="badge st-warn" title="Vezes que voltou à fila">devolvido {i.devolucoes}×</span>}</span>
                  </div>
                  <PrazoChip prazo={i.prazo} />
                </div>
              );
            })}
            {lista && lista.items.length < lista.total && <button className="btn tri-mais" onClick={() => setSize(size + 30)}>Mostrar mais ({lista.total - lista.items.length} restantes)</button>}
          </div>
        </div>
        {atual && (
          <div className="tri-reg">
            <EventModal id={atual} embutido cheia={cheia} onClose={fechar} acoes={(
              <AcoesTriagem ocupado={ocupado || !!descartar}
                titulo={<>{revisao ? 'Revisar' : 'Triar'} #{atual} <Cronometro key={atual} s={desde} prefixo="há " /></>}
                sub={revisao ? `Validado por ${itemAtual?.validado_por_usuario || 'outro agente'}. Aprovar põe no lote do dia.` : 'Pelo passivo · Validar assina com o seu usuário.'}
                extra={<button className="btn" onClick={fechar} title="Fechar sem decidir (volta para a lista)">Fechar</button>}
                acoes={acoes} />
            )} />
          </div>
        )}
        {!atual && fim && podeAgir && <div className="panel tri-vazio sm"><Icon n="check2" /><b>Acabou</b><p>Nada mais {revisao ? 'para revisar' : 'no passivo'} com estes filtros.</p></div>}
      </div>
      {descartar === 'um' && atual && <DescarteDialog onClose={() => setDescartar(null)} onOk={async (d) => { await decidir('descartar', d, true); setDescartar(null); }} />}
      {descartar === 'grupo' && <DescarteDialog titulo="Descartar em grupo" qtd={sel.size} onClose={() => setDescartar(null)} onOk={descartarGrupo} />}
    </>
  );
}
