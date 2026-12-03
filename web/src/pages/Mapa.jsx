// Mapa das câmeras (Mapbox): status, detecções do dia e últimos registros de cada ponto.
import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { api, media } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { AN_ICON, AnBadge, Head, Icon, Plate, fmtT, groupOf } from '../ui.jsx';
import { LiveImage, LiveVideo } from './AoVivo.jsx';
import EventModal from '../components/EventModal.jsx';
import { fmtKm, fmtTempo, fmtVel, nivel, tracadoOk } from './VelocidadeMedia.jsx';

// trechos de velocidade média: linha entre as câmeras, colorida pela média dos últimos 15 min
const COR_NIVEL = { ok: '#1F8A4C', warn: '#D08A00', bad: '#C2363B', mute: '#8693A2' };
function trechosGeo(trechos, selId) {
  return {
    type: 'FeatureCollection',
    features: trechos.filter((t) => t.ativo && (t.geometria || (t.ent_lat != null && t.sai_lat != null))).map((t) => ({
      type: 'Feature',
      properties: { id: t.id, cor: COR_NIVEL[t.recente.n ? nivel(t.recente.media, t) : 'mute'], sel: t.id === selId ? 1 : 0 },
      // traçado salvo que não bate mais com as câmeras (mudaram de lugar): desenha a linha reta até recalcular
      geometry: { type: 'LineString', coordinates: t.geometria && tracadoOk(t) ? t.geometria : [[t.ent_lng, t.ent_lat], [t.sai_lng, t.sai_lat]] },
    })),
  };
}
const rotaDe = (t) => (t.geometria && tracadoOk(t) ? t.geometria : [[t.ent_lng, t.ent_lat], [t.sai_lng, t.sai_lat]]);
const distM = (a, b) => { const k = Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180); return Math.hypot((b[0] - a[0]) * k, b[1] - a[1]) * 111320; };
/** Ponto a uma fração f (0..1) do comprimento da rota. */
function pontoNaRota(coords, f) {
  const seg = []; let tot = 0;
  for (let i = 1; i < coords.length; i++) { const d = distM(coords[i - 1], coords[i]); seg.push(d); tot += d; }
  let alvo = tot * Math.min(Math.max(f, 0), 1);
  for (let i = 0; i < seg.length; i++) {
    if (alvo <= seg[i]) { const r = seg[i] ? alvo / seg[i] : 0, a = coords[i], b = coords[i + 1]; return [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r]; }
    alvo -= seg[i];
  }
  return coords[coords.length - 1];
}
/** Desenho visto de cima (frente para cima) do veículo acompanhado, conforme o tipo lido pela câmera. */
const AZ = '#0F7BE0', VID = '#cfe3ff', BR = 'stroke="#fff" stroke-width="2"';
const ICONES = {
  carro: { w: 22, h: 36, vb: '0 0 24 40', svg: `<rect x="3" y="2" width="18" height="36" rx="7" fill="${AZ}" ${BR}/><rect x="6" y="9" width="12" height="7" rx="2" fill="${VID}"/><rect x="6" y="27" width="12" height="5" rx="2" fill="${VID}"/>` },
  caminhonete: { w: 22, h: 40, vb: '0 0 24 44', svg: `<rect x="3" y="2" width="18" height="40" rx="5" fill="${AZ}" ${BR}/><rect x="6" y="8" width="12" height="7" rx="2" fill="${VID}"/><rect x="5.5" y="21" width="13" height="18" rx="1.5" fill="#0B5BB0" stroke="#fff" stroke-width="1"/>` },
  van: { w: 22, h: 40, vb: '0 0 24 44', svg: `<rect x="3" y="2" width="18" height="40" rx="4" fill="${AZ}" ${BR}/><rect x="6" y="6" width="12" height="6" rx="2" fill="${VID}"/><rect x="6" y="15" width="12" height="23" rx="1" fill="#2F8BF0" stroke="#fff" stroke-width=".8" stroke-opacity=".6"/>` },
  caminhao: { w: 24, h: 66, vb: '0 0 26 72', svg: `<rect x="4" y="2" width="18" height="15" rx="3" fill="${AZ}" ${BR}/><rect x="6.5" y="5" width="13" height="5" rx="1.5" fill="${VID}"/><rect x="2" y="19" width="22" height="51" rx="2" fill="#5B7393" ${BR}/><path d="M6 27h14M6 37h14M6 47h14M6 57h14" stroke="#fff" stroke-opacity=".35" stroke-width="1.2"/>` },
  onibus: { w: 24, h: 62, vb: '0 0 24 66', svg: `<rect x="2" y="2" width="20" height="62" rx="4" fill="#E9A100" ${BR}/><rect x="5" y="5" width="14" height="6" rx="2" fill="${VID}"/><rect x="4.5" y="15" width="3" height="44" rx="1" fill="${VID}" fill-opacity=".9"/><rect x="16.5" y="15" width="3" height="44" rx="1" fill="${VID}" fill-opacity=".9"/><rect x="9" y="20" width="6" height="8" rx="1" fill="#fff" fill-opacity=".35"/>` },
  moto: { w: 12, h: 30, vb: '0 0 14 34', svg: `<rect x="5" y="1" width="4" height="7" rx="2" fill="#222" stroke="#fff" stroke-width="1"/><rect x="5" y="26" width="4" height="7" rx="2" fill="#222" stroke="#fff" stroke-width="1"/><rect x="3" y="7" width="8" height="20" rx="4" fill="${AZ}" ${BR}/><circle cx="7" cy="15" r="3" fill="${VID}"/>` },
};
/** Categoria do veículo pelo tipo que a câmera mandou (em português ou inglês). */
function categoriaVeiculo(tipo) {
  const t = String(tipo || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /moto/.test(t) ? 'moto'
    : /onibus|bus/.test(t) ? 'onibus'
      : /caminhonete|pickup|pick-up/.test(t) ? 'caminhonete'
        : /caminh|truck|carreta|tanque|reboque|trator/.test(t) ? 'caminhao'
          : /van|utilit|furg/.test(t) ? 'van' : 'carro';
}
const CATEGORIAS = [['carro', 'Carro'], ['caminhonete', 'Caminhonete'], ['van', 'Van'], ['caminhao', 'Caminhão'], ['onibus', 'Ônibus'], ['moto', 'Moto']];
function iconeVeiculo(tipo) {
  const k = categoriaVeiculo(tipo);
  const ic = ICONES[k];
  return { k, w: ic.w, h: ic.h, svg: `<svg viewBox="${ic.vb}">${ic.svg}</svg>` };
}

/** Veículos a caminho de B: posição estimada pelo tempo desde a passagem em A ÷ tempo típico de percurso. */
function veiculosGeo(t, d, desde, seguidoId = null) {
  const lim = t ? (t.limite_kmh || 0) + (t.tolerancia_kmh || 0) : 0;
  if (!t || !d) return { type: 'FeatureCollection', features: [] };
  const rota = rotaDe(t);
  const extra = (Date.now() - desde) / 1000;
  return {
    type: 'FeatureCollection',
    features: d.veiculos.map((v) => {
      const f = (v.decorrido_s + extra) / Math.max(d.tempo_tipico_s, 1);
      const seg = seguidoId == null ? 0 : v.id === seguidoId ? 1 : 2; // 1 = o acompanhado (vira carrinho) · 2 = os outros (apagados)
      const rapido = v.vel_a != null && lim && v.vel_a > lim ? 1 : 0; // já passou em A acima do limite do trecho
      return { type: 'Feature', properties: { id: v.id, placa: v.placa, tipo: v.tipo || '', em: v.em, vel_a: v.vel_a ?? '', atrasado: f > 1 ? 1 : 0, seg, rapido }, geometry: { type: 'Point', coordinates: pontoNaRota(rota, Math.min(f, 0.98)) } };
    }),
  };
}
function camadaVeiculos(m, geo, onClick) {
  if (!m.isStyleLoaded()) return;
  const src = m.getSource('sv-veic');
  if (src) {
    src.setData(geo);
    if (m.getLayer('sv-trechos-line')) m.moveLayer('sv-veic'); // os pontos ficam sempre por cima da linha do trecho
    return;
  }
  m.addSource('sv-veic', { type: 'geojson', data: geo });
  m.addLayer({ id: 'sv-veic', type: 'circle', source: 'sv-veic',
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, ['case', ['==', ['get', 'rapido'], 1], 4.5, 3], 14, ['case', ['==', ['get', 'rapido'], 1], 8, 6]],
      'circle-color': ['case', ['==', ['get', 'atrasado'], 1], '#8693A2', ['==', ['get', 'rapido'], 1], '#C2363B', '#0F7BE0'],
      'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5,
      'circle-opacity': ['case', ['==', ['get', 'seg'], 1], 0, ['==', ['get', 'seg'], 2], 0.35, ['==', ['get', 'atrasado'], 1], 0.6, 0.95],
      'circle-stroke-opacity': ['case', ['==', ['get', 'seg'], 1], 0, ['==', ['get', 'seg'], 2], 0.35, 1] } });
  if (m.getLayer('sv-trechos-line')) m.moveLayer('sv-veic');
  if (!m.__svVeicClick) {
    m.on('click', 'sv-veic', (e) => { const p = e.features?.[0]?.properties; if (p) onClick?.(p); });
    m.__svVeicClick = true;
  }
  if (!m.__svVeicHover) {
    const pop = new mapboxgl.Popup({ closeButton: false, closeOnClick: false, className: 'vm-pop', offset: 10 });
    m.on('mouseenter', 'sv-veic', (e) => {
      m.getCanvas().style.cursor = 'pointer';
      const p = e.features?.[0]?.properties;
      if (!p) return;
      const min = Math.round((Date.now() - new Date(p.em)) / 60000);
      pop.setLngLat(e.features[0].geometry.coordinates).setHTML(`<b>${p.placa}</b><span>${p.tipo ? p.tipo + ' · ' : ''}passou em A há ${min} min${p.vel_a !== '' && p.vel_a != null ? ` a <b>${p.vel_a} km/h</b>` : ''}</span>${p.atrasado === 1 ? '<span>além do tempo típico</span>' : ''}<span class="vm-pop-dica">clique para acompanhar</span>`).addTo(m);
    });
    m.on('mouseleave', 'sv-veic', () => { m.getCanvas().style.cursor = ''; pop.remove(); });
    m.__svVeicHover = true;
  }
}

