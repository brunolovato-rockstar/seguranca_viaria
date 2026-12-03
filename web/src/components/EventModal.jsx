// Pop-up do registro: analítico em destaque, validação com assinatura, correção de placa,
// histórico e navegação ← → entre os registros da lista de onde foi aberto.
import { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, media } from '../api.js';
import { bus, useApp } from '../App.jsx';
import ImageZoom, { ZoomBox } from './ImageZoom.jsx';
import { AN_ICON, Icon, Plate, PrfBadge, fmtD, fmtDT, fmtT, groupOf } from '../ui.jsx';

const PLACA_RX = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/;
const MOTIVOS = ['Leitura OCR incorreta', 'Placa não lida pela câmera', 'Caractere ilegível', 'Outro'];

const fmtVel = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 }));
const fmtTempo = (s) => { const m = Math.floor(s / 60), r = Math.round(s % 60); return m ? `${m} min ${String(r).padStart(2, '0')} s` : `${r} s`; };
const lerDados = (ev) => { try { return typeof ev?.dados === 'string' ? JSON.parse(ev.dados) : (ev?.dados || {}); } catch { return {}; } };

export default function EventModal({ id, ids = [], onClose, onChange }) {
  const { user, toast } = useApp();
  const nav = useNavigate();
  const [cur, setCur] = useState(id);
  const [ev, setEv] = useState(null);
  const [just, setJust] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [edit, setEdit] = useState(null); // { placa, motivo, erro }
  const [zoom, setZoom] = useState(null); // índice da foto aberta no visualizador
  const [verVideo, setVerVideo] = useState(false);

  const load = useCallback(() => api(`/eventos/${cur}`).then(setEv).catch((e) => toast(e.message, 'bad')), [cur, toast]);
  useEffect(() => { setEv(null); setEdit(null); setZoom(null); load(); }, [load]);
  // o clipe fica pronto alguns segundos depois da infração: atualiza quando chegar
  useEffect(() => {
    const on = (e) => { if (e.detail?.evento_id === cur) load(); };
    bus.addEventListener('clipe', on);
    return () => bus.removeEventListener('clipe', on);
  }, [cur, load]);

  const pos = ids.indexOf(cur);
  const prev = pos > 0 ? ids[pos - 1] : null;
  const next = pos >= 0 && pos < ids.length - 1 ? ids[pos + 1] : null;

  const validar = useCallback(async () => {
    if (!ev || ev.status_validacao === 'validado') return;
    try {
      const r = await api(`/eventos/${ev.id}/validar`, { method: 'POST' });
      setEv(r);
      setJust(true);
      setTimeout(() => setJust(false), 1500);
      toast(`Registro #${r.id} validado por ${user.usuario}.`);
      onChange?.(r);
    } catch (e) { toast(e.message, 'bad'); }
  }, [ev, toast, user, onChange]);

  const salvarPlaca = async () => {
    const placa = edit.placa.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!PLACA_RX.test(placa)) { setEdit({ ...edit, erro: 'Formato inválido. Use ABC1D23 ou ABC1234.' }); return; }
    try {
      const r = await api(`/eventos/${ev.id}/placa`, { method: 'POST', body: { placa, motivo: edit.motivo } });
      setEv(r); setEdit(null); setShowLog(true);
      toast(`Placa do registro #${r.id} corrigida para ${placa}.`);
      onChange?.(r);
    } catch (e) { setEdit({ ...edit, erro: e.message }); }
  };

  const g = groupOf(ev?.analitico_grupo);
  const imgEvento = ev?.imagens.find((i) => i.tipo === 'evento' || i.tipo === 'composta') || ev?.imagens[0];
  const imgOutra = ev?.imagens.find((i) => i !== imgEvento);
  const bbox = ev?.bbox && Array.isArray(ev.bbox) ? ev.bbox.map(Number) : null;
  const bboxStyle = bbox && bbox[2] > bbox[0] ? { left: `${bbox[0] / 81.92}%`, top: `${bbox[1] / 81.92}%`, width: `${(bbox[2] - bbox[0]) / 81.92}%`, height: `${(bbox[3] - bbox[1]) / 81.92}%` } : null;
  const lblEvento = imgEvento?.tipo === 'outro' ? 'Snapshot na hora do evento' : 'Imagem do evento';
  const lblOutra = imgOutra?.tipo === 'placa' ? 'Recorte da placa' : 'Imagem complementar';
  const dados = lerDados(ev);
  const vm = ev?.chave === 'vel_media' ? dados.vel_media : null; // infração de velocidade média: entrada + saída
  const provaDe = dados.prova_de || null;                         // passagem usada como prova de uma infração
  const fotos = vm ? [
    vm.entrada.imagens[0] && { src: media(vm.entrada.imagens[0]), label: `Entrada (A) · ${vm.entrada.camera_codigo} · ${fmtT(vm.entrada.em)}` },
    vm.saida.imagens[0] && { src: media(vm.saida.imagens[0]), label: `Saída (B) · ${vm.saida.camera_codigo} · ${fmtT(vm.saida.em)}` },
  ].filter(Boolean) : [
    imgEvento && { src: media(imgEvento.url), label: lblEvento, bbox: bboxStyle && { ...bboxStyle, borderColor: g.c } },
    imgOutra && { src: media(imgOutra.url), label: lblOutra },
  ].filter(Boolean);

  useEffect(() => {
    const k = (e) => {
      if (zoom != null || e.target.closest('input,select,textarea')) return;
      if (e.key === 'z' || e.key === 'Z') { if (imgEvento || imgOutra) setZoom(0); return; }
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && prev) setCur(prev);
      if (e.key === 'ArrowRight' && next) setCur(next);
      if (e.key === 'v' || e.key === 'V') validar();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [prev, next, validar, onClose, zoom, imgEvento, imgOutra]);

  const corrigida = !!ev?.placa_ocr;
  const importado = (() => { try { const d = typeof ev?.dados === 'string' ? JSON.parse(ev.dados) : ev?.dados; return d?.importado || null; } catch { return null; } })();
  const ultimaCorr = ev?.log?.find((l) => l.acao === 'Placa corrigida');

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mwrap">
        <button className="navarrow l" disabled={!prev} onClick={() => setCur(prev)} title="Anterior (←)"><Icon n="chevL" /></button>
        <button className="navarrow r" disabled={!next} onClick={() => setCur(next)} title="Próximo (→)"><Icon n="chevR" /></button>
        <div className="modal">
          {!ev ? <div className="empty">Carregando…</div> : (
            <>
              <div className="dt-head" style={{ '--gc': g.c, '--gbg': g.bg }}>
                <div className="dt-ic"><Icon n={AN_ICON[ev.chave]} /></div>
                <div className="dt-tt"><small>{g.n}</small><h2>{ev.analitico_nome || ev.codigo_origem}</h2><p>{vm ? <>Calculado no servidor · trecho {vm.trecho_nome}</> : <>{ev.origem === 'itscam' ? 'Leitura de placa' : <>Código da câmera: <span className="mono">{ev.codigo_origem}</span></>} · origem {ev.origem === 'itscam' ? 'ITSCAM (Cliente REST)' : ev.origem === 'itsapi' ? 'push da câmera' : 'API HTTP'}</>}{importado && <> · <span className="tag-imp">importado do teste (#{importado.id})</span></>}</p></div>
                <div className="dt-r"><div><b>#{ev.id}</b>{fmtDT(ev.ocorrido_em)}{pos >= 0 && <div>{pos + 1} de {ids.length}</div>}</div><button className="btn icon" onClick={onClose} aria-label="Fechar">✕</button></div>
              </div>
              {ev.status_validacao === 'validado' ? (
                <div className={`vband ok ${just ? 'just' : ''}`}>
                  <span className="vbig"><Icon n="check" /></span>
                  <div><b>Validado por {ev.validado_por_nome}</b><small>Usuário <span className="mono">{ev.validado_por_usuario}</span> · validado em {fmtD(ev.validado_em)} às {fmtT(ev.validado_em)} · assinatura enviada junto ao registro para a PRF</small></div>
                </div>
              ) : (
                <div className="vband">
                  <div><b>Aguardando validação</b><small>Confira as imagens e valide para assinar o registro com o seu usuário ({user.usuario}).</small></div>
                  <button className="btn pri lg" onClick={validar}><Icon n="check" />Validar registro<kbd>V</kbd></button>
                </div>
              )}
              <div className="dt-chips">
                {vm ? <span>Câmeras <b>{vm.entrada.camera_codigo} → {vm.saida.camera_codigo}</b></span> : <span>Câmera <b>{ev.camera_codigo || '—'} · {ev.camera_nome || ''}</b></span>}
                {ev.camera_km && <span>Local <b>{ev.camera_rodovia} km {String(ev.camera_km).replace('.', ',')}</b></span>}
                <span>Faixa <b>{ev.faixa ?? '—'}</b></span>
                {ev.sentido && <span>Sentido <b>{ev.sentido}</b></span>}
                <span>Envio PRF <PrfBadge s={ev.status_prf} /></span>
              </div>
              {provaDe && (
                <div className="vm-prova"><Icon n="avgspeed" /><span>Esta passagem foi usada como prova da infração de <b>velocidade média #{provaDe}</b>.</span>
                  <button className="btn sm" onClick={() => setCur(provaDe)}>Abrir infração<Icon n="chevR" /></button></div>
              )}
              {ev.clipe_url && (
                <div className="dt-midia">
                  <button className={!verVideo ? 'on' : ''} onClick={() => setVerVideo(false)}><Icon n="records" />Fotos</button>
                  <button className={verVideo ? 'on' : ''} onClick={() => setVerVideo(true)}><Icon n="film" />Vídeo da infração</button>
                </div>
              )}
              {verVideo && ev.clipe_url ? <ClipeInfracao ev={ev} /> : vm ? (
                <>
                  <div className="vm-res">
                    <div className="vm-res-v"><small>Velocidade média</small><b>{fmtVel(vm.velocidade)}<i>km/h</i></b><span>limite {vm.limite_kmh} km/h · <em>+{fmtVel(vm.excesso_pct)}%</em></span></div>
                    <div><small>Trecho</small><b>{vm.trecho_nome}</b><span>{vm.rodovia || ''}</span></div>
                    <div><small>Distância</small><b>{(vm.distancia_m / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} km</b><span>entre A e B</span></div>
                    <div><small>Percurso</small><b>{fmtTempo(vm.tempo_s)}</b><span>{fmtT(vm.entrada.em)} → {fmtT(vm.saida.em)}</span></div>
                    <button className="btn" onClick={() => { onClose(); nav(`/mapa?trecho=${vm.trecho_id}&evento=${ev.id}`); }}><Icon n="map" />Ver no mapa</button>
                  </div>
                  {vm.aproximado && <div className="vm-aprox-band"><b>Pareamento aproximado:</b> a placa foi lida como <span className="mono">{vm.entrada.placa}</span> na entrada e <span className="mono">{vm.saida.placa}</span> na saída (1 caractere diferente). Confira as duas fotos antes de validar.</div>}
                  <div className="vm-pts">
                    {[['A', 'Entrada', vm.entrada, 0], ['B', 'Saída', vm.saida, 1]].map(([k, nome, p, i]) => (
                      <div key={k} className="vm-pt-col">
                        <div className="vm-pt-h"><span className="vm-pt">{k}</span><b>{nome}</b><span className="muted">{p.camera_codigo} · {fmtD(p.em)} {fmtT(p.em)}{p.faixa != null && ` · faixa ${p.faixa}`}</span>
                          <button className="btn sm" onClick={() => setCur(p.evento_id)} title="Abrir o registro LPR desta passagem">Registro #{p.evento_id}<Icon n="chevR" /></button></div>
                        {p.imagens[0] ? <ZoomBox src={media(p.imagens[0])} alt={nome} onFull={() => setZoom(i)} /> : <span className="noimg">Sem imagem</span>}
                        <div className="vm-pt-pl"><Plate p={p.placa} />{p.confianca != null && <span className="muted">{p.confianca}%</span>}</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
              <div className={`dt-imgs ${imgOutra ? '' : 'one'}`}>
                <div className="cap"><i>{lblEvento}</i>
                  {imgEvento ? (
                    <ZoomBox src={media(imgEvento.url)} alt={lblEvento} bbox={bboxStyle && { ...bboxStyle, borderColor: g.c }} onFull={() => setZoom(0)} />
                  ) : <span className="noimg">Sem imagem neste evento</span>}
                </div>
                {imgOutra && (
                  <div className="cap"><i>{lblOutra}</i>
                    <ZoomBox src={media(imgOutra.url)} alt={lblOutra} onFull={() => setZoom(imgEvento ? 1 : 0)} />
                  </div>
                )}
              </div>
              )}
              <div className="kv">
                <div>
                  {edit ? (
                    <>
                      <small>Corrigir placa</small>
                      <div className="pl-form">
                        <input autoFocus maxLength={8} value={edit.placa} placeholder="ABC1D23" onChange={(e) => setEdit({ ...edit, placa: e.target.value.toUpperCase(), erro: '' })} onKeyDown={(e) => { if (e.key === 'Enter') salvarPlaca(); if (e.key === 'Escape') { e.stopPropagation(); setEdit(null); } }} />
                        <select value={edit.motivo} onChange={(e) => setEdit({ ...edit, motivo: e.target.value })}>{MOTIVOS.map((m) => <option key={m}>{m}</option>)}</select>
                      </div>
                      <div className="pl-row" style={{ marginTop: 6 }}><button className="btn sm pri" onClick={salvarPlaca}>Salvar</button><button className="btn sm" onClick={() => setEdit(null)}>Cancelar</button><span className="pl-err">{edit.erro}</span></div>
                    </>
                  ) : (
                    <>
                      <small>Placa{corrigida && <span className="tag-ed">corrigida</span>}</small>
                      <div className="pl-row"><Plate p={ev.placa} lg />{ev.placa_confianca != null && !corrigida && <span className="muted" style={{ fontSize: 12 }}>{ev.placa_confianca}%</span>}
                        <button className="btn sm" onClick={() => setEdit({ placa: ev.placa || '', motivo: MOTIVOS[0], erro: '' })}><Icon n="edit" />{ev.placa ? 'Corrigir' : 'Informar'}</button>
                        {ev.placa && <button className="btn sm" onClick={() => { onClose(); nav(`/veiculo/${ev.placa}`); }} title="Todas as passagens e infrações desta placa"><Icon n="history" />Histórico da placa</button>}</div>
                      {corrigida && <div className="ocr">OCR: <s className="mono">{ev.placa_ocr === 'NAO_LIDA' ? 'não lida' : ev.placa_ocr}</s>{ultimaCorr && ` · por ${ultimaCorr.usuario_txt}`}</div>}
                    </>
                  )}
                </div>
                <div><small>Veículo</small><b>{ev.tipo_veiculo || '—'}</b></div>
                <div><small>Marca</small><b>{ev.marca || '—'}</b></div>
                <div><small>Cor</small><b>{ev.cor_veiculo || '—'}</b></div>
                <div><small>{vm ? 'Velocidade média' : 'Velocidade'}</small><b>{vm ? `${fmtVel(vm.velocidade)} km/h` : ev.velocidade != null ? `${ev.velocidade} km/h` : '—'}</b></div>
              </div>
              <div className="dt-log">
                <button className="dt-log-h" onClick={() => setShowLog(!showLog)}><Icon n="history" />Histórico de alterações<span className="cnt">{ev.log?.length || 0}</span><Icon n="down" style={{ marginLeft: 'auto', transform: showLog ? 'rotate(180deg)' : 'none' }} /></button>
                {showLog && (
                  <ol className="tl">
                    {ev.log.map((l, i) => (
                      <li key={i} className={l.usuario_txt === 'sistema' ? 'sys' : ''}>
                        <span className="t">{fmtDT(l.criado_em)}</span><span className="u">{l.usuario_txt === 'sistema' ? 'Sistema' : l.usuario_txt}</span>
                        <span className="a">{l.acao}</span><span className="d">{l.detalhe}{l.motivo && <i> · {l.motivo}</i>}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
              <div className="mf"><span className="sp">Use ← → para navegar · roda do mouse amplia a foto · Z tela cheia{ev.status_validacao !== 'validado' && ' · V para validar'}</span><button className="btn" onClick={onClose}>Fechar</button></div>
            </>
          )}
        </div>
      </div>
      {zoom != null && fotos.length > 0 && <ImageZoom imagens={fotos} start={Math.min(zoom, fotos.length - 1)} onClose={() => setZoom(null)} />}
    </div>
  );
}

/** Clipe de vídeo gerado automaticamente em volta do momento da infração. */
function ClipeInfracao({ ev }) {
  const v = useRef(null);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const off = Number(ev.clipe_offset_s || 0);
  const perto = t >= off - 0.5 && t <= off + 2.5;
  const irMomento = () => { if (v.current) { v.current.currentTime = Math.max(0, off - 2); v.current.play().catch(() => {}); } };
  return (
    <div className="dt-clipe">
      <div className="dt-clipe-v">
        <video ref={v} src={media(ev.clipe_url)} controls autoPlay muted playsInline
          onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setDur(e.currentTarget.duration || 0)} />
        {perto && <span className="dt-clipe-chip">Momento da infração</span>}
      </div>
      <div className="dt-clipe-b">
        <div className="dt-clipe-tl" title="Clique para ir ao momento da infração" onClick={irMomento}>
          {dur > 0 && <i className="pos" style={{ left: `${Math.min(100, (t / dur) * 100)}%` }} />}
          {dur > 0 && <i className="mk" style={{ left: `${Math.min(100, (off / dur) * 100)}%` }} />}
        </div>
        <button className="btn sm" onClick={irMomento}><Icon n="live" />Ir à infração ({String(off.toFixed(1)).replace('.', ',')} s)</button>
        <a className="btn sm" href={media(ev.clipe_url)} download={`infracao_${ev.id}.mp4`}><Icon n="download" />Baixar</a>
      </div>
    </div>
  );
}
