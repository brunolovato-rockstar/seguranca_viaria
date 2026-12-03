// Histórico do veículo: digita a placa e vê tudo dela — identidade, onde e quando passou, infrações e fotos.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { api, media } from '../api.js';
import { useApp } from '../App.jsx';
import { AnBadge, Head, Icon, Plate, fmtD, fmtDT, fmtT } from '../ui.jsx';
import EventModal from '../components/EventModal.jsx';
import { Card, useTip, useWidth } from './Dashboard.jsx';

const fN = (n) => (n == null ? '—' : Number(n).toLocaleString('pt-BR'));
const ehInfracao = (it) => it.tipo_item === 'registro' && Number(it.analitico_infracao) === 1;
const limpa = (p) => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

export default function Veiculo() {
  const { placa: param } = useParams();
  const nav = useNavigate();
  const [busca, setBusca] = useState(param || '');
  const [sug, setSug] = useState([]);
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [filtro, setFiltro] = useState('todos');
  const [aberto, setAberto] = useState(null);

  useEffect(() => {
    setBusca(param || ''); setD(null); setErro(''); setFiltro('todos');
    if (!param) return;
    setCarregando(true);
    api(`/veiculos/${encodeURIComponent(param)}`).then(setD).catch((e) => setErro(e.message)).finally(() => setCarregando(false));
  }, [param]);

  // sugestões enquanto digita (a partir de 3 caracteres)
  useEffect(() => {
    const t = limpa(busca);
    if (t.length < 3 || t === param) { setSug([]); return undefined; }
    const id = setTimeout(() => api(`/veiculos?q=${t}`).then((r) => setSug(r.itens)).catch(() => {}), 250);
    return () => clearTimeout(id);
  }, [busca, param]);

  const ir = (p) => { const t = limpa(p); setSug([]); if (t) nav(`/veiculo/${t}`); };
  const itens = useMemo(() => (d?.itens || []).filter((it) => filtro === 'todos' || ehInfracao(it)), [d, filtro]);
  const ids = useMemo(() => itens.filter((it) => it.tipo_item === 'registro').map((it) => it.id), [itens]);
  const porDia = useMemo(() => {
    const m = new Map();
    for (const it of itens) { const k = fmtD(it.ocorrido_em); if (!m.has(k)) m.set(k, []); m.get(k).push(it); }
    return [...m.entries()];
  }, [itens]);

  return (
    <>
      <Head crumb="Monitoramento" title="Histórico do veículo">
        <form className="vc-busca" onSubmit={(e) => { e.preventDefault(); ir(busca); }}>
          <Icon n="plate" />
          <input value={busca} onChange={(e) => setBusca(e.target.value.toUpperCase())} placeholder="Digite a placa (ex.: ABC1D23)" maxLength={8} autoFocus={!param} />
          <button className="btn pri">Buscar</button>
          {sug.length > 0 && (
            <div className="vc-sug">
              {sug.map((s) => (
                <button type="button" key={s.placa} onClick={() => ir(s.placa)}>
                  <Plate p={s.placa} /><span>{fN(s.n)} registro{s.n === 1 ? '' : 's'}{s.infracoes ? ` · ${fN(s.infracoes)} infraç${s.infracoes === 1 ? 'ão' : 'ões'}` : ''}</span><small>último {fmtDT(s.ultima)}</small>
                </button>
              ))}
            </div>
          )}
        </form>
      </Head>

      {!param && <div className="panel vc-vazio"><Icon n="plate" /><b>Consulte uma placa</b><span>Veja todas as passagens e infrações do veículo: onde, quando, fotos e vídeos. Também dá para abrir daqui a partir de qualquer registro (botão "Histórico da placa").</span></div>}
      {param && carregando && <div className="panel empty">Carregando…</div>}
      {erro && <div className="db-err">{erro}</div>}
      {d && !d.encontrado && (
        <div className="panel vc-vazio">
          <Plate p={d.placa} lg /><b>Nenhum registro desta placa</b>
          {d.parecidas?.length > 0 ? <><span>Placas parecidas com registros:</span><div className="vc-parecidas">{d.parecidas.map((p) => <button key={p.placa} onClick={() => ir(p.placa)}><Plate p={p.placa} /><small>{fN(p.n)}</small></button>)}</div></>
            : <span>Confira a digitação. Leituras de placa sem infração só ficam guardadas se "Salvar todas as leituras de placa" estiver ligado em Configurações.</span>}
        </div>
      )}

      {d?.encontrado && (
        <div className="db">
          <Identidade d={d} />
          <div className="db-row r3">
            <Card title="Onde passou" sub={`${d.resumo.cameras} câmera${d.resumo.cameras === 1 ? '' : 's'}`}><MapaVeiculo cams={d.porCamera} /></Card>
            <Card title="Infrações por tipo" sub={d.resumo.infracoes ? `${fN(d.resumo.infracoes)} no total` : 'nenhuma infração'}>
              {d.porAnalitico.length ? (
                <div className="vc-an">{d.porAnalitico.map((a) => <div key={a.chave}><AnBadge chave={a.chave} nome={a.nome} grupo={a.grupo} /><b>{fN(a.n)}</b></div>)}</div>
              ) : <div className="db-empty">Só passagens, sem infração.</div>}
            </Card>
            <Card title="Em que horário passa" sub="passagens por hora do dia · vermelho = infrações"><Horas h={d.porHora} /></Card>
          </div>

          <Card title="Linha do tempo" sub={`${fN(itens.length)} de ${fN(d.resumo.total)}${d.resumo.limitado ? ' · mostrando os 1.000 mais recentes' : ''}`}
            right={<div className="segtabs sm"><button className={filtro === 'todos' ? 'on' : ''} onClick={() => setFiltro('todos')}>Tudo</button><button className={filtro === 'inf' ? 'on' : ''} onClick={() => setFiltro('inf')}>Só infrações</button></div>}>
            <div className="vc-tl">
              {porDia.map(([dia, lista]) => (
                <div key={dia} className="vc-dia">
                  <div className="vc-dia-h">{dia}<span>{lista.length} {lista.length === 1 ? 'item' : 'itens'}</span></div>
                  {lista.map((it) => {
                    const img = it.imagens?.find((i) => i.tipo === 'evento' || i.tipo === 'composta') || it.imagens?.[0];
                    const clicavel = it.tipo_item === 'registro';
                    return (
                      <div key={it.id} className={`vc-it ${ehInfracao(it) ? 'inf' : ''} ${clicavel ? 'click' : ''}`} onClick={() => clicavel && setAberto(it.id)}>
                        <span className="vc-h mono">{fmtT(it.ocorrido_em)}</span>
                        <div className="vc-im" style={{ backgroundImage: img ? `url(${media(img.url)})` : 'none' }}>{it.clipe_url && <span className="im-vid" title="Tem vídeo"><Icon n="film" /></span>}</div>
                        <div className="vc-o">
                          {ehInfracao(it) ? <AnBadge chave={it.chave} nome={it.analitico_nome} grupo={it.analitico_grupo} />
                            : <span className="badge st-mute">{it.tipo_item === 'passagem' ? 'Passagem (LPR não salvo)' : 'Leitura de placa'}</span>}
                          <small>{it.camera_codigo} · {it.camera_nome}{it.camera_rodovia ? ` · ${it.camera_rodovia}${it.camera_km != null ? ` km ${String(it.camera_km).replace('.', ',')}` : ''}` : ''}</small>
                        </div>
                        <span className="vc-v">{it.velocidade != null ? `${it.velocidade} km/h` : ''}{it.faixa != null ? <small>faixa {it.faixa}</small> : null}</span>
                        <span className="vc-s">{ehInfracao(it) && <span className={`badge ${it.status_validacao === 'validado' ? 'st-ok' : it.status_validacao === 'descartado' ? 'st-mute' : 'st-warn'}`}>{it.status_validacao === 'aguardando' ? 'aguardando validação' : it.status_validacao}</span>}</span>
                        {clicavel ? <Icon n="chevR" /> : <span />}
                      </div>
                    );
                  })}
                </div>
              ))}
              {!itens.length && <div className="db-empty">Nada com este filtro.</div>}
            </div>
            {d.resumo.passagens_sem_registro > 0 && <p className="vc-nota">Passagens "LPR não salvo" vêm da base da velocidade média, que guarda as placas por pouco tempo e sem foto.</p>}
          </Card>
        </div>
      )}
      {aberto && <EventModal id={aberto} ids={ids} onClose={() => setAberto(null)}
        onChange={(ev) => setD((x) => x && ({ ...x, itens: x.itens.map((i) => (i.id === ev.id ? { ...i, ...ev, tipo_item: 'registro' } : i)) }))} />}
    </>
  );
}

