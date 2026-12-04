// Ao Vivo pela API da câmera: snapshots em sequência (padrão) ou MJPEG, e detecções chegando ao lado.
// Vídeo RTSP: o go2rtc roda no servidor e o player passa pelo próprio site em /go2rtc (modo MSE).
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, getToken, media } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { AN_ICON, AnBadge, Head, Icon, Plate, TRI, fmtDur, fmtT, groupOf } from '../ui.jsx';
import EventModal from '../components/EventModal.jsx';
import { AcoesTriagem, Cronometro, DescarteDialog, acoesAgente, useAgenteAoVivo } from '../components/Triagem.jsx';
import { STATUS_AGENTE } from './TriagemAoVivo.jsx';

export function LiveVideo({ cam }) {
  const [v, setV] = useState(null);
  useEffect(() => {
    setV(null);
    if (cam) api(`/cameras/${cam.id}/video`).then(setV).catch((e) => setV({ disponivel: false, motivo: e.message }));
  }, [cam?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!v) return <div className="msg">Conectando ao vídeo…</div>;
  if (!v.disponivel) return (
    <div className="msg"><b>Vídeo RTSP indisponível</b>{v.motivo}<br /><small>Para vídeo: go2rtc instalado no servidor (deploy/linux/instalar-go2rtc.sh) e a porta RTSP (554) da câmera alcançável por ele. Enquanto isso, use Snapshot ou MJPEG.</small></div>
  );
  return (
    <>
      <iframe title="Vídeo ao vivo" src={`${v.go2rtc_url}/stream.html?src=${encodeURIComponent(v.stream)}&mode=${encodeURIComponent(v.modo || 'mse')}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }} allow="autoplay; fullscreen" />
      <div className="ov bl"><span className="chip">Vídeo RTSP</span></div>
    </>
  );
}

export function LiveImage({ cam, modo: modoPedido, fps: fpsPedido }) {
  const camId = cam?.id; // reinicia só se trocar de câmera (o objeto muda a cada atualização da tela)
  const envia = cam?.acesso === 'itscam_rest'; // ITSCAM: sem vídeo sob demanda, mostra a última captura recebida
  const modo = envia ? 'snapshot' : modoPedido;
  const fps = envia ? 1 : fpsPedido;
  const [src, setSrc] = useState('');
  const [erro, setErro] = useState('');
  const [stats, setStats] = useState({ ms: 0, fps: 0 });
  const urlRef = useRef('');

  useEffect(() => {
    setErro('');
    setSrc('');
    if (!camId) return undefined;
    if (modo === 'mjpeg') { setSrc(media(`/api/cameras/${camId}/mjpeg`) + `&t=${Date.now()}`); return () => setSrc(''); }
    let stop = false;
    let timer;
    let frames = 0;
    let t0 = performance.now();
    const tick = async () => {
      const start = performance.now();
      try {
        const r = await fetch(`/api/cameras/${camId}/snapshot`, { headers: { Authorization: 'Bearer ' + getToken() }, cache: 'no-store' });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || `Erro ${r.status}`);
        const blob = await r.blob();
        if (stop) return;
        const u = URL.createObjectURL(blob);
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = u;
        setSrc(u);
        setErro('');
        frames++;
        const el = performance.now() - t0;
        if (el > 2000) { setStats({ ms: Math.round(performance.now() - start), fps: (frames * 1000 / el).toFixed(1) }); frames = 0; t0 = performance.now(); }
        timer = setTimeout(tick, Math.max(0, 1000 / fps - (performance.now() - start)));
      } catch (e) {
        if (stop) return;
        setErro(e.message);
        timer = setTimeout(tick, 3000);
      }
    };
    tick();
    return () => { stop = true; clearTimeout(timer); };
  }, [camId, modo, fps]);

  return (
    <>
      {src && <img src={src} alt="Ao vivo" onError={() => modo === 'mjpeg' && setErro('A câmera não entregou MJPEG. Configure o substream em MJPEG ou use o modo Snapshot.')} />}
      {(erro || !src) && (
        <div className="msg" style={{ position: src ? 'absolute' : 'static', background: src ? 'rgba(0,0,0,.7)' : 'none', borderRadius: 6 }}>
          {erro && envia ? <><b>Aguardando a primeira captura</b>A ITSCAM envia uma foto a cada placa lida. Ela aparece aqui assim que chegar.</>
            : erro ? <><b>Sem imagem da câmera</b>{erro}<br /><small>{/senha|bloque|suspens/i.test(erro) ? 'O sistema não faz login na câmera enquanto isso (para não piorar o bloqueio).' : 'Tentando de novo a cada 3 s.'}</small></> : 'Conectando…'}
        </div>
      )}
      <div className="ov bl"><span className="chip">{envia ? 'Última captura recebida' : modo === 'mjpeg' ? 'MJPEG' : `Snapshot · ${stats.fps} fps · ${stats.ms} ms`}</span></div>
    </>
  );
}

/** Filtro das detecções: o que aparece na lista (Mostrar) e o que vira registro no banco (Gravar). */
function FiltroAnaliticos({ ans, hidden, setHidden, onGravar, admin, onClose }) {
  const toggle = (k) => { const s = new Set(hidden); s.has(k) ? s.delete(k) : s.add(k); setHidden(s); };
  const ref = useRef(null);
  useEffect(() => {
    const out = (e) => { if (ref.current && !ref.current.contains(e.target) && !e.target.closest('[data-filtro]')) onClose(); };
    document.addEventListener('mousedown', out);
    return () => document.removeEventListener('mousedown', out);
  }, [onClose]);
  return (
    <div className="popover" ref={ref}>
      <div className="pop-h"><b>Analíticos recebidos</b><span className="muted">hoje</span></div>
      <div className="pop-cols"><span>Analítico</span><span>Mostrar</span>{admin && <span title="Desligado: o evento chega, mas não é gravado">Gravar</span>}</div>
      {ans.map((a) => {
        const g = groupOf(a.grupo);
        return (
          <div key={a.chave} className={`pop-row ${a.ativo ? '' : 'off'}`}>
            <span className="nm" style={{ color: g.c }}><Icon n={AN_ICON[a.chave]} /><span style={{ color: 'var(--text)' }}>{a.nome}</span><small className="muted">{a.hoje || 0}</small></span>
            <input type="checkbox" checked={!hidden.has(a.chave)} onChange={() => toggle(a.chave)} aria-label={`Mostrar ${a.nome}`} />
            {admin && <span className={`toggle ${a.ativo ? 'on' : ''}`} onClick={() => onGravar(a)} role="switch" aria-checked={!!a.ativo} aria-label={`Gravar ${a.nome}`}><span className="sw" /></span>}
          </div>
        );
      })}
      <div className="pop-f">
        <button className="btn sm" onClick={() => setHidden(new Set())}>Mostrar todos</button>
        <button className="btn sm" onClick={() => setHidden(new Set(['anpr']))}>Esconder ANPR</button>
        <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={onClose}>Fechar</button>
      </div>
    </div>
  );
}

/** Tipo da câmera para mostrar na tela (sem marca de fabricante). */
export const tipoCam = (c) => (c?.acesso === 'itscam_sat' ? { k: 'sat', n: 'SAT' } : c?.acesso === 'itscam_rest' ? { k: 'lpr', n: 'LPR' } : { k: 'an', n: 'Analíticos' });
const NS_COR = { A: '#1F8A4C', B: '#4C9A2A', C: '#B8A100', D: '#D08A00', E: '#D9622B', F: '#C2363B' };

export default function AoVivo() {
  const nav = useNavigate();
  const [satCams, setSatCams] = useState([]); // câmeras SAT: sem imagem, viram um quadro de números
  const [cams, setCams] = useState([]);
  const [status, setStatus] = useState({});
  const [sel, setSel] = useState(() => Number(localStorage.getItem('sv_cam')) || null);
  // padrão: vídeo (RTSP). Chave nova para que todos comecem no vídeo; depois vale a última escolha do usuário
  const [modo, setModo] = useState(() => localStorage.getItem('sv_modo_v2') || 'video');
  useEffect(() => { localStorage.setItem('sv_modo_v2', modo); }, [modo]);
  const [fps, setFps] = useState(2);
  const [feed, setFeed] = useState([]);
  const [newIds, setNewIds] = useState(new Set());
  const [open, setOpen] = useState(null);
  const [now, setNow] = useState(new Date());
  const [captura, setCaptura] = useState(true);
  const { user, toast, pode, triagem } = useApp();
  // triagem pelo Vídeo Ao Vivo: o agente acompanha as câmeras e a infração entregue a ele abre num pop-up por cima
  const podeTriar = pode('triagem_aovivo', 'agir') && triagem?.regras?.ativa !== false;
  const ag = useAgenteAoVivo(podeTriar);
  const [triMin, setTriMin] = useState(false);   // pop-up minimizado (o registro continua com o agente)
  const [triDescartar, setTriDescartar] = useState(false);
  useEffect(() => { setTriMin(false); }, [ag.eu?.atual]);
  // gravação sob demanda: camera_id -> { id, inicio } das gravações em andamento (qualquer usuário)
  const [grav, setGrav] = useState({});
  const [gravBusy, setGravBusy] = useState(false);
  useEffect(() => {
    const carrega = () => api('/gravacoes/ativas').then((r) => setGrav(Object.fromEntries(r.items.map((g) => [g.camera_id, g])))).catch(() => {});
    carrega();
    const on = (e) => {
      const g = e.detail.gravacao;
      setGrav((m) => {
        const n = { ...m };
        if (g.status === 'gravando') n[g.camera_id] = { id: g.id, inicio: g.inicio };
        else if (n[g.camera_id]?.id === g.id) delete n[g.camera_id];
        return n;
      });
      if (g.status === 'concluida' && g.usuario_txt === user.usuario) toast(<>Gravação de {g.camera_codigo} salva ({fmtDur(g.duracao_s)}). <a href="/gravacoes" onClick={(ev) => { ev.preventDefault(); nav('/gravacoes'); }}>Ver em Gravações</a></>);
      if (g.status === 'erro' && g.usuario_txt === user.usuario) toast(`Gravação de ${g.camera_codigo} falhou: ${g.erro}`, 'bad');
    };
    bus.addEventListener('gravacao', on);
    const iv = setInterval(carrega, 30000); // garante o estado se o WebSocket cair
    return () => { bus.removeEventListener('gravacao', on); clearInterval(iv); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const iniciarGrav = async (c) => {
    setGravBusy(true);
    try {
      const g = await api('/gravacoes/iniciar', { method: 'POST', body: { camera_id: c.id } });
      setGrav((m) => ({ ...m, [c.id]: { id: g.id, inicio: g.inicio } }));
      toast(`Gravando ${c.codigo}. Clique em Parar quando quiser.`);
    } catch (e) { toast(e.message, 'bad'); }
    setGravBusy(false);
  };
  const pararGrav = async (c) => {
    const g = grav[c.id];
    if (!g) return;
    setGravBusy(true);
    try { await api(`/gravacoes/${g.id}/parar`, { method: 'POST' }); setGrav((m) => { const n = { ...m }; delete n[c.id]; return n; }); } catch (e) { toast(e.message, 'bad'); }
    setGravBusy(false);
  };
  const [ans, setAns] = useState([]);
  const [hidden, setHiddenState] = useState(() => new Set(JSON.parse(localStorage.getItem('sv_feed_hidden') || '["anpr"]')));
  const [showFiltro, setShowFiltro] = useState(false);
  const setHidden = (s) => { setHiddenState(s); localStorage.setItem('sv_feed_hidden', JSON.stringify([...s])); };
  const loadAns = () => api('/analiticos').then((l) => setAns(l.sort((a, b) => (b.hoje || 0) - (a.hoje || 0))));
  useEffect(() => { loadAns(); }, []);
  const gravar = async (a) => {
    try {
      await api(`/analiticos/${a.chave}`, { method: 'PUT', body: { ativo: !a.ativo } });
      toast(`${a.nome}: ${a.ativo ? 'não será mais gravado' : 'volta a ser gravado'}.`);
      loadAns();
    } catch (e) { toast(e.message, 'bad'); }
  };
  useEffect(() => {
    api('/captura').then((r) => setCaptura(r.ativa));
    const on = (e) => setCaptura(e.detail.ativa);
    bus.addEventListener('captura', on);
    return () => bus.removeEventListener('captura', on);
  }, []);
  const toggleCaptura = () => api('/captura', { method: 'POST', body: { ativa: !captura } }).then((r) => setCaptura(r.ativa));

  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    Promise.all([api('/cameras'), api('/cameras/status')]).then(([c, s]) => {
      const comImagem = c.filter((x) => x.ativo && x.acesso !== 'itscam_sat'); // câmera SAT não tem imagem: fica na tela Tráfego
      setSatCams(c.filter((x) => x.ativo && x.acesso === 'itscam_sat'));
      setCams(comImagem);
      setStatus(s);
      setSel((cur) => (comImagem.find((x) => x.id === cur) ? cur : comImagem[0]?.id || null));
    });
    const onEv = (e) => {
      setAns((l) => l.map((a) => (a.chave === e.detail.evento.chave ? { ...a, hoje: (a.hoje || 0) + 1 } : a)));
      const ev = e.detail.evento;
      setFeed((f) => [ev, ...f.filter((x) => x.id !== ev.id)].slice(0, 80));
      setNewIds((s) => new Set(s).add(ev.id));
    };
    const onUpd = (e) => setFeed((f) => f.map((x) => (x.id === e.detail.evento.id ? e.detail.evento : x)));
    const onSt = (e) => setStatus((s) => ({ ...s, [e.detail.camera_id]: e.detail.status }));
    bus.addEventListener('evento', onEv);
    bus.addEventListener('evento_atualizado', onUpd);
    const onTri = (e) => { const d = e.detail; setFeed((f) => f.map((x) => (x.id === d.id ? { ...x, triagem: d.triagem, triagem_usuario: d.triagem_usuario } : x))); };
    bus.addEventListener('triagem_evento', onTri);
    bus.addEventListener('camera_status', onSt);
    return () => { bus.removeEventListener('evento', onEv); bus.removeEventListener('evento_atualizado', onUpd); bus.removeEventListener('triagem_evento', onTri); bus.removeEventListener('camera_status', onSt); };
  }, []);
  useEffect(() => { if (sel) localStorage.setItem('sv_cam', sel); }, [sel]);
  // lista inicial já sem os analíticos escondidos (senão o ANPR ocupa tudo)
  useEffect(() => {
    const ex = [...hidden].join(',');
    api(`/eventos?size=40${ex ? `&excluir=${ex}` : ''}`).then((r) => setFeed(r.items));
  }, [hidden]);
  const visivel = feed.filter((e) => !hidden.has(e.chave));

  const cam = cams.find((c) => c.id === sel);
  const st = cam ? status[cam.id] : null;
  const thumbOf = (e) => e.imagens?.[0]?.url;
  const gAtiva = cam ? grav[cam.id] : null;
  const temVideo = !!cam?.rtsp_url;
  const modoEf = modo === 'video' && !temVideo ? 'snapshot' : modo; // câmera sem RTSP cai no snapshot, sem mudar a preferência
  const gTempo = gAtiva ? fmtDur(Math.max(0, Math.round((now - new Date(gAtiva.inicio)) / 1000))) : '';

  return (
    <>
      <Head crumb="Monitoramento" title="Vídeo Ao Vivo">
        <span className={`toggle ${captura ? 'on' : ''} ${pode('ao_vivo', 'agir') ? '' : 'ro'}`} onClick={() => pode('ao_vivo', 'agir') && toggleCaptura()} role="switch" aria-checked={captura}
          title={captura ? 'Eventos da câmera estão sendo gravados como registros' : 'Ao vivo continua, mas nenhum evento é gravado'}>
          <span className="sw" />{captura ? 'Captura de eventos ligada' : 'Captura pausada'}
        </span>
        <span style={{ width: 8 }} />
        <div className="segtabs">
          <button className={modoEf === 'snapshot' ? 'on' : ''} onClick={() => setModo('snapshot')}>Snapshot</button>
          <button className={modoEf === 'mjpeg' ? 'on' : ''} onClick={() => setModo('mjpeg')}>MJPEG</button>
          <button className={modoEf === 'video' ? 'on' : ''} onClick={() => setModo('video')} disabled={!temVideo}
            title={temVideo ? 'Vídeo RTSP' : 'Esta câmera não tem URL RTSP cadastrada (Câmeras → editar)'}>Vídeo</button>
        </div>
        {modoEf === 'snapshot' && (
          <select className="btn" value={fps} onChange={(e) => setFps(Number(e.target.value))} title="Quadros por segundo">
            {[1, 2, 4, 8].map((f) => <option key={f} value={f}>{f} fps</option>)}
          </select>
        )}
        {cam?.rtsp_url && (gAtiva
          ? <button className="btn rec on" disabled={gravBusy} onClick={() => pararGrav(cam)} title="Parar e salvar a gravação"><Icon n="stop" />Parar · {gTempo}</button>
          : <button className="btn rec" disabled={gravBusy} onClick={() => iniciarGrav(cam)} title="Grava o vídeo desta câmera no servidor até você clicar em Parar"><Icon n="rec" />Gravar vídeo</button>)}
      </Head>
      {podeTriar && ag.eu && (
        <div className={`tri-faixa ${ag.eu.atual ? 'tem' : ''}`}>
          <b><Icon n="inbox" />Triagem ao vivo</b>
          <div className="segtabs">
            <button className={ag.eu.modo === 'disponivel' ? 'on' : ''} onClick={() => ag.modo('disponivel')}><Icon n="check" />Disponível</button>
            <button className={ag.eu.modo === 'pausa' ? 'on warn' : ''} onClick={() => ag.modo('pausa')}><Icon n="pause" />Pausa</button>
          </div>
          {ag.eu.modo && <span className={`badge ${(STATUS_AGENTE[ag.eu.status] || STATUS_AGENTE.offline)[0]} tri-st`}><i />{(STATUS_AGENTE[ag.eu.status] || STATUS_AGENTE.offline)[1]}</span>}
          <span className="muted">{ag.eu.atual ? <>Você tem o registro <b>#{ag.eu.atual}</b> para decidir.</>
            : ag.eu.modo === 'disponivel' ? `Aguardando: a próxima infração abre aqui por cima do vídeo${triagem?.fila ? ` (${triagem.fila} na fila)` : ''}.`
              : ag.eu.modo === 'pausa' ? 'Em pausa: você não recebe infrações.' : 'Fique Disponível para receber as infrações enquanto acompanha as câmeras.'}</span>
          <span className="sp" />
          {ag.eu.atual && triMin && <button className="btn sm pri" onClick={() => setTriMin(false)}><Icon n="eye" />Abrir #{ag.eu.atual}</button>}
        </div>
      )}
      {!cams.length ? <div className="panel empty">Nenhuma câmera ativa. Cadastre em Câmeras.</div> : (
        <div className="live-grid">
          <div className="viewer">
            <div className="video">
              {modoEf === 'video' ? <LiveVideo cam={cam} /> : <LiveImage cam={cam} modo={modoEf} fps={fps} />}
              <div className="ov tl"><span className={`live-dot ${st?.estado === 'online' ? '' : 'off'}`}><i />AO VIVO</span><span className="chip">{cam?.codigo} · {cam?.nome}</span>{cam && <span className={`chip tp tp-${tipoCam(cam).k}`}>{tipoCam(cam).n}</span>}{gAtiva && <span className="chip rec-chip"><i />REC {gTempo}</span>}</div>
              <div className="ov tr"><span className="chip mono">{now.toLocaleString('pt-BR').replace(',', '')}</span></div>
              <div className="ov br"><span className="chip">Eventos: {st?.estado || '—'}{st?.erro ? ` · ${st.erro}` : ''}</span></div>
            </div>
            <div className="thumbs">
              {cams.map((c) => {
                const s = status[c.id]?.estado;
                const tp = tipoCam(c);
                return (
                  <button key={c.id} className={`thumb ${c.id === sel ? 'on' : ''}`} onClick={() => setSel(c.id)} title={`${c.nome} · eventos: ${s || '—'}`}
                    style={{ backgroundImage: `url(${media(`/api/cameras/${c.id}/snapshot`)}&th=${Math.floor(Date.now() / 30000)})` }}>
                    <span className={`s ${s === 'online' ? '' : s === 'conectando' ? 'warn' : 'bad'}`} /><span className="n">{c.codigo}<i className={`tp tp-${tp.k}`}>{tp.n}</i></span>
                  </button>
                );
              })}
              {satCams.map((c) => <SatThumb key={c.id} c={c} st={status[c.id]?.estado} onClick={() => { localStorage.setItem('sv_sat_cam', c.id); nav('/trafego'); }} />)}
            </div>
          </div>
          <div className="panel feed">
            <div className="panel-h" style={{ position: 'relative' }}>Últimas detecções
              <span className="r"><button className="btn sm" data-filtro onClick={() => setShowFiltro(!showFiltro)} title="Escolher quais analíticos aparecem">
                Analíticos{hidden.size ? ` · ${hidden.size} oculto${hidden.size > 1 ? 's' : ''}` : ''}<Icon n="down" style={{ width: 12, height: 12 }} /></button></span>
              {showFiltro && <FiltroAnaliticos ans={ans} hidden={hidden} setHidden={setHidden} onGravar={gravar} admin={pode('analiticos', 'agir')} onClose={() => setShowFiltro(false)} />}
            </div>
            <div className="list">
              {!captura && <div className="empty" style={{ padding: 16, borderBottom: '1px solid var(--line)' }}>Captura pausada: o ao vivo continua, mas nenhum evento novo é gravado.</div>}
              {!visivel.length && captura && <div className="empty">Aguardando detecções{hidden.size ? ' (alguns analíticos estão ocultos)' : ' da câmera'}…</div>}
              {visivel.map((e) => (
                <button key={e.id} className={`fi ${newIds.has(e.id) ? 'new' : ''}`} onClick={() => setOpen(e.id)}>
                  <div className="im" style={{ backgroundImage: thumbOf(e) ? `url(${media(thumbOf(e))})` : 'none' }} />
                  <div className="t">
                    <AnBadge chave={e.chave} nome={e.analitico_nome} grupo={e.analitico_grupo} />
                    <div className="pl-row"><Plate p={e.placa} />{e.velocidade != null && <small>{e.velocidade} km/h</small>}</div>
                    <small>{e.camera_codigo} · {fmtT(e.ocorrido_em)}</small>
                    {e.status_validacao === 'validado'
                      ? <span className="vmini ok"><Icon n="check" />{e.validado_por_usuario}</span>
                      : triagem?.regras?.ativa !== false && e.triagem && e.triagem !== 'na' ? <span className="vmini">{(TRI[e.triagem] || TRI.na)[1]}{e.triagem_usuario ? ` · ${e.triagem_usuario}` : ''}</span>
                        : <span className="vmini">Aguardando validação</span>}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {open && !(podeTriar && ag.eu?.atual && !triMin) && <EventModal id={open} ids={visivel.map((x) => x.id)} onClose={() => setOpen(null)}
        onChange={(ev) => setFeed((f) => f.map((x) => (x.id === ev.id ? ev : x)))} />}
      {podeTriar && ag.eu?.atual && !triMin && (
        <EventModal id={ag.eu.atual} onClose={() => setTriMin(true)} acoes={(
          <AcoesTriagem ocupado={ag.ocupado || triDescartar}
            titulo={<>Infração para você decidir <Cronometro key={ag.eu.atual} s={ag.eu.atual_s} prefixo="há " /></>}
            sub="Fechar (Esc) só esconde: o registro continua com você até decidir."
            acoes={acoesAgente({ decidir: ag.decidir, setDescartar: setTriDescartar })} />
        )} />
      )}
      {triDescartar && ag.eu?.atual && <DescarteDialog onClose={() => setTriDescartar(false)} onOk={async (d) => { await ag.decidir('descartar', d, true); setTriDescartar(false); }} />}
    </>
  );
}

/** Miniatura da câmera SAT: não tem imagem, mostra o tráfego agora e abre a tela Tráfego. */
function SatThumb({ c, st, onClick }) {
  const [a, setA] = useState(null);
  useEffect(() => {
    const busca = () => api('/sat/cameras').then((r) => setA(r.cameras.find((x) => x.id === c.id)?.agora || null)).catch(() => {});
    busca();
    const iv = setInterval(busca, 30000);
    return () => clearInterval(iv);
  }, [c.id]);
  return (
    <button className="thumb thumb-sat" onClick={onClick} title={`${c.nome} · abrir Tráfego (SAT)`}>
      <span className={`s ${st === 'online' ? '' : st === 'aguardando envio' || st === 'sem envios recentes' ? 'warn' : 'bad'}`} />
      <span className="ts-ns" style={{ '--ns': NS_COR[a?.nivel] || '#6D757E' }}>{a?.nivel || '—'}</span>
      <span className="ts-k"><b>{a ? a.fluxo_h.toLocaleString('pt-BR') : '—'}</b> veíc./h<br /><b>{a?.vel ?? '—'}</b> km/h{a?.colados2 != null && <> · {a.colados2}% colados</>}</span>
      <span className="n">{c.codigo}<i className="tp tp-sat">SAT</i></span>
    </button>
  );
}
