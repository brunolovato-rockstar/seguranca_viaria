// Tráfego (SAT): fluxo, velocidade, ocupação, classificação e espaçamento entre veículos (headway/gap),
// com foco nos indicadores de segurança. Dados da câmera ITSCAM no modo SAT (sem placa).
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { bus } from '../App.jsx';
import { Head, Icon, fmtT, ago } from '../ui.jsx';
import { Card, Kpi, ticks, useTip, useWidth } from './Dashboard.jsx';

const CAT = [
  ['carro', 'Carro', '#2B5EA7'], ['moto', 'Moto', '#D97706'], ['caminhao', 'Caminhão', '#0D9488'], ['onibus', 'Ônibus', '#9333EA'], ['nc', 'Não classificado', '#9AA5B1'],
];
const CLASSES = ['Não classificado', 'Carro', 'Moto', 'Caminhão', 'Ônibus', 'Pickup', 'SUV', 'Van', 'Reboque'];
const NIVEL_COR = { A: '#1F8A4C', B: '#4C9A2A', C: '#B8A100', D: '#D08A00', E: '#D9622B', F: '#C2363B' };
const NIVEL_TXT = { A: 'Fluxo livre', B: 'Estável, quase livre', C: 'Estável', D: 'Perto do instável', E: 'No limite da capacidade', F: 'Congestionado' };
const fN = (n) => (n == null ? '—' : Number(n).toLocaleString('pt-BR'));
const f1 = (n) => (n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 }));
const pct = (n) => (n == null ? '—' : `${f1(n)}%`);
const PRESETS = [
  ['hoje', 'Hoje', () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }],
  ['24h', 'Últimas 24 h', () => new Date(Date.now() - 86400000)],
  ['7d', '7 dias', () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 7); return d; }],
];
const rotT = (t, passo) => {
  const d = new Date(t);
  return passo >= 86400 ? d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    : passo >= 3600 && d.getHours() === 0 ? d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
      : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** Linha do tempo completa do período (intervalo sem dado = lacuna, nunca zero). */
function grade(serie, periodo) {
  const passo = periodo.passo * 1000;
  const ini = Math.floor(new Date(periodo.de).getTime() / passo) * passo;
  const fim = Math.min(new Date(periodo.ate).getTime(), Date.now());
  const por = new Map(serie.map((s) => [s.t, s]));
  const out = [];
  for (let t = ini; t <= fim && out.length < 800; t += passo) out.push(por.get(t) || { t, vazio: true, n: 0, cat: {} });
  return out.length ? out : serie;
}

export default function Trafego() {
  const nav = useNavigate();
  const [cams, setCams] = useState(null);
  const [cam, setCam] = useState(() => Number(localStorage.getItem('sv_sat_cam')) || null);
  const [preset, setPreset] = useState('hoje');
  const [faixa, setFaixa] = useState('');
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');

  useEffect(() => { api('/sat/cameras').then((r) => { setCams(r.cameras); if (!r.cameras.find((c) => c.id === cam)) setCam(r.cameras[0]?.id || null); }).catch(() => setCams([])); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (cam) localStorage.setItem('sv_sat_cam', cam); }, [cam]);
  const load = useCallback(() => {
    if (!cam) return;
    const de = PRESETS.find((p) => p[0] === preset)[2]();
    api(`/sat/painel?camera=${cam}&de=${de.toISOString()}&ate=${new Date().toISOString()}${faixa ? `&faixa=${faixa}` : ''}`).then((r) => { setD(r); setErro(''); }).catch((e) => setErro(e.message));
  }, [cam, preset, faixa]);
  useEffect(() => { setD(null); load(); }, [load]);
  useEffect(() => { const iv = setInterval(load, 60000); return () => clearInterval(iv); }, [load]);

  if (cams && !cams.length) {
    return (
      <>
        <Head crumb="Monitoramento" title="Tráfego (SAT)" />
        <div className="panel vm-vazio">
          <Icon n="traffic" /><b>Nenhuma câmera SAT cadastrada</b>
          <p>Cadastre uma câmera do tipo <b>Pumatronix ITSCAM · SAT</b> em Câmeras e aponte o Cliente REST API dela para o endereço que o cadastro mostrar.</p>
          <button className="btn pri" onClick={() => nav('/cameras')}><Icon n="camera" />Ir para Câmeras</button>
        </div>
      </>
    );
  }
  const c = cams?.find((x) => x.id === cam);
  const k = d?.kpis;
  return (
    <>
      <Head crumb="Monitoramento" title="Tráfego (SAT)">
        <div className="db-filters">
          <label>Câmera<select value={cam || ''} onChange={(e) => setCam(Number(e.target.value))}>{(cams || []).map((x) => <option key={x.id} value={x.id}>{x.codigo} · {x.nome}</option>)}</select></label>
          <div className="segtabs">{PRESETS.map(([kk, nome]) => <button key={kk} className={preset === kk ? 'on' : ''} onClick={() => setPreset(kk)}>{nome}</button>)}</div>
          <label>Faixa<select value={faixa} onChange={(e) => setFaixa(e.target.value)}><option value="">Todas</option>{Array.from({ length: c?.faixas || 1 }, (_, i) => <option key={i + 1} value={i + 1}>Faixa {i + 1}{i === 0 ? ' (direita)' : ''}</option>)}</select></label>
        </div>
      </Head>
      {erro && <div className="db-err">{erro}</div>}
      {!d ? <div className="empty">Carregando…</div> : (
        <div className="db">
          <Agora d={d} />

          <div className="sat-sec">Fluxo<span>período · {d.periodo.passo >= 86400 ? 'por dia' : d.periodo.passo >= 3600 ? 'por hora' : 'a cada 15 min'}</span></div>
          <div className="db-kpis">
            <Kpi label="Volume" value={fN(k.n)} sub={`veículos · ${c?.faixas || 1} faixa${(c?.faixas || 1) > 1 ? 's' : ''}`} />
            <Kpi label="Velocidade média" value={k.vel != null ? `${f1(k.vel)}` : '—'} sub={`km/h · máxima ${f1(k.max)}`} />
            <Kpi label="V85" value={k.v85 != null ? f1(k.v85) : '—'} sub={k.vels_amostra ? `85% andam até aqui · ${fN(k.vels_amostra)} veíc.` : `sem veículos individuais (retenção ${d.retencao_dias} dias)`} />
            <Kpi label="Acima do limite" value={pct(k.acima)} sub={d.camera.limite_kmh ? `limite ${d.camera.limite_kmh} km/h no ponto` : 'informe o limite no cadastro da câmera'} bar={k.acima} />
            <Kpi label="Ocupação da via" value={pct(k.ocupacao)} sub={`tempo com veículo na zona (${f1(d.camera.zona_m ?? 4.5)} m)`} bar={k.ocupacao} />
            <Kpi label="Headway médio" value={k.headway != null ? `${f1(k.headway)} s` : '—'} sub="tempo entre a frente de um veículo e a do seguinte" />
          </div>

          <div className="sat-sec seg">Indicadores de segurança</div>
          <div className="db-kpis">
            <Kpi label="Colados · headway < 2 s" value={pct(k.colados2)} sub="abaixo da regra dos 2 segundos" bar={k.colados2} />
            <Kpi label="Muito colados · < 1 s" value={pct(k.colados1)} sub="risco alto de colisão traseira" bar={k.colados1} />
            <Kpi label="Dispersão de velocidade" value={k.desvio != null ? `± ${f1(k.desvio)}` : '—'} sub="km/h (desvio padrão) · quanto maior, mais risco" />
            <Kpi label="Pesados na faixa da esquerda" value={(c?.faixas || 1) < 2 ? '—' : pct(k.pesados_esquerda)} sub={(c?.faixas || 1) < 2 ? 'só com 2 faixas ou mais' : `${fN(k.pesados)} caminhões/ônibus no período`} />
            <Kpi label="Quedas bruscas" value={fN(k.quedas)} sub="velocidade caiu 40% em 5 min (fila / onda de choque)" />
            <Kpi label="Infrações por mil veículos" value={k.infracoes ? f1(k.infracoes.por_mil) : '—'} sub={k.infracoes ? `${fN(k.infracoes.n)} infrações das ${k.infracoes.cameras} câmeras a até 3 km` : 'nenhuma câmera de infração a até 3 km'} />
          </div>

          <div className="db-row r21">
            <Card title="Volume por intervalo" sub="por categoria (DNIT/ANTT)" right={<div className="db-leg">{CAT.map(([kk, n, cor]) => <span key={kk}><i style={{ background: cor }} />{n}</span>)}</div>}>
              <Volume serie={grade(d.serie, d.periodo)} passo={d.periodo.passo} />
            </Card>
            <Card title="Espaçamento · regra dos 2 segundos" sub="headway de cada veículo para o da frente, na mesma faixa">
              <Headway hist={d.hist} />
            </Card>
          </div>

          <div className="db-row r21">
            <Card title="Velocidade média ao longo do período" sub="com o limite da via e o % de colados de cada intervalo">
              <Velocidade serie={grade(d.serie, d.periodo)} passo={d.periodo.passo} limite={d.camera.limite_kmh} />
            </Card>
            <Card title="Por faixa" sub="faixa 1 = mais à direita no sentido do tráfego">
              <PorFaixa fx={d.porFaixa} faixas={d.camera.faixas} />
            </Card>
          </div>

          <div className="db-row r3">
            <Card title="Distribuição de velocidade" sub={`${fN(k.vels_amostra)} veículos`}><DistVel h={d.histVel} limite={d.camera.limite_kmh} /></Card>
            <Card title="Fluxo × velocidade" sub="cada ponto = 5 min de uma faixa · mostra quando a via fica instável"><FluxoVel pts={d.fluxoVel} /></Card>
            <Card title="Quedas bruscas de velocidade" sub="possível fila ou acidente à frente"><Quedas q={d.quedas} /></Card>
          </div>

          {d.calor.length > 0 && <Card title="Volume por hora e dia da semana"><Calor c={d.calor} /></Card>}
          <Registros camId={d.camera.id} limite={d.camera.limite_kmh} />
        </div>
      )}
    </>
  );
}

function Agora({ d }) {
  const a = d.agora;
  const cor = NIVEL_COR[a.nivel] || 'var(--dim)';
  return (
    <div className="panel sat-agora">
      <div className="sat-ns" style={{ '--ns': cor }}><b>{a.nivel || '—'}</b><small>nível de serviço</small></div>
      <div className="sat-ag-t"><b>{d.camera.codigo} · {d.camera.nome}</b><span>{a.nivel ? NIVEL_TXT[a.nivel] : 'Sem veículos nos últimos 15 min'} · agora (últimos 15 min){a.ultimo && ` · último veículo ${ago(a.ultimo)}`}</span></div>
      <div className="sat-ag-k"><small>Fluxo</small><b>{fN(a.fluxo_h)}</b><span>veíc./h</span></div>
      <div className="sat-ag-k"><small>Velocidade</small><b>{f1(a.vel)}</b><span>km/h</span></div>
      <div className="sat-ag-k"><small>Densidade</small><b>{f1(a.densidade)}</b><span>veíc./km/faixa</span></div>
      <div className="sat-ag-k"><small>Ocupação</small><b>{pct(a.ocupacao)}</b><span>da via</span></div>
      <div className={`sat-ag-k ${a.colados2 >= 25 ? 'bad' : ''}`}><small>Colados</small><b>{pct(a.colados2)}</b><span>headway &lt; 2 s</span></div>
    </div>
  );
}

/* ---------- gráficos (SVG simples, no estilo do Dashboard) ---------- */

function Volume({ serie, passo }) {
  const [ref, w] = useWidth();
  const [show, hide, tip] = useTip();
  const H = 220, L = 40, B = 22, T = 8;
  if (!serie.some((s) => s.n)) return <div ref={ref} className="db-plot empty">Sem veículos no período.</div>;
  const max = Math.max(1, ...serie.map((s) => s.n));
  const tk = ticks(max), top = tk[tk.length - 1];
  const bw = (w - L) / serie.length;
  const y = (v) => T + (1 - v / top) * (H - T - B);
  const cada = Math.ceil(serie.length / Math.max(2, Math.floor((w - L) / 52)));
  return (
    <div ref={ref} className="db-plot" onMouseLeave={hide}>
      <svg width={w} height={H}>
        {tk.map((v) => <g key={v}><line className="db-grid" x1={L} x2={w} y1={y(v)} y2={y(v)} /><text className="db-ax" x={L - 6} y={y(v) + 4} textAnchor="end">{fN(v)}</text></g>)}
        {serie.map((s, i) => {
          let acc = 0;
          return (
            <g key={s.t} onMouseMove={(e) => show(e, s.vazio ? <><b>{new Date(s.t).toLocaleString('pt-BR').slice(0, 17)}</b><div>Sem dado neste intervalo</div></> : <><b>{new Date(s.t).toLocaleString('pt-BR').slice(0, 17)}</b>{CAT.map(([kk, n, cor]) => s.cat[kk] ? <div key={kk}><i style={{ background: cor }} />{n}: {fN(s.cat[kk])}</div> : null)}<div><b>Total {fN(s.n)}</b> · {f1(s.vel)} km/h</div></>)}>
              <rect x={L + i * bw} y={T} width={bw} height={H - T - B} fill="transparent" />
              {CAT.map(([kk, , cor]) => {
                const v = s.cat[kk]; if (!v) return null;
                const y0 = y(acc + v), hh = y(acc) - y(acc + v); acc += v;
                const bwr = Math.min(Math.max(1, bw * 0.76), 36);
                return <rect key={kk} x={L + i * bw + (bw - bwr) / 2} y={y0} width={bwr} height={hh} fill={cor} />;
              })}
              {i % cada === 0 && <text className="db-ax" x={L + i * bw + bw / 2} y={H - 6} textAnchor="middle">{rotT(s.t, passo)}</text>}
            </g>
          );
        })}
      </svg>
      {tip}
    </div>
  );
}

function Headway({ hist }) {
  const [ref, w] = useWidth();
  const tot = hist.reduce((a, b) => a + b.n, 0);
  if (!tot) return <div ref={ref} className="db-plot empty">Sem headway no período.</div>;
  const cores = ['#C2363B', '#D08A00', '#9AA5B1', '#7D8FA3', '#5B7393'];
  return (
    <div ref={ref} className="sat-hw">
      {hist.map((b, i) => {
        const p = (b.n / tot) * 100;
        return (
          <div key={b.rot} className="sat-hw-r">
            <span className="sat-hw-l">{b.rot}</span>
            <span className="sat-hw-b"><i style={{ width: `${p}%`, background: cores[i] }} /></span>
            <b>{f1(p)}%</b><small>{fN(b.n)}</small>
          </div>
        );
      })}
      <p className="sat-nota"><i style={{ background: cores[0] }} />Vermelho e laranja: abaixo dos 2 segundos de distância. É aqui que acontecem as colisões traseiras.{w < 0 && ''}</p>
    </div>
  );
}

function Velocidade({ serie, passo, limite }) {
  const [ref, w] = useWidth();
  const [show, hide, tip] = useTip();
  const H = 220, L = 40, R = 40, B = 22, T = 10;
  const pts = serie.filter((s) => s.vel != null);
  if (!pts.length) return <div ref={ref} className="db-plot empty">Sem velocidade no período.</div>;
  const max = Math.max(limite || 0, ...pts.map((s) => s.vel)) * 1.12;
  const tk = ticks(max), top = tk[tk.length - 1];
  const x = (i) => L + (serie.length === 1 ? (w - L - R) / 2 : (i / (serie.length - 1)) * (w - L - R));
  const y = (v) => T + (1 - v / top) * (H - T - B);
  const y2 = (v) => T + (1 - v / 100) * (H - T - B);
  // lacuna interrompe a linha (não liga os pontos vizinhos)
  const trechos = (campo, fy) => {
    const out = []; let cur = [];
    serie.forEach((s, i) => { if (s[campo] == null) { if (cur.length) out.push(cur); cur = []; } else cur.push(`${x(i)},${fy(s[campo])}`); });
    if (cur.length) out.push(cur);
    return out.map((pts) => pts.join(' '));
  };
  const linhas = trechos('vel', y);
  const cols = trechos('colados2', y2);
  const cada = Math.ceil(serie.length / Math.max(2, Math.floor((w - L - R) / 52)));
  return (
    <div ref={ref} className="db-plot" onMouseLeave={hide}>
      <svg width={w} height={H}>
        {tk.map((v) => <g key={v}><line className="db-grid" x1={L} x2={w - R} y1={y(v)} y2={y(v)} /><text className="db-ax" x={L - 6} y={y(v) + 4} textAnchor="end">{v}</text></g>)}
        {[0, 50, 100].map((v) => <text key={v} className="db-ax" x={w - R + 6} y={y2(v) + 4}>{v}%</text>)}
        {limite && <><line className="sat-lim" x1={L} x2={w - R} y1={y(limite)} y2={y(limite)} /><text className="sat-lim-t" x={L + 4} y={y(limite) - 4}>limite {limite} km/h</text></>}
        {cols.map((pts, i) => <polyline key={`c${i}`} className="sat-col" points={pts} />)}
        {linhas.map((pts, i) => <polyline key={`v${i}`} className="db-line" points={pts} />)}
        {serie.map((s, i) => (
          <g key={s.t} onMouseMove={(e) => show(e, s.vazio ? <><b>{new Date(s.t).toLocaleString('pt-BR').slice(0, 17)}</b><div>Sem dado neste intervalo</div></> : <><b>{new Date(s.t).toLocaleString('pt-BR').slice(0, 17)}</b><div>Velocidade média {f1(s.vel)} km/h</div><div>Colados (&lt; 2 s) {pct(s.colados2)}</div><div>Acima do limite {pct(s.acima)}</div><div>{fN(s.n)} veículos</div></>)}>
            <rect x={x(i) - (w - L - R) / serie.length / 2} y={T} width={(w - L - R) / serie.length} height={H - T - B} fill="transparent" />
            {s.vel != null && <circle className="db-dot" cx={x(i)} cy={y(s.vel)} r={serie.length > 60 ? 2 : 3} />}
            {i % cada === 0 && <text className="db-ax" x={x(i)} y={H - 6} textAnchor="middle">{rotT(s.t, passo)}</text>}
          </g>
        ))}
      </svg>
      <div className="db-leg sat-leg"><span><i style={{ background: 'var(--v-seq)' }} />Velocidade média (km/h)</span><span><i style={{ background: '#D08A00' }} />% colados (eixo da direita)</span></div>
      {tip}
    </div>
  );
}

function PorFaixa({ fx, faixas }) {
  if (!fx.length) return <div className="db-plot empty">Sem dados.</div>;
  const maxN = Math.max(...fx.map((f) => f.n));
  return (
    <table className="sat-fx">
      <thead><tr><th>Faixa</th><th>Volume</th><th>Vel.</th><th>Colados</th><th>Acima</th><th>Pesados</th></tr></thead>
      <tbody>
        {fx.map((f) => (
          <tr key={f.faixa}>
            <td><b>{f.faixa}</b><small>{f.faixa === 1 ? 'direita' : f.faixa === faixas ? 'esquerda' : ''}</small></td>
            <td><span className="sat-mini"><i style={{ width: `${(f.n / maxN) * 100}%` }} /></span>{fN(f.n)}</td>
            <td className="mono">{f1(f.vel)}</td>
            <td className={`mono ${f.colados2 >= 25 ? 'sat-bad' : ''}`}>{pct(f.colados2)}</td>
            <td className="mono">{pct(f.acima)}</td>
            <td className="mono">{fN(f.pesados)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DistVel({ h, limite }) {
  const [ref, w] = useWidth();
  const [show, hide, tip] = useTip();
  const H = 190, L = 34, B = 22, T = 8;
  const max = Math.max(1, ...h.map((b) => b.n));
  if (!h.some((b) => b.n)) return <div ref={ref} className="db-plot empty">Sem veículos individuais no período.</div>;
  const tk = ticks(max), top = tk[tk.length - 1];
  const bw = (w - L) / h.length;
  const y = (v) => T + (1 - v / top) * (H - T - B);
  return (
    <div ref={ref} className="db-plot" onMouseLeave={hide}>
      <svg width={w} height={H}>
        {tk.map((v) => <g key={v}><line className="db-grid" x1={L} x2={w} y1={y(v)} y2={y(v)} /><text className="db-ax" x={L - 6} y={y(v) + 4} textAnchor="end">{fN(v)}</text></g>)}
        {h.map((b, i) => (
          <g key={b.de} onMouseMove={(e) => show(e, <><b>{b.de === 150 ? '150+ km/h' : `${b.de}–${b.de + 10} km/h`}</b><div>{fN(b.n)} veículos</div></>)}>
            <rect x={L + i * bw + 1} y={y(b.n)} width={Math.max(1, bw - 2)} height={y(0) - y(b.n)} fill={limite && b.de >= limite ? '#C2363B' : 'var(--v-seq)'} rx="1.5" />
            {i % 2 === 0 && <text className="db-ax" x={L + i * bw} y={H - 6}>{b.de}</text>}
          </g>
        ))}
      </svg>
      {tip}
    </div>
  );
}

function FluxoVel({ pts }) {
  const [ref, w] = useWidth();
  const H = 190, L = 40, B = 22, T = 8;
  if (!pts.length) return <div ref={ref} className="db-plot empty">Sem dados.</div>;
  const mx = ticks(Math.max(...pts.map((p) => p.fluxo))), my = ticks(Math.max(...pts.map((p) => p.vel)));
  const tx = mx[mx.length - 1], ty = my[my.length - 1];
  const x = (v) => L + (v / tx) * (w - L - 8);
  const y = (v) => T + (1 - v / ty) * (H - T - B);
  return (
    <div ref={ref} className="db-plot">
      <svg width={w} height={H}>
        {my.map((v) => <g key={v}><line className="db-grid" x1={L} x2={w} y1={y(v)} y2={y(v)} /><text className="db-ax" x={L - 6} y={y(v) + 4} textAnchor="end">{v}</text></g>)}
        {mx.filter((_, i) => i % 2 === 0).map((v) => <text key={v} className="db-ax" x={x(v)} y={H - 6} textAnchor="middle">{fN(v)}</text>)}
        {pts.map((p, i) => <circle key={i} cx={x(p.fluxo)} cy={y(p.vel)} r="3" className={`sat-pt f${Math.min(p.faixa, 4)}`} />)}
      </svg>
      <div className="db-leg sat-leg"><span>horizontal: veíc./h por faixa · vertical: km/h</span></div>
    </div>
  );
}

function Quedas({ q }) {
  if (!q.length) return <div className="sat-quedas-v"><Icon n="check" />Nenhuma queda brusca no período.</div>;
  return (
    <div className="sat-quedas">
      {q.map((x) => (
        <div key={x.t}><b>{new Date(x.t).toLocaleString('pt-BR').slice(0, 17)}</b><span><s>{f1(x.de)}</s> → <em>{f1(x.para)} km/h</em></span><small>{fN(x.n)} veíc. em 5 min</small></div>
      ))}
    </div>
  );
}

function Calor({ c }) {
  const dias = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const max = Math.max(1, ...c.map((x) => x.n));
  return (
    <div className="sat-calor">
      <div />{Array.from({ length: 24 }, (_, h) => <small key={h}>{h}</small>)}
      {dias.map((nome, di) => (
        <Fragment key={nome}>
          <small>{nome}</small>
          {Array.from({ length: 24 }, (_, h) => {
            const cel = c.find((x) => x.d === di + 1 && x.h === h);
            return <i key={`${di}-${h}`} title={cel ? `${nome} ${h}h · ${fN(cel.n)} veíc. · ${f1(cel.vel)} km/h` : ''} style={{ opacity: cel ? 0.15 + 0.85 * (cel.n / max) : 0.05 }} />;
          })}
        </Fragment>
      ))}
    </div>
  );
}

/** Registros por veículo, ao vivo (o "Relatório Registros SAT"). */
function Registros({ camId, limite }) {
  const [vs, setVs] = useState([]);
  const [novos, setNovos] = useState(() => new Set());
  useEffect(() => { api(`/sat/veiculos?camera=${camId}&limit=40`).then(setVs).catch(() => {}); }, [camId]);
  useEffect(() => {
    const on = (e) => {
      if (e.detail?.camera_id !== camId) return;
      const chegaram = e.detail.veiculos.map((v) => ({ ...v, k: `${v.t}|${v.faixa}` }));
      setVs((l) => [...chegaram.reverse(), ...l].slice(0, 40));
      setNovos(new Set(chegaram.map((v) => v.k)));
    };
    bus.addEventListener('sat', on);
    return () => bus.removeEventListener('sat', on);
  }, [camId]);
  const cls = (hw) => (hw == null ? '' : hw < 1 ? 'sat-bad' : hw < 2 ? 'sat-warn' : '');
  const fonte = useMemo(() => vs.find((v) => v.fonte)?.fonte, [vs]);
  return (
    <Card title="Registros por veículo" sub={`ao vivo · headway e gap ${fonte === 'camera' ? 'enviados pela câmera' : 'calculados pelo servidor (a câmera não mandou)'}`}>
      <div className="sat-reg">
        <table>
          <thead><tr><th>Hora</th><th>Faixa</th><th>Classe</th><th>Velocidade</th><th>Comprimento</th><th>Headway</th><th>Gap</th></tr></thead>
          <tbody>
            {vs.map((v, i) => (
              <tr key={`${v.t}|${v.faixa}|${i}`} className={novos.has(`${v.t}|${v.faixa}`) ? 'vm-novo' : ''}>
                <td className="mono">{fmtT(v.t)}</td>
                <td>{v.faixa}</td>
                <td>{CLASSES[v.classe] || v.classe}</td>
                <td className={`mono ${limite && v.vel > limite ? 'sat-bad' : ''}`}>{f1(v.vel)} km/h</td>
                <td className="mono">{v.comp != null ? `${f1(v.comp)} m` : '—'}</td>
                <td className={`mono ${cls(v.hw)}`}>{v.hw != null ? `${f1(v.hw)} s · ${fN(Math.round(v.hwm || 0))} m` : '—'}</td>
                <td className={`mono ${cls(v.gap)}`}>{v.gap != null ? `${f1(v.gap)} s · ${fN(Math.round(v.gapm || 0))} m` : '—'}</td>
              </tr>
            ))}
            {!vs.length && <tr><td colSpan={7} className="empty">Nenhum veículo ainda.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