function Identidade({ d }) {
  const r = d.resumo, id = d.identidade;
  const desc = [id.tipo, id.marca, id.modelo, id.cor].filter(Boolean).join(' · ');
  return (
    <section className="panel vc-id">
      <div className="vc-foto" style={{ backgroundImage: id.foto ? `url(${media(id.foto)})` : 'none' }}>{!id.foto && <span>sem foto</span>}</div>
      <div className="vc-id-t">
        <Plate p={d.placa} lg />
        <b>{desc || 'Veículo sem classificação'}</b>
        <span>Visto pela primeira vez em <b>{fmtDT(r.primeira)}</b> · última vez em <b>{fmtDT(r.ultima)}</b></span>
        {r.placas_corrigidas > 0 && <small>{r.placas_corrigidas} registro{r.placas_corrigidas === 1 ? '' : 's'} com a placa corrigida pelo agente para esta</small>}
      </div>
      <div className="vc-kpis">
        <div><small>Passagens</small><b>{fN(r.total)}</b></div>
        <div className={r.infracoes ? 'bad' : ''}><small>Infrações</small><b>{fN(r.infracoes)}</b><span>{fN(r.validadas)} validadas · {fN(r.aguardando)} aguardando</span></div>
        <div><small>Câmeras</small><b>{fN(r.cameras)}</b></div>
        <div><small>Velocidade</small><b>{r.vel_media != null ? `${r.vel_media}` : '—'}<i> km/h</i></b><span>{r.vel_max != null ? `máxima ${r.vel_max} km/h` : 'sem medição'}</span></div>
      </div>
    </section>
  );
}

