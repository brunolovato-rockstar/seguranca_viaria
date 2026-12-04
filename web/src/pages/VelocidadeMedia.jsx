// Velocidade média: placa lida na câmera de entrada (A) e na de saída (B) de um trecho.
// Abas: Monitoramento (ao vivo) e Trechos (cadastro).
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, media } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { Head, Icon, Plate, fmtD, fmtT } from '../ui.jsx';
import ImageZoom, { ZoomBox } from '../components/ImageZoom.jsx';
import EventModal from '../components/EventModal.jsx';

export const fmtKm = (m) => (m == null ? '—' : `${(m / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`);
export const fmtVel = (v) => (v == null ? '—' : Math.round(v).toLocaleString('pt-BR'));
export const fmtTempo = (s) => {
  if (s == null) return '—';
  const m = Math.floor(s / 60), r = Math.round(s % 60);
  return m ? `${m} min ${String(r).padStart(2, '0')} s` : `${r} s`;
};
/** Tempo máximo sugerido: o trecho percorrido a 40 km/h (mínimo 30 min). */
export const tempoSugerido = (m) => Math.max(30, Math.ceil(((Number(m) || 0) / 1000 / 40) * 60 / 5) * 5);
/** Tempo máximo curto demais: carros a 40 km/h expiram antes de chegar em B. */
export const tempoCurto = (t) => Number(t.tempo_max_min) < ((Number(t.distancia_m) || 0) / 1000 / 40) * 60;
/** O traçado salvo ainda começa e termina nas câmeras? (a localização da câmera pode ter mudado depois) */
export const tracadoOk = (t) => {
  const g = t.geometria;
  if (!g || g.length < 2 || t.ent_lat == null || t.sai_lat == null) return true;
  return haversine(g[0], [t.ent_lng, t.ent_lat]) < 500 && haversine(g[g.length - 1], [t.sai_lng, t.sai_lat]) < 500;
};
/** ok = até o limite · warn = acima do limite, dentro da tolerância · bad = infração */
export const nivel = (v, t) => (v == null ? 'mute' : v > t.limite_kmh + t.tolerancia_kmh ? 'bad' : v > t.limite_kmh ? 'warn' : 'ok');

export default function VelocidadeMedia() {
  const [sp, setSp] = useSearchParams();
  const aba = sp.get('aba') === 'trechos' ? 'trechos' : 'monitor';
  const [trechos, setTrechos] = useState(null);
  const load = useCallback(() => api('/trechos').then(setTrechos).catch(() => setTrechos([])), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { // números ao vivo
    let t = null;
    const later = () => { clearTimeout(t); t = setTimeout(load, 1200); };
    bus.addEventListener('vm_par', later);
    const iv = setInterval(load, 30000);
    return () => { clearTimeout(t); clearInterval(iv); bus.removeEventListener('vm_par', later); };
  }, [load]);

  return (
    <>
      <Head crumb="Monitoramento" title="Velocidade Média">
        <div className="segtabs">
          <button className={aba === 'monitor' ? 'on' : ''} onClick={() => setSp({})}>Monitoramento</button>
          <button className={aba === 'trechos' ? 'on' : ''} onClick={() => setSp({ aba: 'trechos' })}>Trechos</button>
        </div>
      </Head>
      {!trechos ? <div className="empty">Carregando…</div>
        : aba === 'trechos' ? <Trechos trechos={trechos} reload={load} />
          : <Monitor trechos={trechos.filter((t) => t.ativo)} irCadastro={() => setSp({ aba: 'trechos' })} />}
    </>
  );
}

/* ---------------------------------------------------------------- Monitoramento */

