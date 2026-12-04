// Gravações de vídeo feitas pelo botão "Gravar vídeo" do Ao Vivo: assistir, baixar, descrever e (admin) excluir.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, media } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { AnBadge, Head, Icon, Plate, fmtBytes, fmtDT, fmtDur, fmtT } from '../ui.jsx';
import EventModal from '../components/EventModal.jsx';

const ST = { gravando: ['st-bad', 'Gravando'], concluida: ['st-ok', 'Concluída'], erro: ['st-warn', 'Falhou'] };

export default function Gravacoes() {
  const { pode, toast } = useApp();
  const [cams, setCams] = useState([]);
  const [rows, setRows] = useState([]);
  const [info, setInfo] = useState({});
  const [f, setF] = useState({ camera: '', de: '', ate: '' });
  const [ver, setVer] = useState(null);
  const [now, setNow] = useState(Date.now());
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const carrega = () => {
    const qs = new URLSearchParams(Object.entries({ camera_id: f.camera, de: f.de, ate: f.ate }).filter(([, v]) => v));
    api(`/gravacoes?${qs}`).then((r) => { setRows(r.items); setInfo({ max: r.max_min, ret: r.retencao_dias }); }).catch((e) => toast(e.message, 'bad'));
  };
  useEffect(() => { api('/cameras').then((c) => setCams(c.filter((x) => x.rtsp_url))); }, []);
  useEffect(carrega, [f]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const on = () => carrega();
    bus.addEventListener('gravacao', on);
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => { bus.removeEventListener('gravacao', on); clearInterval(t); };
  }, [f]); // eslint-disable-line react-hooks/exhaustive-deps

  const parar = (g) => api(`/gravacoes/${g.id}/parar`, { method: 'POST' }).catch((e) => toast(e.message, 'bad'));
  const descrever = async (g) => {
    const d = window.prompt('Descrição da gravação (ex.: ocorrência, placa, motivo):', g.descricao || '');
    if (d === null) return;
    try { await api(`/gravacoes/${g.id}`, { method: 'PUT', body: { descricao: d } }); carrega(); } catch (e) { toast(e.message, 'bad'); }
  };
  const excluir = async (g) => {
    if (!window.confirm(`Excluir a gravação de ${g.camera_codigo} de ${fmtDT(g.inicio)}? O arquivo será apagado.`)) return;
    try { await api(`/gravacoes/${g.id}`, { method: 'DELETE' }); toast('Gravação excluída.'); carrega(); } catch (e) { toast(e.message, 'bad'); }
  };
  const nomeArquivo = (g) => (g.arquivo || '').split('/').pop();

  return (
    <>
      <Head crumb="Monitoramento" title="Gravações" />
      <div className="panel">
        <div className="filters">
          <div className="f"><label>Câmera</label><select value={f.camera} onChange={set('camera')}><option value="">Todas</option>{cams.map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nome}</option>)}</select></div>
          <div className="f"><label>De</label><input type="date" value={f.de} onChange={set('de')} /></div>
          <div className="f"><label>Até</label><input type="date" value={f.ate} onChange={set('ate')} /></div>
          <span className="muted grav-nota">Para gravar: Ao Vivo → <b>Gravar vídeo</b>. Limite de {info.max || '—'} min por gravação; ficam guardadas por {info.ret || '—'} dias.</span>
        </div>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Início</th><th>Câmera</th><th>Duração</th><th>Infrações</th><th>Gravado por</th><th>Situação</th><th>Tamanho</th><th>Descrição</th><th /></tr></thead>
            <tbody>
              {!rows.length && <tr><td colSpan={9} className="empty">Nenhuma gravação{f.camera || f.de || f.ate ? ' com estes filtros' : ''}.</td></tr>}
              {rows.map((g) => {
                const dur = g.status === 'gravando' ? Math.max(0, Math.round((now - new Date(g.inicio)) / 1000)) : g.duracao_s;
                const [cls, txt] = ST[g.status] || ['st-mute', g.status];
                return (
                  <tr key={g.id}>
                    <td className="mono">{fmtDT(g.inicio)}</td>
                    <td><b>{g.camera_codigo}</b> <span className="muted">{g.camera_nome}</span></td>
                    <td className="mono">{fmtDur(dur)}</td>
                    <td>{Number(g.infracoes) > 0
                      ? <button className="badge st-bad grav-inf" disabled={!g.url} onClick={() => setVer(g)} title={g.url ? 'Assistir com as infrações marcadas' : ''}>{g.infracoes}</button>
                      : <span className="muted">0</span>}</td>
                    <td className="mono">{g.usuario_txt || '—'}{g.parado_por && g.parado_por !== g.usuario_txt ? <span className="muted"> · parou: {g.parado_por}</span> : null}</td>
                    <td><span className={`badge ${cls}`}>{g.status === 'gravando' && <i className="rec-dot" />}{txt}</span>{g.erro && <div className="muted grav-erro">{g.erro}</div>}</td>
                    <td className="mono">{g.status === 'concluida' ? fmtBytes(g.tamanho) : '—'}</td>
                    <td className="grav-desc">{g.descricao || <span className="muted">—</span>}</td>
                    <td className="grav-acoes">
                      {g.status === 'gravando' && <button className="btn sm rec on" onClick={() => parar(g)}><Icon n="stop" />Parar</button>}
                      {g.url && <button className="btn sm" onClick={() => setVer(g)}><Icon n="live" />Assistir</button>}
                      {g.url && <a className="btn sm" href={media(g.url)} download={nomeArquivo(g)}><Icon n="download" />Baixar</a>}
                      <button className="btn sm icon" title="Descrição" onClick={() => descrever(g)}><Icon n="edit" /></button>
                      {pode('gravacoes', 'agir') && g.status !== 'gravando' && <button className="btn sm icon" title="Excluir" onClick={() => excluir(g)}><Icon n="trash" /></button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {ver && <PlayerGravacao g={ver} onClose={() => setVer(null)} nomeArquivo={nomeArquivo(ver)} />}
    </>
  );
}

/** Player da gravação com as infrações da câmera no período: marcadas na linha do tempo,
 *  listadas ao lado e mostradas por cima do vídeo no momento em que aconteceram. */
function PlayerGravacao({ g, onClose, nomeArquivo }) {
  const vid = useRef(null);
  const lista = useRef(null);
  const [evsRaw, setEvs] = useState(null);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(g.duracao_s || 0);
  const [todos, setTodos] = useState(false);
  const [abrir, setAbrir] = useState(null);
  const JANELA = 5; // segundos que a infração fica em destaque depois do momento dela

  useEffect(() => {
    setEvs(null);
    api(`/gravacoes/${g.id}/eventos${todos ? '?todos=1' : ''}`).then((r) => setEvs(r.items)).catch(() => setEvs([]));
  }, [g.id, todos]);

  // o MP4 só começa quando chega o primeiro quadro-chave do stream: se o vídeo ficou mais curto que a gravação,
  // a diferença é o atraso do início e as infrações são puxadas para trás na mesma medida
  const atraso = dur && g.duracao_s && g.duracao_s - dur > 0.5 ? g.duracao_s - dur : 0;
  const evs = useMemo(() => evsRaw && evsRaw.map((e) => ({ ...e, offset_s: Math.max(0, e.offset_s - atraso) })), [evsRaw, atraso]);

  // ESC fecha o player (se o registro estiver aberto por cima, o ESC fecha só ele)
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape' && !abrir) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [abrir, onClose]);

  const agora = useMemo(() => (evs || []).filter((e) => t >= e.offset_s - 0.3 && t < e.offset_s + JANELA), [evs, t]);
  const ultimo = agora[agora.length - 1];
  useEffect(() => {
    if (!ultimo || !lista.current) return;
    lista.current.querySelector(`[data-ev="${ultimo.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [ultimo?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const ir = (e) => {
    const v = vid.current;
    if (!v) return;
    v.currentTime = Math.max(0, e.offset_s - 3); // começa um pouco antes para ver o veículo chegando
    v.play().catch(() => {});
  };
  const abrirEv = (id) => { vid.current?.pause(); setAbrir(id); };
  const total = dur || g.duracao_s || 1;

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="mwrap grav-wrap" onClick={(e) => e.stopPropagation()}>
        <div className="modal">
          <div className="grav-grid">
            <div className="grav-col">
              <div className="grav-player">
                <video ref={vid} src={media(g.url)} controls autoPlay playsInline
                  onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => { if (Number.isFinite(e.currentTarget.duration)) setDur(e.currentTarget.duration); }} />
                {!!agora.length && (
                  <div className="grav-ov">
                    {agora.slice(-3).map((e) => (
                      <button key={e.id} className="grav-ov-i" onClick={() => abrirEv(e.id)} title="Abrir o registro">
                        <AnBadge chave={e.chave} nome={e.analitico_nome} grupo={e.analitico_grupo} />
                        {e.placa && <Plate p={e.placa} />}
                        {e.velocidade != null && <small>{e.velocidade} km/h</small>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="grav-tl" title="Infrações na linha do tempo: clique para ir até o momento">
                <i className="grav-tl-pos" style={{ left: `${Math.min(100, (t / total) * 100)}%` }} />
                {(evs || []).map((e) => (
                  <button key={e.id} className={`grav-tl-m ${agora.includes(e) ? 'on' : ''}`} style={{ left: `${Math.min(100, (e.offset_s / total) * 100)}%` }}
                    onClick={() => ir(e)} title={`${fmtDur(Math.round(e.offset_s))} · ${e.analitico_nome || e.chave}${e.placa ? ` · ${e.placa}` : ''}`} />
                ))}
              </div>
            </div>
            <div className="grav-side">
              <div className="grav-side-h">
                <b>{todos ? 'Registros' : 'Infrações'} nesta gravação{evs ? ` (${evs.length})` : ''}</b>
                <label className="muted"><input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} /> incluir leitura de placa</label>
              </div>
              <div className="grav-side-l" ref={lista}>
                {!evs && <div className="empty">Carregando…</div>}
                {evs && !evs.length && <div className="empty">Nenhum{todos ? ' registro' : 'a infração'} da {g.camera_codigo} durante esta gravação.</div>}
                {(evs || []).map((e) => (
                  <div key={e.id} data-ev={e.id} className={`grav-ev ${agora.includes(e) ? 'on' : ''}`}>
                    <button className="grav-ev-t mono" onClick={() => ir(e)} title="Ir para este momento do vídeo"><Icon n="live" />{fmtDur(Math.round(e.offset_s))}</button>
                    <div className="grav-ev-i">
                      <AnBadge chave={e.chave} nome={e.analitico_nome} grupo={e.analitico_grupo} />
                      <div className="pl-row">{e.placa && <Plate p={e.placa} />}{e.velocidade != null && <small>{e.velocidade} km/h</small>}</div>
                      <small className="muted">{fmtT(e.ocorrido_em)} · {e.status_validacao === 'aguardando' ? 'aguardando validação' : e.status_validacao}</small>
                    </div>
                    <button className="btn sm" onClick={() => abrirEv(e.id)}>Abrir</button>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="mf">
            <span className="sp">{g.camera_codigo} · {fmtDT(g.inicio)} · {fmtDur(g.duracao_s)} · gravado por {g.usuario_txt || '—'}{g.descricao ? ` · ${g.descricao}` : ''}</span>
            <a className="btn" href={media(g.url)} download={nomeArquivo}><Icon n="download" />Baixar MP4</a>
            <button className="btn" onClick={onClose} title="Fechar (Esc)">Fechar</button>
          </div>
        </div>
      </div>
      {abrir && <div onClick={(e) => e.stopPropagation()}><EventModal id={abrir} ids={(evs || []).map((x) => x.id)} onClose={() => setAbrir(null)}
        onChange={(ev) => setEvs((l) => (l || []).map((x) => (x.id === ev.id ? { ...x, ...ev, offset_s: x.offset_s } : x)))} /></div>}
    </div>
  );
}