function camadasTrechos(m, geo, onClick) {
  if (!m.isStyleLoaded()) return;
  const src = m.getSource('sv-trechos');
  if (src) { src.setData(geo); return; }
  m.addSource('sv-trechos', { type: 'geojson', data: geo });
  m.addLayer({ id: 'sv-trechos-casing', type: 'line', source: 'sv-trechos', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-opacity': 0.9, 'line-width': ['case', ['==', ['get', 'sel'], 1], 14, 10] } });
  m.addLayer({ id: 'sv-trechos-line', type: 'line', source: 'sv-trechos', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'cor'], 'line-width': ['case', ['==', ['get', 'sel'], 1], 8, 5] } });
  if (!m.__svTrechoClick) {
    m.on('click', 'sv-trechos-line', (e) => onClick(e.features?.[0]?.properties?.id));
    m.on('mouseenter', 'sv-trechos-line', () => { m.getCanvas().style.cursor = 'pointer'; });
    m.on('mouseleave', 'sv-trechos-line', () => { m.getCanvas().style.cursor = ''; });
    m.__svTrechoClick = true;
  }
}

const ESTILOS = {
  mapa: { day: 'mapbox://styles/mapbox/streets-v12', night: 'mapbox://styles/mapbox/navigation-night-v1' },
  cinza: { day: 'mapbox://styles/mapbox/light-v11', night: 'mapbox://styles/mapbox/dark-v11' },
  satelite: { day: 'mapbox://styles/mapbox/satellite-streets-v12', night: 'mapbox://styles/mapbox/satellite-streets-v12' },
};
const NS_COR = { A: '#1F8A4C', B: '#4C9A2A', C: '#B8A100', D: '#D08A00', E: '#D9622B', F: '#C2363B' };
const OK = ['online', 'aguardando push', 'aguardando envio', 'sem envios recentes', 'captura pausada', 'eventos desligados'];
const estadoDe = (c) => {
  if (!c.ativo) return { k: 'off', t: 'Desativada' };
  const e = c.status?.estado;
  if (e === 'online') return { k: 'ok', t: 'Online' };
  if (OK.includes(e)) return { k: 'warn', t: e[0].toUpperCase() + e.slice(1) };
  return { k: 'bad', t: e ? (e === 'erro' ? 'Sem conexão' : e) : 'Sem status' };
};
// 3D: prédios em volume + relevo, com a câmera inclinada
function aplica3D(m, on, mode, animar) {
  if (!m.isStyleLoaded()) return;
  const temPredios = !!m.getSource('composite');
  if (on) {
    if (!m.getSource('sv-dem')) m.addSource('sv-dem', { type: 'raster-dem', url: 'mapbox://mapbox.mapbox-terrain-dem-v1', tileSize: 512, maxzoom: 14 });
    m.setTerrain({ source: 'sv-dem', exaggeration: 1.2 });
    if (temPredios && !m.getLayer('sv-predios')) {
      const rotulo = m.getStyle().layers.find((l) => l.type === 'symbol' && l.layout?.['text-field'])?.id;
      m.addLayer({
        id: 'sv-predios', source: 'composite', 'source-layer': 'building', filter: ['==', 'extrude', 'true'], type: 'fill-extrusion', minzoom: 14,
        paint: {
          'fill-extrusion-color': mode === 'night' ? '#2b3138' : '#d5dae0',
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14, 0, 14.5, ['get', 'height']],
          'fill-extrusion-base': ['interpolate', ['linear'], ['zoom'], 14, 0, 14.5, ['get', 'min_height']],
          'fill-extrusion-opacity': 0.85,
        },
      }, rotulo);
    }
    if (animar) m.easeTo({ pitch: 60, bearing: -20, zoom: Math.max(m.getZoom(), 16), duration: 900 });
  } else {
    if (m.getLayer('sv-predios')) m.removeLayer('sv-predios');
    m.setTerrain(null);
    if (animar) m.easeTo({ pitch: 0, bearing: 0, duration: 700 });
  }
}

const temLocal = (c) => Number.isFinite(c.latitude) && Number.isFinite(c.longitude);

function markerEl(c) {
  const el = document.createElement('div');
  el.className = 'mk';
  el.innerHTML = `<div class="mk-pin"><svg viewBox="0 0 24 24"><rect x="2" y="7" width="14" height="10" rx="2"/><path d="M16 11l6-3v8l-6-3"/></svg><b class="mk-n"></b></div><span class="mk-lb"></span>`;
  return el;
}
function paintMarker(el, c, sel) {
  const st = estadoDe(c);
  // só mexe nas classes nossas: as "mapboxgl-marker…" que o Mapbox põe no elemento são as que posicionam o pin
  // (trocar o className inteiro tirava o position:absolute e os pins se empilhavam, cada um mais deslocado)
  el.classList.remove('mk--ok', 'mk--warn', 'mk--bad', 'mk--off'); // não usar st-*: é classe global com fundo
  el.classList.add('mk', `mk--${st.k}`);
  el.classList.toggle('sel', !!sel);
  el.querySelector('.mk-lb').textContent = c.codigo;
  const n = el.querySelector('.mk-n');
  if (c.acesso === 'itscam_sat') { // câmera SAT: mostra o nível de serviço agora
    n.textContent = c.sat?.nivel || '';
    n.style.display = c.sat?.nivel ? '' : 'none';
    n.style.background = NS_COR[c.sat?.nivel] || '';
    el.querySelector('.mk-pin svg').innerHTML = '<path d="M5 21L9 3M19 21L15 3"/><path d="M12 4v2.5M12 10.5v3M12 17.5v3"/>';
  } else {
    n.textContent = c.hoje.total > 999 ? '999+' : String(c.hoje.total || '');
    n.style.display = c.hoje.total ? '' : 'none';
  }
  el.title = `${c.codigo} · ${c.nome} — ${st.t}`;
}