function Monitor({ trechos, irCadastro }) {
  const { pode } = useApp();
  if (!trechos.length) {
    return (
      <div className="panel vm-vazio">
        <Icon n="speed" />
        <b>Nenhum trecho de velocidade média</b>
        <p>Um trecho liga duas câmeras já cadastradas: a placa lida na entrada e depois na saída dá a velocidade média entre elas.</p>
        {pode('velocidade_media', 'agir') && <button className="btn pri" onClick={irCadastro}><Icon n="plus" />Cadastrar trecho</button>}
      </div>
    );
  }
  return <div className="vm-lista">{trechos.map((t) => <CartaoTrecho key={t.id} t={t} />)}</div>;
}

function CartaoTrecho({ t }) {
  const nav = useNavigate();
  const [pares, setPares] = useState([]);
  const [novos, setNovos] = useState(() => new Set());
  const [open, setOpen] = useState(null);
  const [par, setPar] = useState(null); // veículo pareado sem infração
  const abrir = (p) => (p.evento_id ? setOpen(p.evento_id) : setPar(p.id));
  const load = useCallback(() => api(`/trechos/${t.id}/pares?limit=500`).then(setPares).catch(() => {}), [t.id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const on = (e) => {
      const p = e.detail?.par;
      if (!p || p.trecho_id !== t.id) return;
      setPares((l) => [p, ...l.filter((x) => x.id !== p.id)].slice(0, 500));
      setNovos((n) => new Set([...n, p.id]));
      setTimeout(() => setNovos((n) => { const m = new Set(n); m.delete(p.id); return m; }), 10000);
    };
    bus.addEventListener('vm_par', on);
    return () => bus.removeEventListener('vm_par', on);
  }, [t.id]);

  const rec = t.recente;
  const nv = nivel(rec.media, t);
  const situacao = rec.n === 0 ? { k: 'mute', txt: 'Sem veículos nos últimos 15 min' }
    : nv === 'bad' ? { k: 'bad', txt: 'Média acima do limite' } : nv === 'warn' ? { k: 'warn', txt: 'Média no limite' } : { k: 'ok', txt: 'Dentro do limite' };
  const lista = pares.slice(0, 12);
  const ids = lista.filter((p) => p.evento_id).map((p) => p.evento_id);

  return (
    <section className="panel vm-card">
      <header className="vm-h">
        <div className="vm-tt">
          <b>{t.nome}</b>
          <span className="vm-rota">
            <span className="vm-pt">A</span>{t.ent_codigo}<span className="vm-seta" />{fmtKm(t.distancia_m)}<span className="vm-seta" /><span className="vm-pt">B</span>{t.sai_codigo}
            <span className="muted"> · limite {t.limite_kmh} km/h (+{t.tolerancia_kmh})</span>
          </span>
        </div>
        <span className={`badge st-${situacao.k}`}>{situacao.txt}</span>
        <div className="vm-acts">
          <button className="btn sm" onClick={() => nav(`/mapa?trecho=${t.id}`)}><Icon n="map" />Mapa</button>
          <button className="btn sm" onClick={() => nav('/registros?chaves=vel_media')}><Icon n="records" />Infrações</button>
        </div>
      </header>

      <div className="vm-body">
        <div className="vm-kpis">
          <div className={`vm-big ${nv}`}>
            <small>Velocidade média · 15 min</small>
            <b>{fmtVel(rec.media)}<i>km/h</i></b>
            <span>{rec.n} veículo{rec.n === 1 ? '' : 's'} · percurso {fmtTempo(rec.tempo_medio)}</span>
          </div>
          <div className="vm-k" title={`${t.aguardando} placas de A ainda sem par até o tempo máximo (${t.tempo_max_min} min). Quem passou do tempo normal de percurso quase certamente saiu da via e não conta mais.`}>
            <small>A caminho de B</small><b>{t.dentro}</b>
            <span>passaram em A há até {fmtTempo(t.tempo_ref_s)} · percurso típico {fmtTempo(t.tempo_tipico_s)}</span></div>
          <div className="vm-k"><small>Pareados hoje</small><b>{t.hoje.pares}</b><span>{t.hoje.taxa_pareamento != null ? `${t.hoje.taxa_pareamento}% das placas de A` : '—'}</span></div>
          <div className="vm-k"><small>V85 hoje</small><b>{fmtVel(t.hoje.v85)}</b><span>média {fmtVel(t.hoje.media)} · máx {fmtVel(t.hoje.max)} km/h</span></div>
          <div className={`vm-k ${t.hoje.infracoes ? 'bad' : ''}`}><small>Infrações hoje</small><b>{t.hoje.infracoes}</b><span>acima de {t.limite_kmh + t.tolerancia_kmh} km/h</span></div>
        </div>

        <Dispersao pares={pares} t={t} novos={novos} onPick={abrir} />

        <div className="vm-tab">
          <div className="vm-tab-h">Últimos veículos pareados<span className="muted">ao vivo · clique para ver as passagens</span></div>
          <table>
            <thead><tr><th>Placa</th><th>Entrada (A)</th><th>Saída (B)</th><th>Percurso</th><th>Velocidade média</th><th>Situação</th></tr></thead>
            <tbody>
              {lista.map((p) => {
                const n = nivel(p.vel_media, t);
                const w = Math.min(100, (p.vel_media / ((t.limite_kmh + t.tolerancia_kmh) * 1.6)) * 100);
                return (
                  <tr key={p.id} className={`${novos.has(p.id) ? 'vm-novo' : ''} click`} onClick={() => abrir(p)} title="Ver as duas passagens">
                    <td><Plate p={p.placa} />{p.aproximado ? <span className="vm-aprox" title={`Lida na entrada como ${p.placa_entrada || '?'}`}>≈ {p.placa_entrada}</span> : null}</td>
                    <td className="mono">{fmtT(p.entrada_em)}</td>
                    <td className="mono">{fmtT(p.saida_em)}</td>
                    <td className="mono">{fmtTempo(p.tempo_s)}</td>
                    <td><span className={`vm-vel ${n}`}><span className="vm-bar"><i style={{ width: `${w}%` }} /></span><b>{fmtVel(p.vel_media)}</b> km/h</span></td>
                    <td>{p.evento_id ? <span className="badge st-bad">Infração #{p.evento_id}</span>
                      : p.excesso ? <span className="badge st-warn" title="O analítico Velocidade média está com a gravação desligada">Excesso (não gravado)</span>
                        : n === 'warn' ? <span className="badge st-warn">Na tolerância</span> : <span className="badge st-ok">OK</span>}</td>
                  </tr>
                );
              })}
              {!lista.length && <tr><td colSpan={6} className="empty">Nenhum veículo pareado ainda. Assim que uma placa lida em {t.ent_codigo} passar por {t.sai_codigo}, ela aparece aqui.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {open && <EventModal id={open} ids={ids} onClose={() => setOpen(null)} />}
      {par && <ParModal id={par} ids={lista.map((p) => p.id)} onClose={() => setPar(null)} onInfracao={(id) => { setPar(null); setOpen(id); }} />}
    </section>
  );
}

/** Cada ponto é um veículo pareado na última hora: altura = velocidade média; linhas = limite e limite + tolerância. */
function Dispersao({ pares, t, novos, onPick }) {
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => { const iv = setInterval(() => setAgora(Date.now()), 15000); return () => clearInterval(iv); }, []);
  const [hover, setHover] = useState(null);
  const [min, setMin] = useState(15);
  const W = 640, H = 230, L = 34, R = 8, T = 10, B = 20;
  const janela = min * 60000;
  const pts = pares.filter((p) => agora - new Date(p.saida_em) <= janela);
  const lim = t.limite_kmh, tol = lim + t.tolerancia_kmh;
  const ymax = Math.max(lim * 1.7, ...pts.map((p) => p.vel_media + 10));
  const x = (ts) => L + ((new Date(ts) - (agora - janela)) / janela) * (W - L - R);
  const y = (v) => T + (1 - v / ymax) * (H - T - B);
  const ticksY = [0, lim / 2, lim, Math.round(ymax / 10) * 10].filter((v, i, a) => a.indexOf(v) === i && v <= ymax);
  const ticksX = [1, 0.75, 0.5, 0.25, 0].map((f) => Math.round(min * f));
  return (
    <div className="vm-disp">
      <div className="vm-tab-h">Velocidade de cada veículo<span className="muted">{pts.length} veículos · clique num ponto para ver o veículo</span>
        <span className="segtabs xs">{[15, 60, 180].map((m) => <button key={m} className={min === m ? 'on' : ''} onClick={() => setMin(m)}>{m < 60 ? `${m} min` : `${m / 60} h`}</button>)}</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} className="vm-svg" onMouseLeave={() => setHover(null)}>
        <rect x={L} y={y(ymax)} width={W - L - R} height={y(tol) - y(ymax)} className="vm-zona-bad" />
        <rect x={L} y={y(tol)} width={W - L - R} height={y(lim) - y(tol)} className="vm-zona-warn" />
        {ticksY.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="vm-grid" /><text x={L - 5} y={y(v) + 3} className="vm-ax" textAnchor="end">{v}</text></g>)}
        {ticksX.map((m) => <text key={m} x={x(agora - m * 60000)} y={H - 5} className="vm-ax" textAnchor={m === 0 ? 'end' : m === min ? 'start' : 'middle'}>{m ? (m >= 60 && m % 60 === 0 ? `-${m / 60} h` : `-${m} min`) : 'agora'}</text>)}
        <line x1={L} x2={W - R} y1={y(lim)} y2={y(lim)} className="vm-lim" />
        <text x={L + 4} y={y(lim) - 4} className="vm-lim-t">limite {lim} km/h</text>
        {pts.map((p) => {
          const n = nivel(p.vel_media, t);
          return (
            <circle key={p.id} cx={x(p.saida_em)} cy={y(p.vel_media)} r={novos.has(p.id) ? 6 : 4} className={`vm-dot ${n} ${novos.has(p.id) ? 'novo' : ''} click`}
              onMouseEnter={() => setHover(p)} onClick={() => onPick(p)} />
          );
        })}
        {hover && (
          <g transform={`translate(${Math.min(x(hover.saida_em) + 8, W - 150)},${Math.max(y(hover.vel_media) - 34, 4)})`} className="vm-tip">
            <rect width="140" height="30" rx="3" />
            <text x="7" y="13">{hover.placa} · {fmtVel(hover.vel_media)} km/h</text>
            <text x="7" y="25" className="s">{fmtT(hover.saida_em)} · {fmtTempo(hover.tempo_s)}</text>
          </g>
        )}
        {!pts.length && <text x={W / 2} y={H / 2} textAnchor="middle" className="vm-ax">Sem veículos pareados neste período</text>}
      </svg>
    </div>
  );
}

