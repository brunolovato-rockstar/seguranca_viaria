// Pop-up do registro: analítico em destaque, validação com assinatura, correção de placa,
// histórico e navegação ← → entre os registros da lista de onde foi aberto.
import { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, media } from '../api.js';
import { bus, useApp } from '../App.jsx';
import ImageZoom, { ZoomBox, useZoom } from './ImageZoom.jsx';
import { AN_ICON, Icon, Plate, PrfBadge, TriBadge, fmtD, fmtDT, fmtT, groupOf } from '../ui.jsx';
import { ConferenciaVeiculo, PrazoChip } from './Triagem.jsx';
import Enquadramento from './Enquadramento.jsx';

const PLACA_RX = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/;
const MOTIVOS = ['Leitura OCR incorreta', 'Placa não lida pela câmera', 'Caractere ilegível', 'Outro'];

const fmtVel = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 }));
const fmtTempo = (s) => { const m = Math.floor(s / 60), r = Math.round(s % 60); return m ? `${m} min ${String(r).padStart(2, '0')} s` : `${r} s`; };
const lerDados = (ev) => { try { return typeof ev?.dados === 'string' ? JSON.parse(ev.dados) : (ev?.dados || {}); } catch { return {}; } };

/**
 * embutido: mostra o registro dentro de uma tela (Triagem ao vivo, Passivo, Revisão), sem a janela por cima.
 * acoes: faixa de decisão no lugar da faixa de validação (botões da triagem).
 */