const lerLS = (k, def) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? def; } catch { return def; } };

/** Escolha de quais analíticos viram contador sobre o mapa. */
function FiltroContadores({ ans, sel, setSel, visivel, setVisivel, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const out = (e) => { if (ref.current && !ref.current.contains(e.target) && !e.target.closest('[data-cont]')) onClose(); };
    document.addEventListener('mousedown', out);
    return () => document.removeEventListener('mousedown', out);
  }, [onClose]);
  const toggle = (k) => setSel(sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k]);
  return (
    <div className="popover mc-pop" ref={ref}>
      <div className="pop-h"><b>Contadores no mapa</b><label className="mc-sw"><input type="checkbox" checked={visivel} onChange={(e) => setVisivel(e.target.checked)} />Mostrar</label></div>
      <div className="msel-list">
        {ans.map((a) => (
          <label key={a.chave} className="msel-row" style={{ gridTemplateColumns: '16px 16px 1fr auto' }}>
            <input type="checkbox" checked={sel.includes(a.chave)} onChange={() => toggle(a.chave)} />
            <Icon n={AN_ICON[a.chave]} style={{ color: groupOf(a.grupo).c }} />
            <span className="nm">{a.nome}</span>
            <small className="muted">{a.hoje || 0}</small>
          </label>
        ))}
      </div>
      <div className="pop-f">
        <button className="btn sm" onClick={() => setSel(ans.filter((a) => a.destaque).map((a) => a.chave))}>Destaques</button>
        <button className="btn sm" onClick={() => setSel(ans.filter((a) => a.hoje > 0).map((a) => a.chave))}>Com registro hoje</button>
        <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={onClose}>Fechar</button>
      </div>
    </div>
  );
}

/** Um contador do dia sobre o mapa; pisca quando o número sobe. */
function Contador({ a, n }) {
  const [bump, setBump] = useState(false);
  const prev = useRef(n);
  useEffect(() => {
    if (n > prev.current) { setBump(true); const t = setTimeout(() => setBump(false), 900); prev.current = n; return () => clearTimeout(t); }
    prev.current = n;
    return undefined;
  }, [n]);
  const g = groupOf(a.grupo);
  return (
    <div className={`mc ${bump ? 'bump' : ''}`} style={{ '--gc': g.c }} title={`${a.nome} — hoje`}>
      <span className="mc-ic"><Icon n={AN_ICON[a.chave]} /></span>
      <span className="mc-t"><small>{a.nome}</small><b>{Number(n).toLocaleString('pt-BR')}</b></span>
    </div>
  );
}