/** Detalhe de um veículo pareado: entrada e saída, percurso e velocidade (com ou sem infração). */
function ParModal({ id, ids = [], onClose, onInfracao }) {
  const nav = useNavigate();
  const [cur, setCur] = useState(id);
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const [zoom, setZoom] = useState(null);
  useEffect(() => { setD(null); setErro(''); api(`/trechos/pares/${cur}`).then(setD).catch((e) => setErro(e.message)); }, [cur]);
  const pos = ids.indexOf(cur);
  const prev = pos > 0 ? ids[pos - 1] : null;
  const next = pos >= 0 && pos < ids.length - 1 ? ids[pos + 1] : null;
  useEffect(() => {
    const k = (e) => {
      if (zoom != null) return;
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && prev) setCur(prev);
      if (e.key === 'ArrowRight' && next) setCur(next);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [prev, next, onClose, zoom]);
  const n = d ? nivel(d.vel_media, d) : 'mute';
  const fotos = d ? [d.entrada, d.saida].map((p, i) => p.imagens?.[0] && { src: media(p.imagens[0]), label: `${i ? 'Saída (B)' : 'Entrada (A)'} · ${p.camera_codigo} · ${fmtT(p.em)}` }).filter(Boolean) : [];
  const sit = !d ? null : d.evento_id ? { k: 'bad', t: `Infração #${d.evento_id}` } : d.excesso ? { k: 'warn', t: 'Excesso (não gravado)' } : n === 'warn' ? { k: 'warn', t: 'Na tolerância' } : { k: 'ok', t: 'Dentro do limite' };
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mwrap">
        <button className="navarrow l" disabled={!prev} onClick={() => setCur(prev)} title="Anterior (←)"><Icon n="chevL" /></button>
        <button className="navarrow r" disabled={!next} onClick={() => setCur(next)} title="Próximo (→)"><Icon n="chevR" /></button>
        <div className="modal">
          {!d ? <div className="empty">{erro || 'Carregando…'}</div> : (
            <>
              <div className="panel-h vm-par-h">
                <Icon n="avgspeed" />
                <span>Veículo pareado · <Plate p={d.saida.placa || d.placa} /></span>
                <span className={`badge st-${sit.k}`}>{sit.t}</span>
                <span className="r">{pos >= 0 && <span className="muted">{pos + 1} de {ids.length}</span>}<button className="btn icon" onClick={onClose}>✕</button></span>
              </div>
              <div className="vm-res" style={{ '--vmc': `var(--${n === 'mute' ? 'dim' : n})` }}>
                <div className="vm-res-v vm-res-n"><small>Velocidade média</small><b>{fmtVel(d.vel_media)}<i>km/h</i></b><span>limite {d.limite_kmh} km/h · infração acima de {d.limite_kmh + d.tolerancia_kmh}</span></div>
                <div><small>Trecho</small><b>{d.trecho_nome}</b><span>{d.rodovia || ''}</span></div>
                <div><small>Distância</small><b>{fmtKm(d.distancia_m)}</b><span>entre A e B</span></div>
                <div><small>Percurso</small><b>{fmtTempo(d.tempo_s)}</b><span>{fmtT(d.entrada_em)} → {fmtT(d.saida_em)}</span></div>
                {d.evento_id
                  ? <button className="btn pri" onClick={() => onInfracao(d.evento_id)}><Icon n="records" />Abrir infração</button>
                  : <button className="btn" onClick={() => { onClose(); nav(`/mapa?trecho=${d.trecho_id}`); }}><Icon n="map" />Mapa</button>}
              </div>
              {!!d.aproximado && <div className="vm-aprox-band"><b>Pareamento aproximado:</b> lida como <span className="mono">{d.entrada.placa}</span> na entrada e <span className="mono">{d.saida.placa}</span> na saída (1 caractere diferente).</div>}
              <div className="vm-pts">
                {[['A', 'Entrada', d.entrada, 0], ['B', 'Saída', d.saida, 1]].map(([k, nome, p, i]) => (
                  <div key={k} className="vm-pt-col">
                    <div className="vm-pt-h"><span className="vm-pt">{k}</span><b>{nome}</b><span className="muted">{p.camera_codigo}{p.em && ` · ${fmtD(p.em)} ${fmtT(p.em)}`}{p.faixa != null && ` · faixa ${p.faixa}`}</span>
                      {p.evento_id && <button className="btn sm" onClick={() => onInfracao(p.evento_id)}>Registro #{p.evento_id}<Icon n="chevR" /></button>}</div>
                    {p.imagens?.[0]
                      ? <ZoomBox src={media(p.imagens[0])} alt={nome} onFull={() => setZoom(fotos.length > 1 ? i : 0)} />
                      : <div className="vm-semfoto"><Icon n="capture" /><span>{p.apagada ? 'Passagem já apagada (mais de 48 h)' : 'Foto não guardada'}</span><small>Fora de infração, a foto fica só no cache temporário e é apagada depois do tempo máximo do trecho.</small></div>}
                    <div className="vm-pt-pl"><Plate p={p.placa} />{p.confianca != null && <span className="muted">{p.confianca}%</span>}
                      <span className="muted">{[p.tipo_veiculo, p.marca, p.cor_veiculo].filter(Boolean).join(' · ')}</span></div>
                    {p.foto_ate && <small className="muted">Foto disponível até {fmtT(p.foto_ate)} (não vira registro)</small>}
                  </div>
                ))}
              </div>
              <div className="mf"><span className="sp">Use ← → para navegar entre os veículos · roda do mouse amplia a foto</span><button className="btn" onClick={onClose}>Fechar</button></div>
            </>
          )}
        </div>
      </div>
      {zoom != null && fotos.length > 0 && <ImageZoom imagens={fotos} start={Math.min(zoom, fotos.length - 1)} onClose={() => setZoom(null)} />}
    </div>
  );
}

/* ---------------------------------------------------------------- Trechos (cadastro) */

const NOVO = { nome: '', rodovia: '', cam_entrada_id: '', cam_saida_id: '', distancia_m: '', limite_kmh: 80, tolerancia_kmh: 7, tempo_max_min: 30, geometria: null, ativo: 1 };

function Trechos({ trechos, reload }) {
  const { pode, toast } = useApp();
  const [edit, setEdit] = useState(null);
  const admin = pode('velocidade_media', 'agir');
  const remover = async (t) => {
    if (!window.confirm(`Excluir o trecho "${t.nome}"? Os registros de infração continuam no banco.`)) return;
    try { await api(`/trechos/${t.id}`, { method: 'DELETE' }); toast('Trecho excluído.'); reload(); } catch (e) { toast(e.message, 'bad'); }
  };
  return (
    <>
      <div className="panel tablewrap">
        <div className="panel-h">Trechos cadastrados<span className="r">{admin && <button className="btn pri sm" onClick={() => setEdit({ ...NOVO })}><Icon n="plus" />Novo trecho</button>}</span></div>
        <table>
          <thead><tr><th>Trecho</th><th>Entrada (A) → Saída (B)</th><th>Distância</th><th>Limite</th><th>Tolerância</th><th>Tempo máx.</th><th>Traçado</th><th>Situação</th>{admin && <th />}</tr></thead>
          <tbody>
            {trechos.map((t) => (
              <tr key={t.id}>
                <td><b>{t.nome}</b><br /><small className="muted">{t.rodovia || '—'}</small></td>
                <td><span className="vm-rota"><span className="vm-pt">A</span>{t.ent_codigo}<span className="vm-seta" /><span className="vm-pt">B</span>{t.sai_codigo}</span></td>
                <td className="mono">{fmtKm(t.distancia_m)}</td>
                <td className="mono">{t.limite_kmh} km/h</td>
                <td className="mono">+{t.tolerancia_kmh} km/h</td>
                <td className="mono">{t.tempo_max_min} min{tempoCurto(t) && <><br /><span className="badge st-bad" title={`Carros abaixo de ${Math.round((t.distancia_m / 1000) / (t.tempo_max_min / 60))} km/h expiram antes de chegar em B e não pareiam`}>curto · use {tempoSugerido(t.distancia_m)}</span></>}</td>
                <td>{!t.geometria ? <span className="badge st-mute">linha reta</span>
                  : tracadoOk(t) ? <span className="badge st-ok">pela estrada</span>
                    : <span className="badge st-warn" title="A localização de uma das câmeras mudou depois do cálculo. Edite o trecho e clique em Calcular pelo mapa.">desatualizado</span>}</td>
                <td>{t.ativo ? <span className="badge st-ok">Ativo</span> : <span className="badge st-mute">Desativado</span>}</td>
                {admin && <td style={{ whiteSpace: 'nowrap' }}><button className="btn sm" onClick={() => setEdit({ ...t })}><Icon n="edit" />Editar</button> <button className="btn sm" style={{ color: 'var(--bad)' }} onClick={() => remover(t)}>Excluir</button></td>}
              </tr>
            ))}
            {!trechos.length && <tr><td colSpan={9} className="empty">Nenhum trecho cadastrado.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="vm-ajuda">
        <div><b>Como funciona</b><p>Toda placa lida nas duas câmeras é comparada. Velocidade média = distância ÷ tempo entre a leitura em A e em B. Acima do limite + tolerância vira infração, com as fotos da entrada e da saída.</p></div>
        <div><b>Distância</b><p>Use a distância pela estrada, não em linha reta. O botão “Calcular pelo mapa” traça a rota entre as duas câmeras.</p></div>
        <div><b>Relógio das câmeras</b><p>As duas câmeras precisam de NTP. 1 s de diferença num trecho de 2 km a 100 km/h já muda cerca de 1,4 km/h.</p></div>
      </div>
      {edit && <TrechoForm init={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function haversine(a, b) {
  const R = 6371000, r = (d) => (d * Math.PI) / 180;
  const dLat = r(b[1] - a[1]), dLng = r(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a[1])) * Math.cos(r(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function TrechoForm({ init, onClose, onSaved }) {
  const { toast } = useApp();
  const [t, setT] = useState(init);
  const [cams, setCams] = useState([]);
  const [token, setToken] = useState(null);
  const [calc, setCalc] = useState(null); // { estado, txt }
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('/cameras').then(setCams); api('/mapa').then((m) => setToken(m.token)).catch(() => {}); }, []);
  const set = (k) => (e) => setT({ ...t, [k]: e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value });
  const camA = cams.find((c) => c.id === Number(t.cam_entrada_id));
  const camB = cams.find((c) => c.id === Number(t.cam_saida_id));
  const pos = (c) => (c && c.latitude != null && c.longitude != null ? [Number(c.longitude), Number(c.latitude)] : null);

  const calcular = async () => {
    const a = pos(camA), b = pos(camB);
    if (!a || !b) { setCalc({ estado: 'erro', txt: 'As duas câmeras precisam ter latitude e longitude (tela Câmeras).' }); return; }
    setCalc({ estado: 'calc', txt: 'Calculando a rota…' });
    try {
      if (!token) throw new Error('sem chave');
      const r = await fetch(`https://api.mapbox.com/directions/v5/mapbox/driving/${a.join(',')};${b.join(',')}?geometries=geojson&overview=full&access_token=${token}`);
      const j = await r.json();
      const rota = j.routes?.[0];
      if (!rota) throw new Error(j.message || 'sem rota');
      setT((x) => ({ ...x, distancia_m: Math.round(rota.distance), geometria: rota.geometry.coordinates, tempo_max_min: Math.max(Number(x.tempo_max_min) || 0, tempoSugerido(rota.distance)) }));
      setCalc({ estado: 'ok', txt: `${fmtKm(rota.distance)} pela estrada (traçado salvo para o mapa). Confira com o km da rodovia.` });
    } catch {
      const d = Math.round(haversine(a, b));
      setT((x) => ({ ...x, distancia_m: d, geometria: null, tempo_max_min: Math.max(Number(x.tempo_max_min) || 0, tempoSugerido(d)) }));
      setCalc({ estado: 'warn', txt: `Não consegui traçar a rota. Linha reta: ${fmtKm(d)} — ajuste para a distância real pela estrada.` });
    }
  };
  const salvar = async () => {
    setBusy(true);
    try {
      await api(t.id ? `/trechos/${t.id}` : '/trechos', { method: t.id ? 'PUT' : 'POST', body: t });
      toast(t.id ? 'Trecho atualizado.' : 'Trecho cadastrado. O pareamento começa com as próximas placas.');
      onSaved();
    } catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  const minS = t.distancia_m && t.limite_kmh ? (Number(t.distancia_m) / ((Number(t.limite_kmh) + Number(t.tolerancia_kmh || 0)) / 3.6)) : null;

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mwrap sm"><div className="modal">
        <div className="panel-h">{t.id ? `Editar trecho · ${init.nome}` : 'Novo trecho de velocidade média'}<span className="r"><button className="btn icon" onClick={onClose}>✕</button></span></div>
        <div className="form">
          <div className="f full"><label>Nome do trecho</label><input value={t.nome} onChange={set('nome')} placeholder="BR-376 · km 610 → km 612 (sentido Norte)" /></div>
          <div className="f"><label>Rodovia</label><input value={t.rodovia || ''} onChange={set('rodovia')} placeholder="BR-376" /></div>
          <div className="f" />
          <div className="sect">Pontos (sentido A → B)</div>
          <div className="f"><label>Entrada · câmera A</label><select value={t.cam_entrada_id} onChange={(e) => { setT({ ...t, cam_entrada_id: e.target.value, geometria: null }); setCalc(null); }}><option value="">Escolha…</option>{cams.map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nome}</option>)}</select></div>
          <div className="f"><label>Saída · câmera B</label><select value={t.cam_saida_id} onChange={(e) => { setT({ ...t, cam_saida_id: e.target.value, geometria: null }); setCalc(null); }}><option value="">Escolha…</option>{cams.filter((c) => c.id !== Number(t.cam_entrada_id)).map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nome}</option>)}</select></div>
          <div className="f"><label>Distância (metros)</label><input className="mono" type="number" min="100" value={t.distancia_m} onChange={(e) => setT({ ...t, distancia_m: e.target.value })} placeholder="2000" /><span className="hint">{t.distancia_m ? fmtKm(Number(t.distancia_m)) : 'pela estrada'}</span></div>
          <div className="f"><label>&nbsp;</label><button className="btn" onClick={calcular} disabled={!camA || !camB || calc?.estado === 'calc'}><Icon n="map" />Calcular pelo mapa</button></div>
          {calc && <div className={`f full vm-calc ${calc.estado}`}>{calc.txt}</div>}
          {!calc && t.geometria && camA && camB && !tracadoOk({ geometria: t.geometria, ent_lat: Number(camA.latitude), ent_lng: Number(camA.longitude), sai_lat: Number(camB.latitude), sai_lng: Number(camB.longitude) })
            && <div className="f full vm-calc warn">O traçado salvo não começa/termina mais nas câmeras (a localização delas mudou). Clique em “Calcular pelo mapa” de novo.</div>}
          <div className="sect">Regra</div>
          <div className="f"><label>Limite da via (km/h)</label><input className="mono" type="number" value={t.limite_kmh} onChange={set('limite_kmh')} /></div>
          <div className="f"><label>Tolerância (km/h)</label><input className="mono" type="number" value={t.tolerancia_kmh} onChange={set('tolerancia_kmh')} /><span className="hint">infração acima de {Number(t.limite_kmh || 0) + Number(t.tolerancia_kmh || 0)} km/h</span></div>
          <div className="f"><label>Tempo máximo de percurso (min)</label><input className="mono" type="number" value={t.tempo_max_min} onChange={set('tempo_max_min')} />{tempoCurto(t)
            ? <span className="hint" style={{ color: 'var(--bad)' }}>Curto para {fmtKm(Number(t.distancia_m))}: carros abaixo de {Math.round((Number(t.distancia_m) / 1000) / (Number(t.tempo_max_min) / 60))} km/h não pareiam. Use {tempoSugerido(t.distancia_m)} min.</span>
            : <span className="hint">depois disso a placa de A expira (saiu da via, parou)</span>}</div>
          <div className="f"><label>Percurso mais rápido sem infração</label><div className="vm-calc-min mono">{minS ? fmtTempo(minS) : '—'}</div></div>
          <label className="f full" style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><input type="checkbox" style={{ width: 16, height: 16 }} checked={!!t.ativo} onChange={set('ativo')} />Trecho ativo</label>
        </div>
        <div className="mf"><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={busy} onClick={salvar}>{busy ? 'Salvando…' : 'Salvar'}</button></div>
      </div></div>
    </div>
  );
}