function Horas({ h }) {
  const [ref, w] = useWidth();
  const [show, hide, tip] = useTip();
  const H = 170, L = 6, B = 20, T = 6;
  const max = Math.max(1, ...h.map((x) => x.n));
  const bw = (w - L) / 24, bwr = Math.max(3, Math.min(18, bw * 0.7));
  const y = (v) => T + (1 - v / max) * (H - T - B);
  return (
    <div ref={ref} className="db-plot" onMouseLeave={hide}>
      <svg width={w} height={H}>
        <line className="db-grid" x1={L} x2={w} y1={y(0)} y2={y(0)} />
        {h.map((x, i) => (
          <g key={i} onMouseMove={(e) => show(e, <><b>{String(i).padStart(2, '0')}h</b><div>{fN(x.n)} passage{x.n === 1 ? 'm' : 'ns'}{x.infracoes ? ` · ${fN(x.infracoes)} infraç${x.infracoes === 1 ? 'ão' : 'ões'}` : ''}</div></>)}>
            <rect x={L + i * bw} y={0} width={bw} height={H} fill="transparent" />
            {x.n > 0 && <rect x={L + i * bw + (bw - bwr) / 2} y={y(x.n)} width={bwr} height={y(0) - y(x.n)} fill="#7F93AC" rx="2" />}
            {x.infracoes > 0 && <rect x={L + i * bw + (bw - bwr) / 2} y={y(x.infracoes)} width={bwr} height={y(0) - y(x.infracoes)} fill="#C2363B" rx="2" />}
            {i % 3 === 0 && <text className="db-ax" x={L + i * bw + bw / 2} y={H - 5} textAnchor="middle">{i}h</text>}
          </g>
        ))}
      </svg>
      {tip}
    </div>
  );
}

/** Mapa com as câmeras por onde a placa passou (tamanho do círculo = quantidade). */
function MapaVeiculo({ cams }) {
  const { mode } = useApp();
  const box = useRef(null);
  const [token, setToken] = useState(undefined);
  const pts = cams.filter((c) => c.latitude != null && c.longitude != null);
  useEffect(() => { api('/mapa').then((r) => setToken(r.token || '')).catch(() => setToken('')); }, []);
  useEffect(() => {
    if (!token || !box.current || !pts.length) return undefined;
    mapboxgl.accessToken = token;
    const m = new mapboxgl.Map({ container: box.current, style: mode === 'night' ? 'mapbox://styles/mapbox/dark-v11' : 'mapbox://styles/mapbox/light-v11',
      center: [pts[0].longitude, pts[0].latitude], zoom: 12, attributionControl: false });
    const max = Math.max(...pts.map((c) => c.n));
    for (const c of pts) {
      const el = document.createElement('div');
      el.className = `vc-mk ${c.infracoes ? 'inf' : ''}`;
      const s = 26 + Math.round(18 * (c.n / max));
      el.style.width = `${s}px`; el.style.height = `${s}px`;
      el.textContent = c.n > 999 ? '999+' : String(c.n);
      el.title = `${c.codigo} · ${c.nome}\n${c.n} passagens · ${c.infracoes} infrações\núltima: ${fmtDT(c.ultima)}`;
      new mapboxgl.Marker({ element: el }).setLngLat([c.longitude, c.latitude]).addTo(m);
    }
    if (pts.length > 1) {
      const b = new mapboxgl.LngLatBounds();
      pts.forEach((c) => b.extend([c.longitude, c.latitude]));
      m.fitBounds(b, { padding: 50, maxZoom: 15, duration: 0 });
    }
    return () => m.remove();
  }, [token, mode, JSON.stringify(pts.map((c) => [c.camera_id, c.n]))]); // eslint-disable-line react-hooks/exhaustive-deps

  const lista = (
    <div className="vc-cams">{cams.map((c) => <div key={c.camera_id}><b>{c.codigo}</b><span>{c.nome}</span><small>{fN(c.n)}{c.infracoes ? ` · ${fN(c.infracoes)} inf.` : ''}</small></div>)}</div>
  );
  if (token === undefined) return <div className="db-plot empty">Carregando…</div>;
  if (!token || !pts.length) return lista;
  return <div ref={box} className="vc-mapa" />;
}