/** Janela de vídeo que o usuário arrasta e redimensiona sobre o mapa. */
function VideoFlutuante({ cam, cams, setCamId, area, onClose }) {
  const [pos, setPos] = useState(() => lerLS('sv_map_vid', { x: 16, y: null, w: 360, h: 230 }));
  const [modo, setModo] = useState(() => lerLS('sv_map_vid_modo2', 'video'));
  const box = useRef(null);
  const drag = useRef(null);
  useEffect(() => { localStorage.setItem('sv_map_vid', JSON.stringify(pos)); }, [pos]);
  useEffect(() => { localStorage.setItem('sv_map_vid_modo2', JSON.stringify(modo)); }, [modo]);
  const temVideo = !!cam?.tem_video;
  const modoEf = modo === 'video' && !temVideo ? 'snapshot' : modo;
  // guarda o tamanho quando o usuário redimensiona pelo canto
  useEffect(() => {
    if (!box.current) return undefined;
    const ro = new ResizeObserver(() => {
      const el = box.current; if (!el) return;
      setPos((p) => (Math.abs(p.w - el.offsetWidth) > 2 || Math.abs(p.h - el.offsetHeight) > 2 ? { ...p, w: el.offsetWidth, h: el.offsetHeight } : p));
    });
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const limites = (x, y) => {
    const A = area.current?.getBoundingClientRect();
    if (!A) return { x, y };
    return { x: Math.min(Math.max(0, x), A.width - 80), y: Math.min(Math.max(0, y), A.height - 34) };
  };
  const down = (e) => {
    if (e.target.closest('button,select')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = box.current.getBoundingClientRect();
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
  };
  const move = (e) => {
    if (!drag.current) return;
    const A = area.current.getBoundingClientRect();
    setPos((p) => ({ ...p, ...limites(e.clientX - A.left - drag.current.dx, e.clientY - A.top - drag.current.dy) }));
  };
  const up = () => { drag.current = null; };
  const A = area.current?.getBoundingClientRect();
  const y = pos.y ?? Math.max(0, (A?.height || 600) - pos.h - 40);
  return (
    <div ref={box} className="mv" style={{ left: pos.x, top: y, width: pos.w, height: pos.h }}>
      <div className="mv-h" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} title="Arraste para mover">
        <span className="live-dot"><i />AO VIVO</span>
        <select value={cam?.id || ''} onChange={(e) => setCamId(Number(e.target.value))}>
          {cams.map((c) => <option key={c.id} value={c.id}>{c.codigo}</option>)}
        </select>
        <button className={modoEf === 'snapshot' ? 'on' : ''} onClick={() => setModo('snapshot')}>Snapshot</button>
        <button className={modoEf === 'mjpeg' ? 'on' : ''} onClick={() => setModo('mjpeg')}>MJPEG</button>
        <button className={modoEf === 'video' ? 'on' : ''} onClick={() => setModo('video')} disabled={!temVideo} title={temVideo ? 'Vídeo RTSP' : 'Câmera sem URL RTSP cadastrada'}>Vídeo</button>
        <button className="mv-x" onClick={onClose} title="Fechar vídeo" aria-label="Fechar vídeo">✕</button>
      </div>
      <div className="video mv-v">{!cam ? <div className="msg">Nenhuma câmera.</div> : modoEf === 'video' ? <LiveVideo cam={cam} /> : <LiveImage cam={cam} modo={modoEf} fps={2} />}</div>
    </div>
  );
}

export default function Mapa() {
  const { mode } = useApp();
  const nav = useNavigate();
  const box = useRef(null);
  const map = useRef(null);
  const marks = useRef(new Map());
  const estiloAtual = useRef(null);
  const [dados, setDados] = useState(null);
  const [sp, setSp] = useSearchParams();
  const [trechos, setTrechos] = useState([]);
  const [selTr, setSelTr] = useState(() => Number(sp.get('trecho')) || null);
  const [vmEvs, setVmEvs] = useState([]);
  const popups = useRef([]);
  const pills = useRef(new Map());          // rótulo de velocidade no meio de cada trecho
  const [sat, setSat] = useState({});       // situação agora das câmeras SAT (por id)
  const [aCam, setACam] = useState(null);   // veículos a caminho de B no trecho escolhido
  const aCamDesde = useRef(Date.now());
  const [verVeic, setVerVeic] = useState(() => lerLS('sv_map_veic', true));
  const [velMin, setVelMin] = useState(() => lerLS('sv_map_velmin', 0)); // só veículos que passaram em A acima desta velocidade
  const [tiposSel, setTiposSel] = useState(() => lerLS('sv_map_tipos', [])); // categorias marcadas (nenhuma = todas)
  const [seguido, setSeguido] = useState(null);   // veículo acompanhado no trecho { id, placa, tipo, em }
  const [chegada, setChegada] = useState(null);   // resultado quando o acompanhado passa em B
  const [centralizar, setCentralizar] = useState(true);
  const centralizarRef = useRef(true);
  centralizarRef.current = centralizar;
  const carro = useRef(null);
  const [buscaPlaca, setBuscaPlaca] = useState('');
  const seguidoRef = useRef(null);
  seguidoRef.current = seguido;
  const selTrRef = useRef(selTr);
  selTrRef.current = selTr;
  const [erro, setErro] = useState('');
  const [sel, setSel] = useState(null);
  const [camada, setCamada] = useState(() => localStorage.getItem('sv_map_camada') || 'mapa');
  const [tres, setTres] = useState(() => localStorage.getItem('sv_map_3d') === '1');
  const tresRef = useRef(tres);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [ultimos, setUltimos] = useState([]);
  const [novos, setNovos] = useState(() => new Set());
  const vistos = useRef({ cam: null, ids: new Set() });
  const [open, setOpen] = useState(null);
  const area = useRef(null);
  const [ans, setAns] = useState([]);
  const [contSel, setContSel] = useState(() => lerLS('sv_map_cont', null));
  const [contVis, setContVis] = useState(() => lerLS('sv_map_cont_vis', true));
  const [showFiltro, setShowFiltro] = useState(false);
  const [video, setVideo] = useState(() => lerLS('sv_map_video', false));
  const [vidCamId, setVidCamId] = useState(null);
  useEffect(() => { api('/analiticos').then(setAns).catch(() => {}); }, [dados]);
  useEffect(() => { if (contSel) localStorage.setItem('sv_map_cont', JSON.stringify(contSel)); }, [contSel]);
  useEffect(() => { localStorage.setItem('sv_map_cont_vis', JSON.stringify(contVis)); }, [contVis]);
  useEffect(() => { localStorage.setItem('sv_map_video', JSON.stringify(video)); }, [video]);

  const load = useCallback(() => {
    api('/trechos').then(setTrechos).catch(() => {});
    api('/sat/cameras').then((r) => setSat(Object.fromEntries(r.cameras.map((c) => [c.id, c.agora])))).catch(() => {});
    return api('/mapa').then(setDados).catch((e) => setErro(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let t = null;
    const later = () => { clearTimeout(t); t = setTimeout(load, 1500); };
    bus.addEventListener('evento', later);
    bus.addEventListener('camera_status', later);
    bus.addEventListener('vm_par', later);
    return () => { clearTimeout(t); bus.removeEventListener('evento', later); bus.removeEventListener('camera_status', later); bus.removeEventListener('vm_par', later); };
  }, [load]);

  const cams = dados?.cameras || [];
  const noMapa = cams.filter(temLocal);
  const atual = cams.find((c) => c.id === sel) || null;
  // contadores do dia: da câmera selecionada ou de todas
  const selecionados = contSel ?? ans.filter((a) => a.destaque).map((a) => a.chave);
  const contagem = useMemo(() => {
    const m = {};
    for (const c of (atual ? [atual] : cams)) for (const a of c.hoje.analiticos) m[a.chave] = (m[a.chave] || 0) + a.n;
    return m;
  }, [atual, cams]);
  const camVideo = cams.find((c) => c.id === (vidCamId ?? atual?.id)) || cams.find(temLocal) || cams[0] || null;

  // cria o mapa quando a chave chega
  useEffect(() => {
    if (!dados?.token || map.current || !box.current) return;
    mapboxgl.accessToken = dados.token;
    const pts = dados.cameras.filter(temLocal);
    const m = new mapboxgl.Map({
      container: box.current,
      style: dados.estilo || ESTILOS[camada][mode] || ESTILOS.mapa.day,
      center: pts.length ? [pts[0].longitude, pts[0].latitude] : [-49.27, -25.43],
      zoom: pts.length ? (tres ? 16.5 : 15) : 9,
      pitch: tres ? 60 : 0,
      bearing: tres ? -20 : 0,
      attributionControl: true,
      cooperativeGestures: false,
    });
    m.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }), 'top-right');
    m.addControl(new mapboxgl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    m.addControl(new mapboxgl.FullscreenControl(), 'top-right');
    if (pts.length > 1) {
      const b = new mapboxgl.LngLatBounds();
      pts.forEach((c) => b.extend([c.longitude, c.latitude]));
      m.fitBounds(b, { padding: 80, maxZoom: 15, duration: 0 });
    }
    // a cada troca de estilo (mapa/cinza/satélite, dia/noite) o 3D precisa ser recolocado
    m.on('style.load', () => {
      aplica3D(m, tresRef.current, modeRef.current, false);
      camadasTrechos(m, trechosGeo(trechosRef.current, selTrRef.current), escolherTrecho.current);
      camadaVeiculos(m, veicGeoRef.current);
    });
    map.current = m;
    estiloAtual.current = dados.estilo || ESTILOS[camada][mode];
    return () => { m.remove(); map.current = null; marks.current.clear(); };
  }, [dados?.token]); // eslint-disable-line react-hooks/exhaustive-deps

  // estilo: dia/noite e mapa/satélite
  useEffect(() => {
    localStorage.setItem('sv_map_camada', camada);
    const url = ESTILOS[camada][mode];
    if (map.current && !dados?.estilo && estiloAtual.current !== url) { map.current.setStyle(url); estiloAtual.current = url; }
  }, [camada, mode, dados?.estilo]);

  useEffect(() => {
    tresRef.current = tres;
    localStorage.setItem('sv_map_3d', tres ? '1' : '0');
    if (map.current) aplica3D(map.current, tres, mode, true);
  }, [tres]); // eslint-disable-line react-hooks/exhaustive-deps

  // trechos de velocidade média
  const trechosRef = useRef(trechos);
  trechosRef.current = trechos;
  const escolherTrecho = useRef(null);
  escolherTrecho.current = (id) => { if (id) { setSel(null); setSelTr(id); } };
  useEffect(() => { if (map.current) camadasTrechos(map.current, trechosGeo(trechos, selTr), escolherTrecho.current); }, [trechos, selTr, dados?.token]);
  const trAtual = trechos.find((t) => t.id === selTr) || null;
  useEffect(() => { // ao escolher um trecho: enquadra A e B, e mostra as infrações dele
    popups.current.forEach((p) => p.remove()); popups.current = [];
    if (!trAtual) { setVmEvs([]); return; }
    const m = map.current;
    const coords = trAtual.geometria && tracadoOk(trAtual) ? trAtual.geometria : [[trAtual.ent_lng, trAtual.ent_lat], [trAtual.sai_lng, trAtual.sai_lat]];
    if (m && coords.every((c) => c[0] != null)) {
      const b = new mapboxgl.LngLatBounds();
      coords.forEach((c) => b.extend(c));
      m.fitBounds(b, { padding: { top: 250, bottom: 90, left: 80, right: 80 }, maxZoom: 16, duration: 900 });
    }
    api('/eventos?chaves=vel_media&size=60').then((r) => setVmEvs(r.items.filter((e) => {
      try { const d = typeof e.dados === 'string' ? JSON.parse(e.dados) : e.dados; return d?.vel_media?.trecho_id === trAtual.id; } catch { return false; }
    }).slice(0, 15))).catch(() => setVmEvs([]));
    // veio de uma infração (?evento=): marca a entrada e a saída daquele veículo
    const evId = Number(sp.get('evento'));
    if (evId && m) {
      api(`/eventos/${evId}`).then((ev) => {
        const d = typeof ev.dados === 'string' ? JSON.parse(ev.dados) : ev.dados;
        const vm = d?.vel_media;
        if (!vm || vm.trecho_id !== trAtual.id) return;
        const pA = [trAtual.ent_lng, trAtual.ent_lat], pB = [trAtual.sai_lng, trAtual.sai_lat];
        const mk = (pos, html, cls) => new mapboxgl.Popup({ closeButton: false, closeOnClick: false, className: `vm-pop ${cls}`, offset: 38, anchor: 'bottom' }).setLngLat(pos).setHTML(html).addTo(m);
        if (pA[0] != null) popups.current.push(mk(pA, `<b>A · ${vm.entrada.camera_codigo}</b><span>${fmtT(vm.entrada.em)}</span>`, ''));
        if (pB[0] != null) popups.current.push(mk(pB, `<b>B · ${vm.saida.camera_codigo}</b><span>${fmtT(vm.saida.em)}</span><em>${fmtVel(vm.velocidade)} km/h · ${ev.placa || ''}</em>`, 'bad'));
      }).catch(() => {});
    }
  }, [selTr, trAtual?.id, dados?.token]); // eslint-disable-line react-hooks/exhaustive-deps
  const fecharTrecho = () => { setSelTr(null); if (sp.get('trecho')) setSp({}); };

  // rótulo com a velocidade média (15 min) no meio de cada trecho, sempre visível
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const vivos = new Set();
    for (const t of trechos.filter((x) => x.ativo && x.ent_lat != null && x.sai_lat != null)) {
      vivos.add(t.id);
      let mk = pills.current.get(t.id);
      if (!mk) {
        const el = document.createElement('button');
        el.addEventListener('click', (e) => { e.stopPropagation(); escolherTrecho.current(t.id); });
        mk = new mapboxgl.Marker({ element: el, anchor: 'center' }).setLngLat(pontoNaRota(rotaDe(t), 0.5)).addTo(m);
        pills.current.set(t.id, mk);
      }
      const n = t.recente.n ? nivel(t.recente.media, t) : 'mute';
      const el = mk.getElement();
      el.className = `vm-pill vm-pill--${n} ${t.id === selTr ? 'sel' : ''}`;
      el.title = `${t.nome} · média dos últimos 15 min (${t.recente.n} veículos)`;
      el.innerHTML = `<b>${t.recente.n ? fmtVel(t.recente.media) : '—'}</b><i>km/h</i><small>${t.recente.n ? fmtTempo(t.recente.tempo_medio) : fmtTempo(t.tempo_tipico_s)}</small>`;
      mk.setLngLat(pontoNaRota(rotaDe(t), 0.5));
    }
    for (const [id, mk] of pills.current) if (!vivos.has(id)) { mk.remove(); pills.current.delete(id); }
  }, [trechos, selTr, dados?.token]);

  // veículos a caminho de B no trecho escolhido (recarrega a cada 15 s, anda a cada 2 s)
  useEffect(() => { localStorage.setItem('sv_map_veic', JSON.stringify(verVeic)); }, [verVeic]);
  useEffect(() => { localStorage.setItem('sv_map_velmin', JSON.stringify(velMin)); }, [velMin]);
  useEffect(() => { localStorage.setItem('sv_map_tipos', JSON.stringify(tiposSel)); }, [tiposSel]);
  useEffect(() => {
    if (!selTr || !verVeic) { setACam(null); return undefined; }
    let vivo = true;
    const busca = () => api(`/trechos/${selTr}/a-caminho${velMin ? `?vel_min=${velMin}` : ''}`).then((d) => { if (vivo) { aCamDesde.current = Date.now(); setACam(d); } }).catch(() => {});
    busca();
    const iv = setInterval(busca, 15000);
    return () => { vivo = false; clearInterval(iv); };
  }, [selTr, verVeic, velMin]);
  const veicGeoRef = useRef(veiculosGeo(null));
  const [, setTique] = useState(0);
  useEffect(() => { const iv = setInterval(() => setTique((x) => x + 1), 2000); return () => clearInterval(iv); }, []);
  // filtro por tipo de veículo (sobre o que já veio filtrado pela velocidade em A)
  const porTipo = useMemo(() => {
    const c = Object.fromEntries(CATEGORIAS.map(([k]) => [k, 0]));
    for (const v of aCam?.veiculos || []) c[categoriaVeiculo(v.tipo)] += 1;
    return c;
  }, [aCam]);
  const aCamF = useMemo(() => (aCam && tiposSel.length ? { ...aCam, veiculos: aCam.veiculos.filter((v) => tiposSel.includes(categoriaVeiculo(v.tipo)) || v.id === seguido?.id) } : aCam), [aCam, tiposSel, seguido?.id]);
  const marcaTipo = (k) => setTiposSel((l) => (l.includes(k) ? l.filter((x) => x !== k) : [...l, k]));
  veicGeoRef.current = veiculosGeo(trAtual && verVeic ? trAtual : null, aCamF, aCamDesde.current, seguido?.id ?? null);
  const seguirRef = useRef(null);
  seguirRef.current = (p) => { if (p?.id == null) return; setChegada(null); setCentralizar(true); setSeguido({ id: Number(p.id), placa: p.placa, tipo: p.tipo || '', em: p.em }); };
  useEffect(() => { if (map.current) camadaVeiculos(map.current, veicGeoRef.current, (p) => seguirRef.current(p)); });

  // com "Acompanhar veículos" ligado, a linha do trecho fica clara e fina: os pontos (veículos) aparecem por cima
  useEffect(() => {
    const m = map.current;
    if (!m || !m.getLayer('sv-trechos-line')) return;
    const sel = ['==', ['get', 'sel'], 1];
    m.setPaintProperty('sv-trechos-line', 'line-opacity', verVeic ? ['case', sel, 0.35, 1] : 1);
    m.setPaintProperty('sv-trechos-line', 'line-width', verVeic ? ['case', sel, 4, 5] : ['case', sel, 8, 5]);
    m.setPaintProperty('sv-trechos-casing', 'line-width', verVeic ? ['case', sel, 7, 10] : ['case', sel, 14, 10]);
  });

  // ---------- acompanhar um veículo: vira um carrinho que anda pelo trecho e o mapa vai junto ----------
  const vSeg = seguido && aCam ? aCam.veiculos.find((v) => v.id === seguido.id) : null;
  const perdido = !!(seguido && aCam && !vSeg && !chegada);
  useEffect(() => { setSeguido(null); setChegada(null); }, [selTr]);
  useEffect(() => { if (!verVeic) { setSeguido(null); setChegada(null); } }, [verVeic]);
  useEffect(() => {
    const m = map.current;
    if (!m || !seguido || !trAtual || !aCam || (!vSeg && !chegada)) { carro.current?.remove(); carro.current = null; return undefined; }
    const rota = rotaDe(trAtual);
    if (carro.current && carro.current.__id !== seguido.id) { carro.current.remove(); carro.current = null; } // trocou de veículo
    if (!carro.current) {
      const ic = iconeVeiculo(seguido.tipo);
      const el = document.createElement('div');
      el.className = `vm-carro vm-carro--${ic.k}`;
      el.style.width = `${ic.w}px`; el.style.height = `${ic.h}px`;
      el.title = `${seguido.placa}${seguido.tipo ? ` · ${seguido.tipo}` : ''}`;
      el.innerHTML = ic.svg;
      carro.current = new mapboxgl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(pontoNaRota(rota, 0)).addTo(m);
      carro.current.__id = seguido.id;
    }
    const fracao = () => {
      if (chegada) return 1;
      return Math.min(0.995, (vSeg.decorrido_s + (Date.now() - aCamDesde.current) / 1000) / Math.max(aCam.tempo_tipico_s, 1));
    };
    const atualizar = () => {
      const f = fracao();
      const a = pontoNaRota(rota, Math.max(0, f - 0.002)), b = pontoNaRota(rota, Math.min(1, f + 0.002));
      const ang = (Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI;
      carro.current.setLngLat(pontoNaRota(rota, f)).setRotation(ang);
    };
    atualizar();
    const iv = setInterval(atualizar, 250);
    let ultimoCentro = 0;
    const centro = setInterval(() => {
      if (!centralizarRef.current || Date.now() - ultimoCentro < 1800) return;
      ultimoCentro = Date.now();
      m.easeTo({ center: pontoNaRota(rota, fracao()), zoom: Math.max(m.getZoom(), 14), duration: 1500 });
    }, 500);
    const soltar = (e) => { if (e.originalEvent) setCentralizar(false); }; // o usuário arrastou o mapa: para de seguir a câmera
    m.on('dragstart', soltar);
    return () => { clearInterval(iv); clearInterval(centro); m.off('dragstart', soltar); };
  }, [seguido?.id, vSeg?.decorrido_s, aCam?.tempo_tipico_s, chegada, trAtual?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { carro.current?.remove(); carro.current = null; }, []);

  // chegou em B: mostra a placa e a velocidade em cima da câmera de saída por alguns segundos
  useEffect(() => {
    const on = (e) => {
      const p = e.detail?.par;
      const t = trechosRef.current.find((x) => x.id === p?.trecho_id);
      if (!p || !t || t.id !== selTrRef.current || !map.current || t.sai_lat == null) return;
      const n = nivel(p.vel_media, t);
      const pop = new mapboxgl.Popup({ closeButton: false, closeOnClick: false, className: `vm-pop vm-chegou ${n}`, offset: 44, anchor: 'bottom' })
        .setLngLat([t.sai_lng, t.sai_lat]).setHTML(`<b>${p.placa}</b><em>${fmtVel(p.vel_media)} km/h</em><span>chegou em B · ${fmtTempo(p.tempo_s)}</span>`).addTo(map.current);
      setTimeout(() => pop.remove(), 7000);
      const sg = seguidoRef.current;
      if (sg && (sg.placa === p.placa || sg.placa === p.placa_entrada)) setChegada({ vel: p.vel_media, tempo: p.tempo_s, em: new Date().toISOString(), nivel: n, evento: p.evento_id || null });
      setACam((d) => (d ? { ...d, veiculos: d.veiculos.filter((v) => v.placa !== p.placa_entrada && v.placa !== p.placa) } : d));
    };
    bus.addEventListener('vm_par', on);
    return () => bus.removeEventListener('vm_par', on);
  }, []);

  // marcadores
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const vivos = new Set();
    for (const c of noMapa) {
      vivos.add(c.id);
      let mk = marks.current.get(c.id);
      if (!mk) {
        const el = markerEl(c);
        el.addEventListener('click', (e) => { e.stopPropagation(); setSelTr(null); setSel(c.id); });
        // a ponta do pin (não a base do rótulo "CAM-0x" que fica embaixo dele) marca a coordenada
        mk = new mapboxgl.Marker({ element: el, anchor: 'bottom', offset: [0, 21] }).setLngLat([c.longitude, c.latitude]).addTo(m);
        marks.current.set(c.id, mk);
      }
      mk.setLngLat([c.longitude, c.latitude]);
      paintMarker(mk.getElement(), { ...c, sat: sat[c.id] }, c.id === sel);
    }
    for (const [id, mk] of marks.current) if (!vivos.has(id)) { mk.remove(); marks.current.delete(id); }
    // câmeras no mesmo lugar (ou quase, no zoom atual): abre em leque, lado a lado, para dar para clicar em cada uma
    const espalhar = () => {
      const itens = noMapa.filter((c) => marks.current.has(c.id))
        .map((c) => ({ c, p: m.project([c.longitude, c.latitude]) }))
        .sort((x, y) => String(x.c.codigo).localeCompare(String(y.c.codigo)));
      const feitos = new Set();
      for (const a of itens) {
        if (feitos.has(a.c.id)) continue;
        const grupo = itens.filter((b) => !feitos.has(b.c.id) && Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y) < 44);
        grupo.forEach((b, i) => {
          feitos.add(b.c.id);
          const dx = Math.round((i - (grupo.length - 1) / 2) * 68);
          const mk = marks.current.get(b.c.id);
          mk.setOffset([dx, 21]);
          const el = mk.getElement();
          el.style.setProperty('--dx', `${dx}px`);
          el.classList.toggle('mk-leque', dx !== 0);
        });
      }
    };
    espalhar();
    m.on('zoom', espalhar);
    return () => { m.off('zoom', espalhar); };
  }, [noMapa, sel, sat]);

  // pulso no marcador quando chega detecção
  useEffect(() => {
    const on = (e) => {
      const mk = marks.current.get(e.detail?.evento?.camera_id ?? e.detail?.camera_id);
      if (!mk) return;
      const el = mk.getElement();
      el.classList.remove('ping'); void el.offsetWidth; el.classList.add('ping');
    };
    bus.addEventListener('evento', on);
    return () => bus.removeEventListener('evento', on);
  }, []);

  // seleção: voa até a câmera e carrega os últimos registros
  useEffect(() => { // só ao escolher a câmera (não a cada detecção, para não tirar o mapa de onde o usuário deixou)
    if (atual && temLocal(atual) && map.current) map.current.flyTo({ center: [atual.longitude, atual.latitude], zoom: Math.max(map.current.getZoom(), 16), speed: 1.4, ...(tresRef.current ? { pitch: 60 } : {}) });
  }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!atual) { setUltimos([]); vistos.current = { cam: null, ids: new Set() }; return; }
    api(`/eventos?camera=${atual.id}&size=8&excluir=anpr`).then((r) => {
      // o que chegou desde a última atualização desta câmera ganha destaque por alguns segundos
      const v = vistos.current;
      const chegaram = v.cam === atual.id ? r.items.filter((e) => !v.ids.has(e.id)).map((e) => e.id) : [];
      vistos.current = { cam: atual.id, ids: new Set([...v.ids, ...r.items.map((e) => e.id)]) };
      if (chegaram.length) {
        setNovos((n) => new Set([...n, ...chegaram]));
        setTimeout(() => setNovos((n) => { const m = new Set(n); chegaram.forEach((id) => m.delete(id)); return m; }), 12000);
      }
      setUltimos(r.items);
    }).catch(() => setUltimos([]));
  }, [sel, atual?.hoje.total]); // eslint-disable-line react-hooks/exhaustive-deps

  const aoVivo = (c) => { localStorage.setItem('sv_cam', c.id); nav('/ao-vivo'); };
  const registros = (c) => nav(`/registros?camera=${c.id}`);

  return (
    <>
      <Head crumb="Monitoramento" title="Mapa">
        <div className="segtabs">
          <button className={camada === 'mapa' ? 'on' : ''} onClick={() => setCamada('mapa')}>Mapa</button>
          <button className={camada === 'cinza' ? 'on' : ''} onClick={() => setCamada('cinza')}>Cinza</button>
          <button className={camada === 'satelite' ? 'on' : ''} onClick={() => setCamada('satelite')}>Satélite</button>
        </div>
        <div className="mc-wrap">
          <button className={`btn ${contVis ? 'on' : ''}`} data-cont onClick={() => setShowFiltro(!showFiltro)}><Icon n="chart" />Contadores<Icon n="down" style={{ width: 12, height: 12 }} /></button>
          {showFiltro && <FiltroContadores ans={ans} sel={selecionados} setSel={setContSel} visivel={contVis} setVisivel={setContVis} onClose={() => setShowFiltro(false)} />}
        </div>
        <button className={`btn ${video ? 'on' : ''}`} onClick={() => setVideo(!video)}><Icon n="live" />Vídeo</button>
        <div className="segtabs">
          <button className={tres ? 'on' : ''} onClick={() => setTres(!tres)} title="Prédios em 3D e relevo, com o mapa inclinado">3D</button>
        </div>
      </Head>
      <div className="map-grid">
        <div className="panel map-panel">
          {!dados ? <div className="empty">{erro || 'Carregando…'}</div> : !dados.token ? (
            <div className="map-empty">
              <Icon n="map" />
              <b>Mapa sem chave do Mapbox</b>
              <p>Coloque a chave pública (começa com <span className="mono">pk.</span>) no arquivo <span className="mono">server/.env</span>:</p>
              <pre>MAPBOX_TOKEN=pk.xxxxxxxx</pre>
              <p className="muted">Depois reinicie o servidor (npm run dev).</p>
            </div>
          ) : <div ref={box} className="map-box" />}
          <div ref={area} className="map-ov">
            {contVis && selecionados.length > 0 && dados?.token && (
              <div className="mc-strip">
                <div className="mc-scope">{atual ? `${atual.codigo}` : 'Todas as câmeras'} · hoje</div>
                {ans.filter((a) => selecionados.includes(a.chave)).map((a) => <Contador key={a.chave} a={a} n={contagem[a.chave] || 0} />)}
              </div>
            )}
            {video && dados?.token && <VideoFlutuante cam={camVideo} cams={cams} setCamId={setVidCamId} area={area} onClose={() => setVideo(false)} />}
          </div>
        </div>

        <div className="panel map-side">
          {trAtual ? (
            <>
              <div className="panel-h">
                <button className="btn icon sm" onClick={fecharTrecho} title="Voltar à lista"><Icon n="chevL" /></button>
                Velocidade média
                <span className={`badge st-${trAtual.recente.n ? nivel(trAtual.recente.media, trAtual) : 'mute'}`} style={{ marginLeft: 'auto' }}>{trAtual.recente.n ? `${fmtVel(trAtual.recente.media)} km/h` : 'sem dados'}</span>
              </div>
              <div className="ms-body">
                <div className="ms-head">
                  <b>{trAtual.nome}</b>
                  <small className="vm-rota"><span className="vm-pt">A</span>{trAtual.ent_codigo}<span className="vm-seta" />{fmtKm(trAtual.distancia_m)}<span className="vm-seta" /><span className="vm-pt">B</span>{trAtual.sai_codigo}</small>
                  <small>Limite {trAtual.limite_kmh} km/h · infração acima de {trAtual.limite_kmh + trAtual.tolerancia_kmh} km/h</small>
                </div>
                <div className="ms-kpis">
                  <div><small>Média 15 min</small><b>{fmtVel(trAtual.recente.media)}</b></div>
                  <div><small>A caminho de B</small><b>{trAtual.dentro}</b></div>
                  <div><small>Infrações hoje</small><b>{trAtual.hoje.infracoes}</b></div>
                </div>
                <label className="vm-acomp"><input type="checkbox" checked={verVeic} onChange={(e) => setVerVeic(e.target.checked)} />
                  <span><b>Acompanhar veículos no mapa</b><small>{verVeic && aCamF ? `${aCamF.veiculos.length}${velMin || tiposSel.length ? ` de ${aCamF.total}` : ''} a caminho · posição estimada pelo percurso típico de ${fmtTempo(aCam.tempo_tipico_s)}` : 'Mostra quem passou em A andando pelo trecho até B'}</small></span></label>
                {verVeic && aCam && (
                  <div className="vm-fvel">
                    <small>Velocidade ao passar em A{aCam.com_velocidade ? '' : ' · a câmera A não informou velocidade'}</small>
                    <div className="segtabs sm">
                      <button className={!velMin ? 'on' : ''} onClick={() => setVelMin(0)}>Todos <i>{aCam.total}</i></button>
                      {Object.entries(aCam.acima || {}).map(([v, n]) => (
                        <button key={v} className={velMin === Number(v) ? 'on' : ''} disabled={!aCam.com_velocidade} onClick={() => setVelMin(Number(v))}>≥ {v} <i>{n}</i></button>
                      ))}
                    </div>
                    <small>Tipo de veículo{tiposSel.length ? '' : ' · nenhum marcado = todos'}</small>
                    <div className="vm-tipos">
                      {CATEGORIAS.map(([k, nome]) => {
                        const ic = ICONES[k];
                        return (
                          <button key={k} className={tiposSel.includes(k) ? 'on' : ''} onClick={() => marcaTipo(k)} disabled={!porTipo[k] && !tiposSel.includes(k)} title={nome}>
                            <span className="vm-tipo-ic"><svg viewBox={ic.vb} style={{ height: 22, width: (22 * ic.w) / ic.h }} dangerouslySetInnerHTML={{ __html: ic.svg }} /></span>
                            <span>{nome}</span><i>{porTipo[k]}</i>
                          </button>
                        );
                      })}
                      {tiposSel.length > 0 && <button className="vm-tipos-lp" onClick={() => setTiposSel([])}>limpar</button>}
                    </div>
                    {velMin > 0 && !seguido && (
                      <div className="vm-pot">
                        <b>{aCamF.veiculos.length} passaram em A a {velMin} km/h ou mais</b>
                        <small>Potenciais infratores da velocidade média (limite {trAtual.limite_kmh} km/h). Em vermelho no mapa; clique para acompanhar.</small>
                        {[...aCamF.veiculos].sort((x, y) => (y.vel_a || 0) - (x.vel_a || 0)).slice(0, 8).map((v) => {
                          const f = (v.decorrido_s + (Date.now() - aCamDesde.current) / 1000) / Math.max(aCam.tempo_tipico_s, 1);
                          return (
                            <button key={v.id} onClick={() => seguirRef.current(v)}>
                              <Plate p={v.placa} /><em>{v.vel_a} km/h</em>
                              <span>{f >= 1 ? 'perto de B' : `${((trAtual.distancia_m / 1000) * f).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km de A`}</span>
                            </button>
                          );
                        })}
                        {!aCamF.veiculos.length && <span className="muted">Nenhum agora.</span>}
                      </div>
                    )}
                  </div>
                )}
                {verVeic && aCam && (seguido ? (
                  <div className={`vm-seg ${chegada ? `ok ${chegada.nivel}` : perdido ? 'perdido' : ''}`}>
                    <div className="vm-seg-h"><span className="vm-seg-ic"><Icon n="avgspeed" /></span><Plate p={seguido.placa} /><span className="muted">{seguido.tipo}</span>
                      <button className="btn sm" onClick={() => { setSeguido(null); setChegada(null); }} title="Voltar a ver todos os veículos">Parar de acompanhar</button></div>
                    {chegada ? (
                      <p><b>Chegou em B</b> · média de <b>{fmtVel(chegada.vel)} km/h</b> em {fmtTempo(chegada.tempo)}{chegada.vel > trAtual.limite_kmh + trAtual.tolerancia_kmh ? ' · acima do limite: vira infração' : ''}</p>
                    ) : perdido ? (
                      <p>Saiu do acompanhamento: passou do tempo máximo do trecho sem ser lido em B (pode ter saído da rodovia ou a placa não foi lida).</p>
                    ) : vSeg && (() => {
                      const dec = vSeg.decorrido_s + (Date.now() - aCamDesde.current) / 1000;
                      const f = dec / Math.max(aCam.tempo_tipico_s, 1);
                      const km = (trAtual.distancia_m / 1000) * Math.min(f, 1);
                      const prev = new Date(new Date(vSeg.em).getTime() + aCam.tempo_tipico_s * 1000);
                      return (
                        <div className="vm-seg-g">
                          <div><small>Passou em A</small><b>{fmtT(vSeg.em)}{vSeg.vel_a != null ? ` · ${vSeg.vel_a} km/h` : ''}</b></div>
                          <div><small>No trecho há</small><b>{fmtTempo(dec)}</b></div>
                          <div><small>Posição estimada</small><b>{f >= 1 ? 'perto de B' : `${km.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km`}</b></div>
                          <div><small>Chegada típica em B</small><b>{f >= 1 ? 'atrasado' : fmtT(prev)}</b></div>
                        </div>
                      );
                    })()}
                    {!centralizar && !chegada && !perdido && <button className="btn sm" onClick={() => setCentralizar(true)}><Icon n="map" />Centralizar no veículo</button>}
                    <small className="muted">A posição é estimada pelo tempo típico do trecho: o veículo só é visto de verdade em A e em B.</small>
                  </div>
                ) : (
                  <div className="vm-busca">
                    <input value={buscaPlaca} onChange={(e) => setBuscaPlaca(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="Acompanhar uma placa…" maxLength={7} />
                    {buscaPlaca.length >= 2 && (
                      <div className="vm-busca-l">
                        {aCam.veiculos.filter((v) => v.placa?.includes(buscaPlaca)).slice(0, 6).map((v) => (
                          <button key={v.id} onClick={() => { seguirRef.current(v); setBuscaPlaca(''); }}><Plate p={v.placa} /><span>{v.tipo || ''} · em A às {fmtT(v.em)}</span></button>
                        ))}
                        {!aCam.veiculos.some((v) => v.placa?.includes(buscaPlaca)) && <span className="muted">Nenhum veículo a caminho com essa placa.</span>}
                      </div>
                    )}
                    <small className="muted">ou clique num ponto do mapa</small>
                  </div>
                ))}
                <div className="ms-actions">
                  <button className="btn" onClick={() => nav('/velocidade-media')}><Icon n="avgspeed" />Monitoramento</button>
                  <button className="btn" onClick={() => nav('/registros?chaves=vel_media')}><Icon n="records" />Registros</button>
                </div>
                <h6 className="ms-h">Infrações neste trecho</h6>
                <div className="ms-evs">
                  {vmEvs.map((e) => {
                    const d = typeof e.dados === 'string' ? JSON.parse(e.dados) : e.dados;
                    const v = d.vel_media;
                    return (
                      <button key={e.id} className={`ms-ev ${Number(sp.get('evento')) === e.id ? 'novo' : ''}`} onClick={() => setOpen(e.id)}>
                        {e.imagens?.[1] ? <img src={media(e.imagens[e.imagens.length - 1].url)} alt="" loading="lazy" /> : <span className="noimg" />}
                        <span className="ms-ev-t">
                          <span className="ms-ev-an"><b className="vm-ev-v">{fmtVel(v.velocidade)} km/h</b><span className="muted">em {fmtTempo(v.tempo_s)}</span></span>
                          <span className="ms-ev-l"><Plate p={e.placa} /><small>{fmtT(e.ocorrido_em)} · #{e.id}</small></span>
                        </span>
                      </button>
                    );
                  })}
                  {!vmEvs.length && <p className="muted ms-p">Nenhuma infração registrada.</p>}
                </div>
              </div>
            </>
          ) : !atual ? (
            <>
              <div className="panel-h">Câmeras<span className="r muted">{noMapa.length} de {cams.length} no mapa</span></div>
              <div className="ms-list">
                {cams.map((c) => {
                  const st = estadoDe(c);
                  return (
                    <button key={c.id} className="ms-cam" onClick={() => setSel(c.id)}>
                      <i className={`dot ${st.k}`} />
                      <span className="ms-t"><b>{c.codigo} · {c.nome}</b>
                        <small>{[c.rodovia, c.km != null && `km ${String(c.km).replace('.', ',')}`].filter(Boolean).join(' · ') || '—'}{!temLocal(c) && <em> · sem localização</em>}</small></span>
                      <span className="ms-n"><b>{c.hoje.total}</b><small>hoje</small></span>
                    </button>
                  );
                })}
                {!cams.length && <div className="empty">Nenhuma câmera cadastrada.</div>}
                {trechos.some((t) => t.ativo) && (
                  <>
                    <h6 className="ms-h ms-h-list">Trechos de velocidade média</h6>
                    {trechos.filter((t) => t.ativo).map((t) => {
                      const n = t.recente.n ? nivel(t.recente.media, t) : 'mute';
                      return (
                        <button key={`t${t.id}`} className="ms-cam" onClick={() => { setSel(null); setSelTr(t.id); }}>
                          <i className="vm-traco" style={{ background: COR_NIVEL[n] }} />
                          <span className="ms-t"><b>{t.nome}</b><small>{t.ent_codigo} → {t.sai_codigo} · {fmtKm(t.distancia_m)} · limite {t.limite_kmh}</small></span>
                          <span className="ms-n"><b>{t.recente.n ? fmtVel(t.recente.media) : '—'}</b><small>km/h</small></span>
                        </button>
                      );
                    })}
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="panel-h">
                <button className="btn icon sm" onClick={() => setSel(null)} title="Voltar à lista"><Icon n="chevL" /></button>
                {atual.codigo}
                <span className={`badge st-${estadoDe(atual).k === 'off' ? 'mute' : estadoDe(atual).k}`} style={{ marginLeft: 'auto' }}>{estadoDe(atual).t}</span>
              </div>
              <div className="ms-body">
                <div className="ms-head">
                  <b>{atual.nome}</b>
                  <small>{[atual.rodovia, atual.km != null && `km ${String(atual.km).replace('.', ',')}`, atual.pista].filter(Boolean).join(' · ') || 'Local não informado'}</small>
                  {temLocal(atual)
                    ? <small className="mono muted">{atual.latitude.toFixed(6)}, {atual.longitude.toFixed(6)}</small>
                    : <small className="ms-warn">Sem latitude/longitude — informe em Câmeras para aparecer no mapa.</small>}
                </div>
                {atual.acesso === 'itscam_sat' ? (
                  <>
                    <div className="ms-sat">
                      <div className="sat-ns" style={{ '--ns': NS_COR[sat[atual.id]?.nivel] || 'var(--dim)' }}><b>{sat[atual.id]?.nivel || '—'}</b><small>nível de serviço</small></div>
                      <div><small>Fluxo agora</small><b>{sat[atual.id] ? sat[atual.id].fluxo_h.toLocaleString('pt-BR') : '—'}</b><span>veíc./h</span></div>
                      <div><small>Velocidade</small><b>{sat[atual.id]?.vel ?? '—'}</b><span>km/h</span></div>
                      <div><small>Colados</small><b>{sat[atual.id]?.colados2 != null ? `${sat[atual.id].colados2}%` : '—'}</b><span>&lt; 2 s</span></div>
                    </div>
                    <div className="ms-actions"><button className="btn pri" onClick={() => { localStorage.setItem('sv_sat_cam', atual.id); nav('/trafego'); }}><Icon n="traffic" />Abrir Tráfego (SAT)</button></div>
                    <p className="muted ms-p">Câmera SAT: estatística por veículo (faixa, classe, velocidade, comprimento, headway e gap), sem placa nem imagem. Últimos 15 min.</p>
                  </>
                ) : (<>
                <div className="ms-kpis">
                  <div><small>Detecções hoje</small><b>{atual.hoje.total}</b></div>
                  <div><small>Aguardando validação</small><b>{atual.hoje.aguardando}</b></div>
                  <div><small>Última</small><b>{atual.hoje.ultimo ? fmtT(atual.hoje.ultimo) : '—'}</b></div>
                </div>
                <div className="ms-actions">
                  <button className="btn" onClick={() => aoVivo(atual)}><Icon n="live" />Ao vivo</button>
                  <button className="btn" onClick={() => registros(atual)}><Icon n="records" />Registros</button>
                </div>
                <h6 className="ms-h">Analíticos hoje</h6>
                {atual.hoje.analiticos.length ? (
                  <div className="ms-ans">
                    {atual.hoje.analiticos.map((a) => (
                      <div key={a.chave || '-'}><AnBadge chave={a.chave} nome={a.nome} grupo={a.grupo} /><b>{a.n}</b></div>
                    ))}
                  </div>
                ) : <p className="muted ms-p">Nenhuma detecção hoje.</p>}
                <h6 className="ms-h">Últimas infrações<span className="muted"> (sem ANPR)</span></h6>
                <div className="ms-evs">
                  {ultimos.map((e) => (
                    <button key={e.id} className={`ms-ev ${novos.has(e.id) ? 'novo' : ''}`} onClick={() => setOpen(e.id)}>
                      {e.imagens?.[0] ? <img src={media(e.imagens[0].url)} alt="" loading="lazy" /> : <span className="noimg" />}
                      <span className="ms-ev-t">
                        <span className="ms-ev-an"><AnBadge chave={e.chave} nome={e.analitico_nome} grupo={e.analitico_grupo} />{novos.has(e.id) && <em className="ms-novo">novo</em>}</span>
                        <span className="ms-ev-l"><Plate p={e.placa} /><small>{fmtT(e.ocorrido_em)} · #{e.id}</small></span>
                      </span>
                    </button>
                  ))}
                  {!ultimos.length && <p className="muted ms-p">Sem registros.</p>}
                </div>
                </>)}
              </div>
            </>
          )}
        </div>
      </div>
      {open && <EventModal id={open} ids={(trAtual ? vmEvs : ultimos).map((e) => e.id)} onClose={() => setOpen(null)} />}
    </>
  );
}