export default function EventModal({ id, ids = [], onClose, onChange, embutido = false, acoes = null, cheia: cheiaProp = false }) {
  const { user, toast, pode, triagem } = useApp();
  // pop-up: mesmo layout da tela cheia da triagem (foto à esquerda, dados à direita), na altura da janela e sem rolagem
  const cheia = cheiaProp || !embutido;
  const colMidia = useRef(null);
  const triagemAtiva = triagem ? triagem.regras?.ativa !== false : true;
  const nav = useNavigate();
  const [cur, setCur] = useState(id);
  const [ev, setEv] = useState(null);
  const [just, setJust] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [edit, setEdit] = useState(null); // { placa, motivo, erro }
  const [zoom, setZoom] = useState(null); // índice da foto aberta no visualizador
  const [verVideo, setVerVideo] = useState(false);
  const [enqRes, setEnqRes] = useState(null); // resumo do enquadramento para o cabeçalho
  const [quadro, setQuadro] = useState(null); // quadro do vídeo aberto em tela cheia
  const clipe = useRef(null);                  // controles do vídeo (play, quadro a quadro, capturar)

  useEffect(() => { setCur(id); }, [id]);
  const load = useCallback(() => api(`/eventos/${cur}`).then(setEv).catch((e) => toast(e.message, 'bad')), [cur, toast]);
  useEffect(() => { setEv(null); setEdit(null); setZoom(null); setQuadro(null); setVerVideo(false); setEnqRes(null); load(); }, [load]);
  // o clipe fica pronto alguns segundos depois da infração: atualiza quando chegar
  useEffect(() => {
    const on = (e) => { if (e.detail?.evento_id === cur) load(); };
    bus.addEventListener('clipe', on);
    return () => bus.removeEventListener('clipe', on);
  }, [cur, load]);

  // vídeo da infração: fica pronto uns 20 s depois; até lá (ou se não sair) a aba mostra a situação
  const logClipe = ev?.log?.find((l) => l.acao === 'Clipe de vídeo gravado' || l.acao === 'Sem clipe de vídeo');
  const semClipe = !ev?.clipe_url && logClipe?.acao === 'Sem clipe de vídeo' ? logClipe.detalhe : null;
  const gerandoClipe = !!ev && !ev.clipe_url && !logClipe && !!ev.analitico_infracao && ev.camera_id && triagem?.regras?.clipes !== false
    && Date.now() - new Date(ev.recebido_em).getTime() < 10 * 60000;
  useEffect(() => { // garante a atualização mesmo se o aviso do WebSocket se perder
    if (!gerandoClipe) return undefined;
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [gerandoClipe, load]);

  // no pop-up, a altura máxima da foto e do vídeo é o que sobra na coluna depois da barra de mídia
  const temEv = !!ev;
  useEffect(() => {
    const col = colMidia.current;
    if (embutido || !col) return undefined;
    const medir = () => { const bar = col.querySelector(':scope > .dt-midia'); col.style.setProperty('--tri-img-h', `${col.clientHeight - (bar?.offsetHeight || 0) - 2}px`); };
    medir();
    const ro = new ResizeObserver(medir); ro.observe(col);
    return () => ro.disconnect();
  }, [embutido, temEv]);


  const pos = ids.indexOf(cur);
  const prev = pos > 0 ? ids[pos - 1] : null;
  const next = pos >= 0 && pos < ids.length - 1 ? ids[pos + 1] : null;

  const reabrir = async () => {
    try {
      await api(`/triagem/${ev.id}/reabrir`, { method: 'POST', body: {} });
      toast(`Registro #${ev.id} reaberto: voltou para o passivo.`);
      load(); onChange?.(ev);
    } catch (e) { toast(e.message, 'bad'); }
  };
  // placa e marca do vídeo: quem tem Registros "agir" ou quem está com o registro na triagem
  const preso = !!ev && (ev.triagem === 'analise' || ev.triagem === 'revisao') && !!ev.triagem_usuario_id;
  const comOutro = preso && ev.triagem_usuario_id !== user.id;
  const comigo = preso && ev.triagem_usuario_id === user.id;
  // com outra pessoa na triagem, o pop-up fica só para olhar (placa e áreas ocultadas são de quem está triando)
  const podeAlterar = (pode('registros', 'agir') && !comOutro) || comigo;
  // velocidade média na tela cheia: a altura da foto A/B é a da caixa preta (que ocupa o que sobra na coluna)
  const ehVm = ev?.chave === 'vel_media';
  useEffect(() => {
    const col = colMidia.current;
    if (!cheia || !ehVm || !col) return undefined;
    const zb = col.querySelector('.vm-pt-col .zbox');
    if (!zb) return undefined;
    const medir = () => col.style.setProperty('--vm-img-h', `${zb.clientHeight}px`);
    medir();
    const ro = new ResizeObserver(medir); ro.observe(zb);
    return () => ro.disconnect();
  }, [cheia, ehVm, temEv, cur]);

  // atalho para a triagem: abre este registro direto no Passivo (1ª etapa) ou na Revisão (2ª etapa).
  // Se outra pessoa está com ele, o pop-up ganha uma borda âmbar e a faixa diz quem é (sem botão até ela soltar).
  const triarEm = embutido || !ev || !triagemAtiva ? null
    : comigo ? (ev.triagem === 'revisao' ? 'revisao' : ev.triagem_origem === 'aovivo' ? 'ao-vivo' : 'passivo')
      : ev.triagem === 'pendente' && pode('triagem_passivo', 'agir') ? 'passivo'
        : ev.triagem === 'validado' && pode('triagem_revisao', 'agir') && ev.validado_por !== user.id ? 'revisao' : null;
  const triar = useCallback(() => {
    if (!triarEm) return;
    onClose();
    nav(triarEm === 'ao-vivo' ? '/triagem/ao-vivo' : `/triagem/${triarEm}?triar=${ev.id}`);
  }, [triarEm, ev, onClose, nav]);
  // a situação na triagem muda com o trabalho dos outros: atualiza o pop-up a cada aviso (agrupado)
  const vivo = !embutido && !!ev && ev.triagem && !['na', 'aprovado', 'descartado'].includes(ev.triagem);
  useEffect(() => {
    if (!vivo) return undefined;
    let t = null;
    const on = () => { clearTimeout(t); t = setTimeout(load, 700); };
    bus.addEventListener('triagem', on);
    return () => { bus.removeEventListener('triagem', on); clearTimeout(t); };
  }, [vivo, load]);

  // ajuste da imagem (brilho, contraste…): só na tela, um por foto (posição 0 = foto do evento ou entrada A,
  // 1 = outra foto ou saída B: uma pode ser de dia e a outra de noite). Fica guardado no navegador para os próximos registros.
  const [ajustes, setAjustesSt] = useState(lerAjustes);
  const [alvo, setAlvo] = useState(0); // foto que o painel está ajustando
  const setAjuste = (a, k = alvo) => setAjustesSt((l) => { const n = [...l]; n[k] = a; try { localStorage.setItem('sv_img_ajustes', JSON.stringify(n)); } catch { /* ok */ } return n; });
  const filtros = [filtroDe(ajustes[0]), filtroDe(ajustes[1])];
  const [ajAberto, setAjAbertoSt] = useState(() => { try { return localStorage.getItem('sv_img_ajuste_aberto') === '1'; } catch { return false; } });
  const setAjAberto = (v) => { setAjAbertoSt(v); try { localStorage.setItem('sv_img_ajuste_aberto', v ? '1' : '0'); } catch { /* ok */ } };
  // áreas ocultadas (motorista, passageiros): o original não muda; a PRF recebe borrado se a regra estiver ligada
  const [desenhar, setDesenhar] = useState(false);
  useEffect(() => { setDesenhar(false); }, [cur]);
  const nTarjas = (ev?.imagens || []).reduce((n, i) => n + (i.tarjas?.length || 0), 0);
  const mudarTarjas = async (img, lista) => {
    setEv((e) => ({ ...e, imagens: e.imagens.map((i) => (i.id === img.id ? { ...i, tarjas: lista } : i)) }));
    try { setEv(await api(`/eventos/${ev.id}/imagens/${img.id}/tarjas`, { method: 'PUT', body: { tarjas: lista } })); } catch (e) { toast(e.message, 'bad'); load(); }
  };

  const validar = useCallback(async () => {
    if (!ev || ev.status_validacao === 'validado' || triagemAtiva || !pode('registros', 'agir')) return;
    try {
      const r = await api(`/eventos/${ev.id}/validar`, { method: 'POST' });
      setEv(r);
      setJust(true);
      setTimeout(() => setJust(false), 1500);
      toast(`Registro #${r.id} validado por ${user.usuario}.`);
      onChange?.(r);
    } catch (e) { toast(e.message, 'bad'); }
  }, [ev, toast, user, onChange, triagemAtiva, pode]);

  // corrige a marca da infração no vídeo; a câmera aprende o ajuste para os próximos clipes
  const marcarClipe = useCallback(async (s) => {
    try {
      const r = await api(`/eventos/${ev.id}/clipe-marca`, { method: 'POST', body: { offset_s: s } });
      const { clipe_ajuste_camera_s: aj, codigo_camera: cod, ...novo } = r;
      setEv(novo);
      const f = (n) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      toast(`Marca da infração em ${f(s)} s.${cod ? ` Próximos clipes da ${cod} com ajuste de ${aj > 0 ? '+' : ''}${f(aj)} s.` : ''}`);
      onChange?.(novo);
    } catch (e) { toast(e.message, 'bad'); }
  }, [ev, toast, onChange]);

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
  // velocidade média: a infração guarda cópias das fotos de A e B (é o que vai para a PRF); as áreas ocultadas ficam nelas
  const vmImgs = vm ? [vm.entrada, vm.saida].map((p) => (p.imagens[0] && ev.imagens.find((i) => i.url === p.imagens[0])) || null) : [];
  const fotos = vm ? [
    vm.entrada.imagens[0] && { filtro: filtros[0], tarjas: vmImgs[0]?.tarjas, src: media(vm.entrada.imagens[0]), label: `Entrada (A) · ${vm.entrada.camera_codigo} · ${fmtT(vm.entrada.em)}` },
    vm.saida.imagens[0] && { filtro: filtros[1], tarjas: vmImgs[1]?.tarjas, src: media(vm.saida.imagens[0]), label: `Saída (B) · ${vm.saida.camera_codigo} · ${fmtT(vm.saida.em)}` },
  ].filter(Boolean) : [
    imgEvento && { src: media(imgEvento.url), label: lblEvento, bbox: bboxStyle && { ...bboxStyle, borderColor: g.c }, filtro: filtros[0], tarjas: imgEvento.tarjas },
    imgOutra && { src: media(imgOutra.url), label: lblOutra, filtro: filtros[1], tarjas: imgOutra.tarjas },
  ].filter(Boolean);
  // fotos que o painel de ajuste pode escolher (com uma foto só, não aparece a escolha)
  const alvos = vm ? (vm.entrada.imagens[0] && vm.saida.imagens[0] ? ['A · Entrada', 'B · Saída'] : null) : imgOutra ? ['Foto do evento', imgOutra.tipo === 'placa' ? 'Recorte da placa' : 'Complementar'] : null;
  const alvoEf = alvos ? alvo : 0;
  const podeOcultar = podeAlterar && !(verVideo && ev?.clipe_url) && (!vm || vmImgs.some(Boolean));
  // clicar numa foto com o painel aberto escolhe essa foto para o ajuste
  const marcarAlvo = (k) => (ajAberto && alvos ? { onMouseDownCapture: () => setAlvo(k), 'data-alvo': alvoEf === k ? '1' : '0' } : {});

  useEffect(() => {
    const k = (e) => {
      if (zoom != null || quadro != null || e.target.closest('input,select,textarea')) return;
      const vid = verVideo && ev?.clipe_url ? clipe.current : null;
      if (vid) {
        if (e.key === ' ') { e.preventDefault(); vid.alternar(); return; }
        if (e.key === ',') { vid.passo(-1); return; }
        if (e.key === '.') { vid.passo(1); return; }
        if (e.key === 'z' || e.key === 'Z') { vid.capturar(); return; }
        if (e.key === 'm' || e.key === 'M') { vid.marcar(); return; }
      }
      if (e.key === 'z' || e.key === 'Z') { if (imgEvento || imgOutra) setZoom(0); return; }
      if ((e.key === 'o' || e.key === 'O') && podeAlterar && (!vm || vmImgs.some(Boolean))) { setVerVideo(false); setDesenhar((x) => !x); return; }
      if (embutido) return; // na triagem, as outras teclas são das decisões (AcoesTriagem)
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && prev) setCur(prev);
      if (e.key === 'ArrowRight' && next) setCur(next);
      if (e.key === 'v' || e.key === 'V') validar();
      if (e.key === 't' || e.key === 'T') triar();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [prev, next, validar, triar, onClose, zoom, quadro, verVideo, ev, imgEvento, imgOutra, embutido, podeAlterar, vm, vmImgs]);

  const corrigida = !!ev?.placa_ocr;
  const importado = (() => { try { const d = typeof ev?.dados === 'string' ? JSON.parse(ev.dados) : ev?.dados; return d?.importado || null; } catch { return null; } })();
  const ultimaCorr = ev?.log?.find((l) => l.acao === 'Placa corrigida');

  const corpo = (
        <div className={`modal ${embutido ? 'embutido' : ''} ${cheia ? 'cheia' : ''} ${comOutro && !embutido ? 'ocupado' : ''}`}>
          <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true"><filter id="sv-nitidez"><feConvolveMatrix order="3" kernelMatrix="0 -1 0 -1 5 -1 0 -1 0" preserveAlpha="true" /></filter></svg>
          {!ev ? <div className="empty">Carregando…</div> : (
            <>
              <div className="dt-head" style={{ '--gc': g.c, '--gbg': g.bg }}>
                <div className="dt-ic"><Icon n={AN_ICON[ev.chave]} /></div>
                <div className="dt-tt"><small>{g.n}</small><h2>{ev.analitico_nome || ev.codigo_origem}</h2>
                  {enqRes && (enqRes.itens.length > 0 || enqRes.passagem > 0 || enqRes.juntado_a || (enqRes.edit && !enqRes.itens.length)) && (
                    <div className="dt-enq" onClick={() => document.querySelector('.enq')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })} title="Enquadramento (clique para ir ao quadro)">
                      <Icon n="lei" />
                      {enqRes.itens.map((x) => <span key={x.id} className={`dt-enq-c g-${x.gravidade || 'na'}`}>{x.codigo ? `${x.codigo} · ` : ''}{x.artigo.replace('parágrafo único', 'p. único')}</span>)}
                      {!enqRes.itens.length && !enqRes.juntado_a && <span className="dt-enq-c vazio">sem enquadramento</span>}
                      {enqRes.juntados > 0 && <span className="dt-enq-j">+{enqRes.juntados} juntado{enqRes.juntados > 1 ? 's' : ''}</span>}
                      {enqRes.passagem > 0 && <span className="dt-enq-p"><Icon n="juntar" />{enqRes.passagem} na mesma passagem</span>}
                      {enqRes.juntado_a && <span className="dt-enq-p">juntado ao #{enqRes.juntado_a}</span>}
                    </div>
                  )}<p>{vm ? <>Calculado no servidor · trecho {vm.trecho_nome}</> : <>{ev.origem === 'itscam' ? 'Leitura de placa' : <>Código da câmera: <span className="mono">{ev.codigo_origem}</span></>} · origem {ev.origem === 'itscam' ? 'ITSCAM (Cliente REST)' : ev.origem === 'itsapi' ? 'push da câmera' : 'API HTTP'}</>}{importado && <> · <span className="tag-imp">importado do teste (#{importado.id})</span></>}</p></div>
                <div className="dt-r"><div><b>#{ev.id}</b>{fmtDT(ev.ocorrido_em)}{pos >= 0 && !embutido && <div>{pos + 1} de {ids.length}</div>}
                  {ev.analitico_infracao && triagemAtiva && ev.triagem !== 'aprovado' && ev.triagem !== 'descartado' && <div style={{ marginTop: 4 }}><PrazoChip ocorrido={ev.ocorrido_em} /></div>}</div>
                  {!embutido && <button className="btn icon" onClick={onClose} aria-label="Fechar">✕</button>}</div>
              </div>
              {acoes || (triagemAtiva && ev.triagem && ev.triagem !== 'na' ? <FaixaTriagem ev={ev} podeReabrir={pode('triagem_reabrir', 'agir')} onReabrir={reabrir} triarEm={triarEm} onTriar={triar} comOutro={comOutro && !embutido} comigo={comigo} /> : ev.status_validacao === 'validado' ? (
                <div className={`vband ok ${just ? 'just' : ''}`}>
                  <span className="vbig"><Icon n="check" /></span>
                  <div><b>Validado por {ev.validado_por_nome}</b><small>Usuário <span className="mono">{ev.validado_por_usuario}</span> · validado em {fmtD(ev.validado_em)} às {fmtT(ev.validado_em)} · assinatura enviada junto ao registro para a PRF</small></div>
                </div>
              ) : (
                <div className="vband">
                  <div><b>Aguardando validação</b><small>Confira as imagens e valide para assinar o registro com o seu usuário ({user.usuario}).</small></div>
                  {pode('registros', 'agir') && ev.analitico_infracao ? <button className="btn pri lg" onClick={validar}><Icon n="check" />Validar registro<kbd>V</kbd></button> : null}
                </div>
              ))}
              {cheia ? (
                <div className="dt-corpo">
                  <div className="dt-col-midia" ref={colMidia}>
              {(ev.clipe_url || gerandoClipe || semClipe || fotos.length > 0) && (
                <div className="dt-midia">
                  {(ev.clipe_url || gerandoClipe || semClipe) && <>
                    <button className={!verVideo ? 'on' : ''} onClick={() => setVerVideo(false)}><Icon n="records" />Fotos</button>
                    {ev.clipe_url ? <button className={verVideo ? 'on' : ''} onClick={() => setVerVideo(true)}><Icon n="film" />Vídeo da infração</button>
                      : gerandoClipe ? <button disabled title="O clipe fica pronto alguns segundos depois da infração e aparece aqui sozinho"><Icon n="film" />Vídeo: gerando…</button>
                        : <button disabled className="sem" title={semClipe}><Icon n="film" />Sem vídeo</button>}
                  </>}
                  {semClipe && <span className="dt-midia-motivo">{semClipe}</span>}
                  <span className="dt-midia-sp" />
                  <FerramentasImagem ajustes={ajustes} setAjuste={setAjuste} alvo={alvoEf} setAlvo={setAlvo} alvos={verVideo && ev.clipe_url ? null : alvos}
                    aberto={ajAberto} setAberto={setAjAberto} desenhar={desenhar} setDesenhar={setDesenhar} podeOcultar={podeOcultar} nTarjas={nTarjas} />
                </div>
              )}
              {ev.clipe_url && (
                <div className="dt-clipe-wrap" style={verVideo ? undefined : { display: 'none' }}>
                  <ClipeInfracao key={ev.id} ev={ev} ativo={verVideo} ctl={clipe} onQuadro={setQuadro} onMarcar={podeAlterar ? marcarClipe : null} filtro={filtros[0]} />
                </div>
              )}
              {verVideo && ev.clipe_url ? null : vm ? (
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
                      <div key={k} className="vm-pt-col" {...marcarAlvo(i)}>
                        <div className="vm-pt-h"><span className="vm-pt">{k}</span><b>{nome}</b><span className="muted">{p.camera_codigo} · {fmtD(p.em)} {fmtT(p.em)}{p.faixa != null && ` · faixa ${p.faixa}`}</span>
                          <button className="btn sm" onClick={() => setCur(p.evento_id)} title="Abrir o registro LPR desta passagem">Registro #{p.evento_id}<Icon n="chevR" /></button></div>
                        {p.imagens[0] ? <ZoomBox src={media(p.imagens[0])} alt={nome} filtro={filtros[i]} onFull={() => setZoom(i)}
                          tarjas={vmImgs[i]?.tarjas} desenhar={desenhar && !!vmImgs[i]} onNovaTarja={(r) => mudarTarjas(vmImgs[i], [...(vmImgs[i].tarjas || []), r])}
                          onRemoverTarja={(j) => mudarTarjas(vmImgs[i], vmImgs[i].tarjas.filter((_, x) => x !== j))} /> : <span className="noimg">Sem imagem</span>}
                        <div className="vm-pt-pl"><Plate p={p.placa} />{p.confianca != null && <span className="muted">{p.confianca}%</span>}</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
              <div className={`dt-imgs ${imgOutra ? '' : 'one'}`}>
                <div className="cap" {...marcarAlvo(0)}><i>{lblEvento}</i>
                  {imgEvento ? (
                    <ZoomBox src={media(imgEvento.url)} alt={lblEvento} bbox={bboxStyle && { ...bboxStyle, borderColor: g.c }} onFull={() => setZoom(0)}
                      filtro={filtros[0]} tarjas={imgEvento.tarjas} desenhar={desenhar} onNovaTarja={(r) => mudarTarjas(imgEvento, [...(imgEvento.tarjas || []), r])}
                      onRemoverTarja={(i) => mudarTarjas(imgEvento, imgEvento.tarjas.filter((_, j) => j !== i))} />
                  ) : <span className="noimg">Sem imagem neste evento</span>}
                </div>
                {imgOutra && (
                  <div className="cap" {...marcarAlvo(1)}><i>{lblOutra}</i>
                    <ZoomBox src={media(imgOutra.url)} alt={lblOutra} onFull={() => setZoom(imgEvento ? 1 : 0)}
                      filtro={filtros[1]} tarjas={imgOutra.tarjas} desenhar={desenhar} onNovaTarja={(r) => mudarTarjas(imgOutra, [...(imgOutra.tarjas || []), r])}
                      onRemoverTarja={(i) => mudarTarjas(imgOutra, imgOutra.tarjas.filter((_, j) => j !== i))} />
                  </div>
                )}
              </div>
              )}
                  </div>
                  <div className="dt-col-info">
              <div className="dt-chips">
                {vm ? <span>Câmeras <b>{vm.entrada.camera_codigo} → {vm.saida.camera_codigo}</b></span> : <span>Câmera <b>{ev.camera_codigo || '—'} · {ev.camera_nome || ''}</b></span>}
                {ev.camera_km && <span>Local <b>{ev.camera_rodovia} km {String(ev.camera_km).replace('.', ',')}</b></span>}
                <span>Faixa <b>{ev.faixa ?? '—'}</b></span>
                {ev.sentido && <span>Sentido <b>{ev.sentido}</b></span>}
                {triagemAtiva && ev.triagem && ev.triagem !== 'na' && <span>Triagem <TriBadge s={ev.triagem} /></span>}
                {ev.lote_id && <span>Lote <b>#{ev.lote_id}</b></span>}
                <span>Envio PRF <PrfBadge s={ev.status_prf} tri={triagemAtiva ? ev.triagem : null} /></span>
              </div>
              {provaDe && (
                <div className="vm-prova"><Icon n="avgspeed" /><span>Esta passagem foi usada como prova da infração de <b>velocidade média #{provaDe}</b>.</span>
                  <button className="btn sm" onClick={() => setCur(provaDe)}>Abrir infração<Icon n="chevR" /></button></div>
              )}
              <div className="tri-conf">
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
                        {podeAlterar && <button className="btn sm" onClick={() => setEdit({ placa: ev.placa || '', motivo: MOTIVOS[0], erro: '' })}><Icon n="edit" />{ev.placa ? 'Corrigir' : 'Informar'}</button>}
                        {ev.placa && pode('veiculo') && !embutido && <button className="btn sm" onClick={() => { onClose(); nav(`/veiculo/${ev.placa}`); }} title="Todas as passagens e infrações desta placa"><Icon n="history" />Histórico da placa</button>}</div>
                      {corrigida && <div className="ocr">OCR: <s className="mono">{ev.placa_ocr === 'NAO_LIDA' ? 'não lida' : ev.placa_ocr}</s>{ultimaCorr && ` · por ${ultimaCorr.usuario_txt}`}</div>}
                    </>
                  )}
                </div>
                <ConferenciaVeiculo ev={ev} vm={vm} />
              </div>
              {triagemAtiva && ev.analitico_infracao && ev.triagem && ev.triagem !== 'na' && (
                <Enquadramento ev={ev} onResumo={setEnqRes} onMudou={() => { load(); onChange?.(ev); }} onAbrir={(i) => i && setCur(i)} />
              )}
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
                  </div>
                </div>
              ) : (
                <>
              <div className="dt-chips">
                {vm ? <span>Câmeras <b>{vm.entrada.camera_codigo} → {vm.saida.camera_codigo}</b></span> : <span>Câmera <b>{ev.camera_codigo || '—'} · {ev.camera_nome || ''}</b></span>}
                {ev.camera_km && <span>Local <b>{ev.camera_rodovia} km {String(ev.camera_km).replace('.', ',')}</b></span>}
                <span>Faixa <b>{ev.faixa ?? '—'}</b></span>
                {ev.sentido && <span>Sentido <b>{ev.sentido}</b></span>}
                {triagemAtiva && ev.triagem && ev.triagem !== 'na' && <span>Triagem <TriBadge s={ev.triagem} /></span>}
                {ev.lote_id && <span>Lote <b>#{ev.lote_id}</b></span>}
                <span>Envio PRF <PrfBadge s={ev.status_prf} tri={triagemAtiva ? ev.triagem : null} /></span>
              </div>
              {provaDe && (
                <div className="vm-prova"><Icon n="avgspeed" /><span>Esta passagem foi usada como prova da infração de <b>velocidade média #{provaDe}</b>.</span>
                  <button className="btn sm" onClick={() => setCur(provaDe)}>Abrir infração<Icon n="chevR" /></button></div>
              )}
              {(ev.clipe_url || gerandoClipe || semClipe || fotos.length > 0) && (
                <div className="dt-midia">
                  {(ev.clipe_url || gerandoClipe || semClipe) && <>
                    <button className={!verVideo ? 'on' : ''} onClick={() => setVerVideo(false)}><Icon n="records" />Fotos</button>
                    {ev.clipe_url ? <button className={verVideo ? 'on' : ''} onClick={() => setVerVideo(true)}><Icon n="film" />Vídeo da infração</button>
                      : gerandoClipe ? <button disabled title="O clipe fica pronto alguns segundos depois da infração e aparece aqui sozinho"><Icon n="film" />Vídeo: gerando…</button>
                        : <button disabled className="sem" title={semClipe}><Icon n="film" />Sem vídeo</button>}
                  </>}
                  {semClipe && <span className="dt-midia-motivo">{semClipe}</span>}
                  <span className="dt-midia-sp" />
                  <FerramentasImagem ajustes={ajustes} setAjuste={setAjuste} alvo={alvoEf} setAlvo={setAlvo} alvos={verVideo && ev.clipe_url ? null : alvos}
                    aberto={ajAberto} setAberto={setAjAberto} desenhar={desenhar} setDesenhar={setDesenhar} podeOcultar={podeOcultar} nTarjas={nTarjas} />
                </div>
              )}
              {ev.clipe_url && (
                <div className="dt-clipe-wrap" style={verVideo ? undefined : { display: 'none' }}>
                  <ClipeInfracao key={ev.id} ev={ev} ativo={verVideo} ctl={clipe} onQuadro={setQuadro} onMarcar={podeAlterar ? marcarClipe : null} filtro={filtros[0]} />
                </div>
              )}
              {verVideo && ev.clipe_url ? null : vm ? (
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
                      <div key={k} className="vm-pt-col" {...marcarAlvo(i)}>
                        <div className="vm-pt-h"><span className="vm-pt">{k}</span><b>{nome}</b><span className="muted">{p.camera_codigo} · {fmtD(p.em)} {fmtT(p.em)}{p.faixa != null && ` · faixa ${p.faixa}`}</span>
                          <button className="btn sm" onClick={() => setCur(p.evento_id)} title="Abrir o registro LPR desta passagem">Registro #{p.evento_id}<Icon n="chevR" /></button></div>
                        {p.imagens[0] ? <ZoomBox src={media(p.imagens[0])} alt={nome} filtro={filtros[i]} onFull={() => setZoom(i)}
                          tarjas={vmImgs[i]?.tarjas} desenhar={desenhar && !!vmImgs[i]} onNovaTarja={(r) => mudarTarjas(vmImgs[i], [...(vmImgs[i].tarjas || []), r])}
                          onRemoverTarja={(j) => mudarTarjas(vmImgs[i], vmImgs[i].tarjas.filter((_, x) => x !== j))} /> : <span className="noimg">Sem imagem</span>}
                        <div className="vm-pt-pl"><Plate p={p.placa} />{p.confianca != null && <span className="muted">{p.confianca}%</span>}</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
              <div className={`dt-imgs ${imgOutra ? '' : 'one'}`}>
                <div className="cap" {...marcarAlvo(0)}><i>{lblEvento}</i>
                  {imgEvento ? (
                    <ZoomBox src={media(imgEvento.url)} alt={lblEvento} bbox={bboxStyle && { ...bboxStyle, borderColor: g.c }} onFull={() => setZoom(0)}
                      filtro={filtros[0]} tarjas={imgEvento.tarjas} desenhar={desenhar} onNovaTarja={(r) => mudarTarjas(imgEvento, [...(imgEvento.tarjas || []), r])}
                      onRemoverTarja={(i) => mudarTarjas(imgEvento, imgEvento.tarjas.filter((_, j) => j !== i))} />
                  ) : <span className="noimg">Sem imagem neste evento</span>}
                </div>
                {imgOutra && (
                  <div className="cap" {...marcarAlvo(1)}><i>{lblOutra}</i>
                    <ZoomBox src={media(imgOutra.url)} alt={lblOutra} onFull={() => setZoom(imgEvento ? 1 : 0)}
                      filtro={filtros[1]} tarjas={imgOutra.tarjas} desenhar={desenhar} onNovaTarja={(r) => mudarTarjas(imgOutra, [...(imgOutra.tarjas || []), r])}
                      onRemoverTarja={(i) => mudarTarjas(imgOutra, imgOutra.tarjas.filter((_, j) => j !== i))} />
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
                        {podeAlterar && <button className="btn sm" onClick={() => setEdit({ placa: ev.placa || '', motivo: MOTIVOS[0], erro: '' })}><Icon n="edit" />{ev.placa ? 'Corrigir' : 'Informar'}</button>}
                        {ev.placa && pode('veiculo') && !embutido && <button className="btn sm" onClick={() => { onClose(); nav(`/veiculo/${ev.placa}`); }} title="Todas as passagens e infrações desta placa"><Icon n="history" />Histórico da placa</button>}</div>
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
                </>
              )}
              {!embutido && <div className="mf"><span className="sp">{verVideo && ev.clipe_url
                ? 'Espaço toca/pausa · , e . quadro a quadro · roda do mouse amplia · Z quadro em tela cheia · M marca a infração aqui'
                : `${ids.length > 1 ? 'Use ← → para navegar · ' : ''}roda do mouse amplia a foto · Z tela cheia`}{ev.status_validacao !== 'validado' && !triagemAtiva && pode('registros', 'agir') && ' · V para validar'}{triarEm && ` · T para ${comigo ? 'continuar a triagem' : triarEm === 'revisao' ? 'revisar' : 'triar'}`}</span><button className="btn" onClick={onClose}>Fechar</button></div>}
              {embutido && <div className="mf tri-dica"><span className="sp">{verVideo && ev.clipe_url
                ? 'Espaço toca/pausa · , e . quadro a quadro · roda do mouse amplia · Z quadro em tela cheia · M marca a infração aqui'
                : 'Roda do mouse amplia a foto · Z tela cheia'}</span></div>}
            </>
          )}
        </div>
  );
  const zooms = (
    <>
      {zoom != null && fotos.length > 0 && <ImageZoom imagens={fotos} start={Math.min(zoom, fotos.length - 1)} onClose={() => setZoom(null)} />}
      {quadro && <ImageZoom imagens={[quadro]} onClose={() => { URL.revokeObjectURL(quadro.src); setQuadro(null); }} />}
    </>
  );
  if (embutido) return <>{corpo}{zooms}</>;
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mwrap cheio">
        {ids.length > 1 && <button className="navarrow l" disabled={!prev} onClick={() => setCur(prev)} title="Anterior (←)"><Icon n="chevL" /></button>}
        {ids.length > 1 && <button className="navarrow r" disabled={!next} onClick={() => setCur(next)} title="Próximo (→)"><Icon n="chevR" /></button>}
        {corpo}
      </div>
      {zooms}
    </div>
  );
}

/** Situação do registro na triagem (no lugar do botão Validar quando a triagem está ligada). */
function FaixaTriagem({ ev, podeReabrir, onReabrir, triarEm, onTriar, comOutro, comigo }) {
  const quem = (u, n) => (n ? `${n} (${u})` : u);
  const t = ev.triagem;
  const linhas = {
    pendente: ['No passivo', 'Chegou sem agente ativo (ou foi devolvido). Será triado na tela Passivo.'],
    fila: ['Na fila da triagem ao vivo', 'Vai para o próximo agente livre.'],
    analise: [`Em análise com ${quem(ev.triagem_usuario, ev.triagem_usuario_nome)}`, ev.triagem_origem === 'passivo' ? 'Pelo passivo' : 'Triagem ao vivo'],
    validado: [`Validado por ${quem(ev.validado_por_usuario, ev.validado_por_nome)} · aguardando revisão`, `1ª etapa em ${fmtD(ev.validado_em)} às ${fmtT(ev.validado_em)}. Falta a 2ª etapa.`],
    revisao: [`Em revisão com ${quem(ev.triagem_usuario, ev.triagem_usuario_nome)}`, `Validado por ${ev.validado_por_usuario || '—'} na 1ª etapa.`],
    aprovado: [`Aprovado${ev.revisado_por_usuario ? ` · revisado por ${quem(ev.revisado_por_usuario, ev.revisado_por_nome)}` : ''}`,
      `Validado por ${ev.validado_por_usuario || '—'}${ev.validado_em ? ` em ${fmtD(ev.validado_em)} ${fmtT(ev.validado_em)}` : ''}${ev.lote_id ? ` · lote #${ev.lote_id} (${ev.lote_status === 'aberto' ? 'aberto, sai na rotina da noite' : ev.lote_status === 'coletado' ? 'coletado pela PRF' : 'liberado para a PRF'})` : ''}`],
    descartado: [`Descartado · ${ev.descarte_motivo || 'sem motivo'}`, ev.descarte_obs || 'Não vai para a PRF. O supervisor pode reabrir.'],
  }[t] || [t, ''];
  if (comOutro) {
    const nome = ev.triagem_usuario_nome || ev.triagem_usuario || 'outro usuário';
    return (
      <div className="vband ocupado">
        <span className="vbig"><Icon n="lock" /></span>
        <div><b>{t === 'revisao' ? 'Em revisão' : 'Sendo triado'} por {nome}{ev.triagem_usuario && ev.triagem_usuario_nome ? ` (${ev.triagem_usuario})` : ''}</b>
          <small>{t === 'revisao' ? 'Revisão (2ª etapa)' : ev.triagem_origem === 'aovivo' ? 'Triagem ao vivo' : 'Pelo passivo'}{ev.triagem_desde && ` · desde ${fmtT(ev.triagem_desde)}`}. Só uma pessoa decide cada registro; o botão volta sozinho se ele soltar sem decidir.</small></div>
        <button className="btn" disabled title={`Com ${nome}. Fica livre quando ele decidir, pular ou fechar o registro.`}><Icon n="lock" />Com {ev.triagem_usuario || nome}</button>
      </div>
    );
  }
  const rotulo = comigo ? 'Continuar triagem' : triarEm === 'revisao' ? 'Revisar agora' : 'Triar agora';
  return (
    <div className={`vband ${t === 'aprovado' ? 'ok' : t === 'descartado' ? 'bad' : ''}`}>
      {t === 'aprovado' && <span className="vbig"><Icon n="check" /></span>}
      <div><b>{comigo ? `Com você · ${t === 'revisao' ? 'em revisão' : 'em análise'}` : linhas[0]}</b><small>{linhas[1]}</small></div>
      {t === 'descartado' && podeReabrir && <button className="btn" onClick={onReabrir}><Icon n="reopen" />Reabrir</button>}
      {triarEm && <button className="btn pri" onClick={onTriar} title={comigo ? 'Volta para a tela de triagem com este registro' : triarEm === 'revisao' ? 'Abre este registro na tela Revisão, já com você' : 'Abre este registro na tela Passivo, já com você'}>
        <Icon n="chevR" />{rotulo}<kbd>T</kbd></button>}
    </div>
  );
}

/** Clipe de vídeo gerado automaticamente em volta do momento da infração.
 *  Fica montado enquanto o usuário olha as fotos: ao voltar, o vídeo está no mesmo ponto
 *  (pausado se estava pausado). Tem zoom como as fotos e pode abrir o quadro atual em tela cheia. */
const QUADRO_S = 1 / 30; // um quadro (os clipes são gravados a ~30 fps)
const fmtSeg = (s) => { const m = Math.floor(s / 60); const r = s - m * 60; return `${m}:${r.toFixed(1).padStart(4, '0').replace('.', ',')}`; };

function ClipeInfracao({ ev, ativo, ctl, onQuadro, onMarcar, filtro }) {
  const v = useRef(null);
  const z = useZoom();
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [tocando, setTocando] = useState(false);
  const [vel, setVel] = useState(1);
  const iniciado = useRef(false); // já tocou alguma vez (autoplay só na primeira abertura)
  const retomar = useRef(false);  // estava tocando quando o usuário foi para as fotos
  const off = Number(ev.clipe_offset_s || 0);
  const perto = t >= off - 0.5 && t <= off + 2.5;

  const ir = (s) => { const el = v.current; if (!el) return; const d = el.duration || dur || 0; el.currentTime = Math.min(Math.max(0, s), d || s); setT(el.currentTime); };
  const alternar = () => { const el = v.current; if (!el) return; if (el.paused) el.play().catch(() => {}); else el.pause(); };
  const passo = (n) => { const el = v.current; if (!el) return; el.pause(); ir(el.currentTime + n * QUADRO_S); };
  const irMomento = () => { ir(Math.max(0, off - 2)); v.current?.play().catch(() => {}); };
  const capturar = () => {
    const el = v.current;
    if (!el || !el.videoWidth) return;
    el.pause();
    const c = document.createElement('canvas');
    c.width = el.videoWidth; c.height = el.videoHeight;
    c.getContext('2d').drawImage(el, 0, 0);
    const label = `Quadro do vídeo da infração #${ev.id} · ${fmtSeg(el.currentTime)}`;
    c.toBlob((b) => { if (b) onQuadro({ src: URL.createObjectURL(b), label }); }, 'image/jpeg', 0.92);
  };
  const marcar = () => { const el = v.current; if (!el || !onMarcar) return; el.pause(); onMarcar(Math.round(el.currentTime * 10) / 10); };
  ctl.current = { alternar, passo, capturar, marcar };

  // trocar de aba não reinicia o vídeo: pausa ao sair e, ao voltar, retoma só se estava tocando
  useEffect(() => {
    const el = v.current;
    if (!el) return;
    if (ativo) {
      if (!iniciado.current) { iniciado.current = true; el.play().catch(() => {}); }
      else if (retomar.current) el.play().catch(() => {});
    } else {
      retomar.current = !el.paused;
      el.pause();
    }
  }, [ativo]);
  useEffect(() => { if (v.current) v.current.playbackRate = vel; }, [vel]);

  const clicarLinha = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (dur > 0) ir(((e.clientX - r.left) / r.width) * dur);
  };

  return (
    <div className="dt-clipe">
      <div ref={z.stage} className={`dt-clipe-v zbox ${z.cursor}`} {...z.handlers}
        onClick={(e) => { if (z.v.s === 1 && !e.target.closest('button,a')) alternar(); }}>
        <div ref={z.content} className="zbox-in" style={z.style}>
          <video ref={v} src={media(ev.clipe_url)} muted playsInline preload="auto" style={filtro ? { filter: filtro } : undefined}
            onPlay={() => setTocando(true)} onPause={() => setTocando(false)}
            onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => setDur(e.currentTarget.duration || 0)} />
        </div>
        {perto && <span className="dt-clipe-chip">Momento da infração</span>}
        {!tocando && t === 0 && <span className="dt-clipe-big"><Icon n="play" /></span>}
        <div className="zbox-ctl">
          {z.v.s > 1 ? (
            <>
              <span>{Math.round(z.v.s * 100)}%</span>
              <button onClick={z.reset} title="Voltar ao tamanho original (duplo clique)">Ajustar</button>
            </>
          ) : <span className="hint">Role para ampliar</span>}
          <button onClick={capturar} title="Abrir este quadro em tela cheia (Z)"><Icon n="zoom" />Quadro em tela cheia</button>
        </div>
      </div>
      <div className="dt-clipe-b">
        <button className="btn sm icon" onClick={alternar} title={tocando ? 'Pausar (espaço)' : 'Tocar (espaço)'}><Icon n={tocando ? 'pause' : 'play'} /></button>
        <button className="btn sm icon" onClick={() => passo(-1)} title="Quadro anterior (,)"><Icon n="chevL" /></button>
        <button className="btn sm icon" onClick={() => passo(1)} title="Próximo quadro (.)"><Icon n="chevR" /></button>
        <span className="dt-clipe-t">{fmtSeg(t)} / {fmtSeg(dur)}</span>
        <div className="dt-clipe-tl" title="Clique para ir a este ponto do vídeo" onClick={clicarLinha}>
          {dur > 0 && <i className="pos" style={{ left: `${Math.min(100, (t / dur) * 100)}%` }} />}
          {dur > 0 && <i className="mk" style={{ left: `${Math.min(100, (off / dur) * 100)}%` }} title="Momento da infração" />}
        </div>
        <select className="dt-clipe-vel" value={vel} onChange={(e) => setVel(Number(e.target.value))} title="Velocidade">
          {[0.25, 0.5, 1].map((x) => <option key={x} value={x}>{String(x).replace('.', ',')}×</option>)}
        </select>
        <button className="btn sm" onClick={irMomento}><Icon n="live" />Ir à infração ({String(off.toFixed(1)).replace('.', ',')} s)</button>
        {onMarcar && <button className="btn sm" onClick={marcar} disabled={Math.abs(t - off) < 0.05}
          title="A marca está fora do ponto? Pause no quadro da infração e clique (M). Os próximos clipes desta câmera já saem ajustados."><Icon n="edit" />Marcar aqui</button>}
        <a className="btn sm" href={media(ev.clipe_url)} download={`infracao_${ev.id}.mp4`}><Icon n="download" />Baixar</a>
      </div>
    </div>
  );
}

// ---------- ajuste da imagem e áreas ocultadas ----------
const AJUSTE0 = { b: 100, c: 100, s: 100, n: 0 };
const PRESETS = [['Normal', AJUSTE0], ['Noite', { b: 170, c: 125, s: 90, n: 0 }], ['Contraluz', { b: 125, c: 150, s: 100, n: 1 }], ['Realçar', { b: 110, c: 135, s: 120, n: 1 }]];
/** Ajustes guardados no navegador: [foto 0, foto 1]. Aceita o formato antigo (um ajuste só, vale para as duas). */
function lerAjustes() {
  try {
    const l = JSON.parse(localStorage.getItem('sv_img_ajustes') || 'null');
    if (Array.isArray(l)) return [0, 1].map((k) => ({ ...AJUSTE0, ...(l[k] || {}) }));
    const um = JSON.parse(localStorage.getItem('sv_img_ajuste') || 'null');
    if (um) return [{ ...AJUSTE0, ...um }, { ...AJUSTE0, ...um }];
  } catch { /* storage indisponível */ }
  return [AJUSTE0, AJUSTE0];
}
function filtroDe(a) {
  if (!a || (a.b === 100 && a.c === 100 && a.s === 100 && !a.n)) return undefined;
  return `brightness(${a.b}%) contrast(${a.c}%) saturate(${a.s}%)${a.n ? ' url(#sv-nitidez)' : ''}`;
}

/** Botões da barra de mídia: Ajustar imagem (só na tela) e Ocultar área (tarja no motorista/passageiro).
 *  O ajuste nunca cobre a foto: na tela cheia vira um painel à esquerda, na faixa preta que sobra ao lado
 *  da foto; fora dela, uma faixa logo abaixo da barra. Com duas fotos, cada uma tem o seu ajuste (alvos). */
function FerramentasImagem({ ajustes, setAjuste, alvo, setAlvo, alvos, aberto, setAberto, desenhar, setDesenhar, podeOcultar, nTarjas }) {
  const ajuste = ajustes[alvo] || AJUSTE0;
  const mexido = ajustes.some((a, k) => (k === 0 || alvos) && !!filtroDe(a));
  const outro = alvo === 0 ? 1 : 0;
  const barra = (k, nome, min, max) => (
    <label className="aj-l" title={`${nome} · duplo clique volta a 100%`} onDoubleClick={() => setAjuste({ ...ajuste, [k]: 100 })}>
      <span>{nome}</span>
      <input type="range" min={min} max={max} step={5} value={ajuste[k]} onChange={(e) => setAjuste({ ...ajuste, [k]: Number(e.target.value) })} />
      <b>{ajuste[k]}%</b></label>
  );
  return (
    <>
      <button className={aberto ? 'on' : mexido ? 'on2' : ''} onClick={() => setAberto(!aberto)}
        title="Brilho, contraste, cor e nitidez: só na sua tela. A foto original e a que vai para a PRF não mudam.">
        <Icon n="sun" />Ajustar imagem{mexido && !aberto && <i className="aj-dot" />}</button>
      {aberto && (
        <div className="aj-faixa">
          <div className="aj-tit"><b>Ajustar imagem</b><button className="aj-x" onClick={() => setAberto(false)} title="Fechar (o ajuste continua valendo)"><Icon n="x" /></button></div>
          {alvos && (
            <div className="aj-alvo">
              <small>Foto</small>
              <div className="aj-alvos">{alvos.map((n, k) => (
                <button key={k} className={alvo === k ? 'on' : ''} onClick={() => setAlvo(k)} title="Cada foto tem o seu ajuste. Também dá para clicar na foto.">
                  {n}{filtroDe(ajustes[k]) && <i className="aj-dot" />}</button>))}</div>
            </div>
          )}
          <div className="aj-pre">{PRESETS.map(([n, a]) => <button key={n} className={JSON.stringify(a) === JSON.stringify(ajuste) ? 'on' : ''} onClick={() => setAjuste(a)}>{n}</button>)}</div>
          {barra('b', 'Brilho', 30, 300)}
          {barra('c', 'Contraste', 30, 300)}
          {barra('s', 'Cor', 0, 250)}
          <label className="aj-chk" title="Realça bordas e a placa"><input type="checkbox" checked={!!ajuste.n} onChange={(e) => setAjuste({ ...ajuste, n: e.target.checked ? 1 : 0 })} />Nitidez</label>
          {alvos && <button className="aj-copiar" onClick={() => setAjuste({ ...ajuste }, outro)} title={`Aplica este ajuste também em ${alvos[outro]}`}>
            <Icon n="copy" />Usar também em {alvos[outro]}</button>}
          <small className="aj-nota">Só na sua tela. A foto original e a que vai para a PRF não mudam. Duplo clique na barra volta a 100%.</small>
        </div>
      )}
      {podeOcultar && (
        <button className={desenhar ? 'on' : nTarjas ? 'on2' : ''} onClick={() => setDesenhar(!desenhar)}
          title="Arraste sobre o motorista ou o passageiro para borrar a área (O). O arquivo original não muda.">
          <Icon n="oculto" />{desenhar ? 'Concluir' : 'Ocultar área'}{nTarjas > 0 && <span className="aj-n">{nTarjas}</span>}<kbd>O</kbd></button>
      )}
      {!podeOcultar && nTarjas > 0 && <span className="aj-info" title="Áreas ocultadas na foto"><Icon n="oculto" />{nTarjas} área(s) ocultada(s)</span>}
    </>
  );
}
