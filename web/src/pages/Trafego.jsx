// Tráfego (SAT): fluxo, velocidade, ocupação, classificação e espaçamento entre veículos (headway/gap),
// com foco nos indicadores de segurança. Dados da câmera ITSCAM no modo SAT (sem placa).
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, baixar } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { IconePlanilha } from '../components/ExportarTriagem.jsx';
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
  const [ajuda, setAjuda] = useState(false);
  const { toast } = useApp();
  const [baixando, setBaixando] = useState(false);
  const exportar = async () => {
    const de = PRESETS.find((x) => x[0] === preset)[2]();
    setBaixando(true);
    try {
      const nome = await baixar(`/sat/volumetria.xlsx?camera=${cam}&de=${de.toISOString()}&ate=${new Date().toISOString()}${faixa ? `&faixa=${faixa}` : ''}`);
      toast(`Planilha ${nome} baixada.`);
    } catch (e) { toast(e.message, 'bad'); }
    setBaixando(false);
  };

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
          <button className="btn" onClick={() => setAjuda(true)}><Icon n="info" />Como ler este painel</button>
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

          <Volumetria v={d.volumetria} preset={preset} faixas={faixa ? 1 : (c?.faixas || 1)} onExportar={exportar} baixando={baixando} />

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
            <FluxoVelCard pts={d.fluxoVel} />
            <Card title="Quedas bruscas de velocidade" sub="possível fila ou acidente à frente"><Quedas q={d.quedas} /></Card>
          </div>

          {d.nivelHora && <NivelHoraCard nh={d.nivelHora} preset={preset} />}
          {d.calor.length > 0 && <Card title="Volume por hora e dia da semana"><Calor c={d.calor} /></Card>}
          <Registros camId={d.camera.id} limite={d.camera.limite_kmh} onAjuda={() => setAjuda(true)} />
        </div>
      )}
      {ajuda && <AjudaSat limite={d?.camera.limite_kmh || 80} onClose={() => setAjuda(false)} />}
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

/* ---------- volumetria e densidade ---------- */

const hhmm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const ddhh = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '');
const LIM_NS = [['A', 0, 7], ['B', 7, 11], ['C', 11, 16], ['D', 16, 22], ['E', 22, 28], ['F', 28, Infinity]];

function Volumetria({ v, preset, faixas, onExportar, baixando }) {
  if (!v) return null;
  const r = v.resumo;
  const umDia = preset !== '7d';
  const k = r.densidade_max;
  return (
    <>
      <div className="sat-sec">Volumetria e densidade<span>contagem classificada · densidade = fluxo ÷ velocidade, por faixa</span>
        <button className="btn sm sat-exp" onClick={onExportar} disabled={baixando} title="Resumo, contagem por hora (total e por faixa), por classe e intervalos de 15 min">
          <IconePlanilha />{baixando ? 'Gerando…' : 'Exportar Excel'}</button></div>
      <div className="db-kpis">
        <Kpi label={umDia ? 'Volume do período' : 'VMD · volume médio diário'} value={fN(umDia ? r.n : r.vmd ?? r.n)}
          sub={umDia ? `veículos · ${fN(r.cat.caminhao + r.cat.onibus)} pesados` : r.vmd ? `veículos/dia · média de ${r.dias_completos} dia(s) completos` : 'sem dia completo (20 h ou mais) no período'} />
        <Kpi label="VHP · hora de pico" value={r.vhp ? fN(r.vhp.n) : '—'} sub={r.vhp ? `veículos · ${umDia ? '' : `${new Date(r.vhp.de).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} `}${hhmm(r.vhp.de)}–${hhmm(r.vhp.de + 3600000)}${r.vhp.pct_dia ? ` · ${f1(r.vhp.pct_dia)}% do VMD` : ''}` : 'precisa de 1 h contínua de dados'} />
        <Kpi label="FHP · fator de hora pico" value={r.vhp?.fhp != null ? r.vhp.fhp.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '—'} sub="1 = fluxo uniforme na hora de pico · baixo = pico concentrado em 15 min" />
        <Kpi label="Pesados" value={pct(r.pesados_pct)} sub={`caminhões ${fN(r.cat.caminhao)} · ônibus ${fN(r.cat.onibus)}`} bar={r.pesados_pct} />
        <Kpi label="Densidade média" value={r.densidade_media != null ? f1(r.densidade_media) : '—'} sub={`veíc./km/faixa · ${faixas} faixa${faixas > 1 ? 's' : ''} · nível ${r.densidade_media != null ? LIM_NS.find(([, a, b]) => r.densidade_media > a - 1e-9 && r.densidade_media <= b)?.[0] || '' : '—'}`} />
        <Kpi label="Densidade máxima" value={k ? f1(k.valor) : '—'} sub={k ? `veíc./km/faixa · nível ${k.nivel} · ${umDia ? hhmm(k.t) : ddhh(k.t)} (15 min)` : 'sem veículos no período'} />
      </div>
      <div className="db-row r11">
        <Card title="Densidade ao longo do período" sub={`veíc./km/faixa ${umDia ? 'a cada 15 min' : 'por hora'} · faixas do nível de serviço (A a F)`}>
          <Densidade serie={umDia ? v.q15 : v.horas} passo={umDia ? 900 : 3600} />
        </Card>
        <Card title="Contagem classificada por hora" sub="categorias DNIT/ANTT · pesados = caminhão + ônibus">
          <TabelaHoras horas={v.horas} umDia={umDia} r={r} />
        </Card>
      </div>
    </>
  );
}

function Densidade({ serie, passo }) {
  const [ref, w] = useWidth();
  const [show, hide, tip] = useTip();
  const H = 230, L = 34, R = 26, B = 22, T = 8;
  const pts = serie.filter((s) => s.densidade != null);
  if (!pts.length) return <div ref={ref} className="db-plot empty">Sem veículos no período.</div>;
  const tk = ticks(Math.max(30, Math.max(...pts.map((s) => s.densidade)) * 1.1)), top = tk[tk.length - 1];
  const t0 = serie[0].t, t1 = serie[serie.length - 1].t;
  const x = (t) => L + (t1 === t0 ? (w - L - R) / 2 : ((t - t0) / (t1 - t0)) * (w - L - R));
  const y = (v) => T + (1 - Math.min(v, top) / top) * (H - T - B);
  // linha interrompida onde falta intervalo (não liga pontos distantes)
  const trechos = []; let cur = [];
  pts.forEach((s, i) => { if (i && s.t - pts[i - 1].t > passo * 1000 * 1.5) { trechos.push(cur); cur = []; } cur.push(`${x(s.t)},${y(s.densidade)}`); });
  if (cur.length) trechos.push(cur);
  const nRot = Math.max(2, Math.floor((w - L - R) / 70));
  const rot = Array.from({ length: nRot + 1 }, (_, i) => t0 + ((t1 - t0) * i) / nRot);
  const larg = (w - L - R) / Math.max(1, serie.length);
  return (
    <div ref={ref} className="db-plot" onMouseLeave={hide}>
      <svg width={w} height={H}>
        {LIM_NS.map(([n, a, b]) => a < top && (
          <g key={n}>
            <rect x={L} width={w - L - R} y={y(Math.min(b, top))} height={y(a) - y(Math.min(b, top))} fill={NIVEL_COR[n]} opacity=".09" />
            <text className="db-ax" x={w - R + 6} y={(y(a) + y(Math.min(b, top))) / 2 + 4} fill={NIVEL_COR[n]} style={{ fill: NIVEL_COR[n], fontWeight: 700 }}>{n}</text>
          </g>
        ))}
        {tk.map((v) => <g key={v}><line className="db-grid" x1={L} x2={w - R} y1={y(v)} y2={y(v)} /><text className="db-ax" x={L - 6} y={y(v) + 4} textAnchor="end">{v}</text></g>)}
        {trechos.map((p, i) => <polyline key={i} className="db-line" points={p.join(' ')} />)}
        {pts.map((s) => (
          <g key={s.t} onMouseMove={(e) => show(e, <><b>{passo >= 3600 ? ddhh(s.t) : hhmm(s.t)}{passo >= 3600 ? '' : `–${hhmm(s.t + 900000)}`}</b>
            <div>Densidade {f1(s.densidade)} veíc./km/faixa</div><div>Nível {s.nivel} · {NIVEL_TXT[s.nivel]}</div>
            <div>{fN(s.n)} veículos{s.fluxo_h ? ` · ${fN(s.fluxo_h)} veíc./h` : ''} · {f1(s.vel)} km/h</div></>)}>
            <rect x={x(s.t) - larg / 2} y={T} width={larg} height={H - T - B} fill="transparent" />
            {pts.length <= 120 && <circle cx={x(s.t)} cy={y(s.densidade)} r="2.5" fill={NIVEL_COR[s.nivel]} />}
          </g>
        ))}
        {rot.map((t, i) => <text key={i} className="db-ax" x={x(t)} y={H - 6} textAnchor={i === 0 ? 'start' : i === nRot ? 'end' : 'middle'}>{passo >= 3600 ? new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : hhmm(t)}</text>)}
      </svg>
      {tip}
    </div>
  );
}

function TabelaHoras({ horas, umDia, r }) {
  if (!horas.length) return <div className="db-plot empty">Sem veículos no período.</div>;
  return (
    <div className="sat-vol">
      <table className="sat-fx sat-vol-t">
        <thead><tr><th>Hora</th><th>Carro</th><th>Moto</th><th>Cam.</th><th>Ônibus</th><th title="Não classificado">N/C</th><th>Total</th><th>Pes.</th><th>Vel.</th><th title="veíc./km/faixa">Dens.</th><th>NS</th></tr></thead>
        <tbody>
          {horas.map((h) => (
            <tr key={h.t}>
              <td className="mono">{umDia ? hhmm(h.t) : ddhh(h.t)}</td>
              <td className="mono">{fN(h.cat.carro)}</td><td className="mono">{fN(h.cat.moto)}</td><td className="mono">{fN(h.cat.caminhao)}</td>
              <td className="mono">{fN(h.cat.onibus)}</td><td className="mono">{fN(h.cat.nc)}</td><td className="mono"><b>{fN(h.n)}</b></td>
              <td className="mono">{pct(h.pesados_pct)}</td><td className="mono">{f1(h.vel)}</td><td className="mono">{f1(h.densidade)}</td>
              <td>{h.nivel && <span className="sat-ns-b" style={{ background: NIVEL_COR[h.nivel] }} title={NIVEL_TXT[h.nivel]}>{h.nivel}</span>}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td>Total</td><td className="mono">{fN(r.cat.carro)}</td><td className="mono">{fN(r.cat.moto)}</td><td className="mono">{fN(r.cat.caminhao)}</td>
          <td className="mono">{fN(r.cat.onibus)}</td><td className="mono">{fN(r.cat.nc)}</td><td className="mono"><b>{fN(r.n)}</b></td><td className="mono">{pct(r.pesados_pct)}</td><td /><td className="mono">{f1(r.densidade_media)}</td><td /></tr></tfoot>
      </table>
    </div>
  );
}

function PorFaixa({ fx, faixas }) {
  if (!fx.length) return <div className="db-plot empty">Sem dados.</div>;
  const maxN = Math.max(...fx.map((f) => f.n));
  return (
    <table className="sat-fx">
      <thead><tr><th>Faixa</th><th>Volume</th><th>Vel.</th><th title="veíc./km/faixa, média do período">Dens.</th><th>Colados</th><th>Acima</th><th>Pesados</th></tr></thead>
      <tbody>
        {fx.map((f) => (
          <tr key={f.faixa}>
            <td><b>{f.faixa}</b><small>{f.faixa === 1 ? 'direita' : f.faixa === faixas ? 'esquerda' : ''}</small></td>
            <td><span className="sat-mini"><i style={{ width: `${(f.n / maxN) * 100}%` }} /></span>{fN(f.n)}</td>
            <td className="mono">{f1(f.vel)}</td>
            <td className="mono">{f1(f.densidade)}</td>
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

/** Lê os pontos do período e diz, em uma frase, o que o gráfico está mostrando. */
function leituraFluxoVel(pts) {
  if (pts.length < 12) return null;
  const med = (arr) => { const a = [...arr].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
  const vMed = med(pts.map((p) => p.vel));
  const fMax = Math.max(...pts.map((p) => p.fluxo));
  const porFluxo = [...pts].sort((a, b) => a.fluxo - b.fluxo);
  const baixos = porFluxo.slice(0, Math.floor(porFluxo.length / 2));
  const altos = porFluxo.slice(Math.floor(porFluxo.length * 0.8));
  const vBaixo = med(baixos.map((p) => p.vel)), vAlto = med(altos.map((p) => p.vel));
  const fila = pts.filter((p) => p.vel < Math.min(40, vMed * 0.55) && p.fluxo >= 60).length;
  const pFila = Math.round((fila / pts.length) * 100);
  const queda = vBaixo ? Math.round((1 - vAlto / vBaixo) * 100) : 0;
  const out = [];
  if (queda >= 15) out.push({ k: 'warn', t: `A velocidade cai cerca de ${queda}% nos momentos de mais fluxo (${f1(vBaixo)} → ${f1(vAlto)} km/h): nos picos a via chega perto da capacidade.` });
  else out.push({ k: 'ok', t: `Via estável: a velocidade fica perto de ${f1(vMed)} km/h mesmo com até ${fN(Math.round(fMax))} veíc./h por faixa.` });
  if (pFila >= 2) out.push({ k: 'bad', t: `${pFila}% dos pontos estão embaixo, com velocidade baixa: houve fila ou congestionamento em alguns momentos.` });
  return out;
}

function FluxoVelCard({ pts }) {
  const [ajuda, setAjuda] = useState(false);
  const leitura = useMemo(() => leituraFluxoVel(pts), [pts]);
  return (
    <Card title="Fluxo × velocidade" sub="cada ponto = 5 min de uma faixa · mostra quando a via fica instável"
      right={<button className={`db-lk sat-help-b ${ajuda ? 'on' : ''}`} onClick={() => setAjuda(!ajuda)}>{ajuda ? 'Ver gráfico' : '? Como ler'}</button>}>
      {ajuda ? <AjudaFluxoVel /> : <FluxoVel pts={pts} />}
      {!ajuda && leitura && <div className="sat-fv-leitura">{leitura.map((l, i) => <p key={i} className={l.k}>{l.t}</p>)}</div>}
    </Card>
  );
}

/** Explicação do gráfico, com um desenho da curva típica fluxo × velocidade. */
function AjudaFluxoVel() {
  return (
    <div className="sat-help">
      <svg viewBox="0 0 300 150" className="sat-help-svg" aria-hidden="true">
        <rect x="34" y="10" width="252" height="112" className="sat-help-bg" />
        {/* curva típica: estável no alto, desce perto da capacidade, volta por baixo no congestionamento */}
        <path d="M40 28 C120 30 170 34 205 52 C232 66 244 84 246 96 C238 108 160 116 46 118" className="sat-help-curva" />
        <circle cx="110" cy="31" r="5" className="z-ok" /><text x="110" y="22" textAnchor="middle" className="t-ok">1 · estável</text>
        <circle cx="236" cy="78" r="5" className="z-warn" /><text x="232" y="66" textAnchor="end" className="t-warn">2 · perto da capacidade</text>
        <circle cx="110" cy="116" r="5" className="z-bad" /><text x="110" y="108" textAnchor="middle" className="t-bad">3 · fila / congestionado</text>
        <text x="160" y="140" textAnchor="middle" className="t-ax">mais veículos por hora →</text>
        <text x="20" y="66" textAnchor="middle" className="t-ax" transform="rotate(-90 20 66)">mais rápido →</text>
      </svg>
      <p><b>Cada ponto</b> é uma faixa durante 5 minutos: <b>quanto mais à direita</b>, mais veículos passaram; <b>quanto mais alto</b>, mais rápido andavam.</p>
      <ol>
        <li><b className="t-ok">Estável</b>: pontos numa faixa horizontal, no alto. Mesmo com mais carros, a velocidade se mantém.</li>
        <li><b className="t-warn">Perto da capacidade</b>: à direita, os pontos começam a descer. O fluxo está no máximo e qualquer freada vira fila. Uma faixa de rodovia comporta cerca de 2.000 veíc./h.</li>
        <li><b className="t-bad">Fila / congestionado</b>: pontos embaixo e à esquerda. Velocidade baixa <i>e</i> poucos veículos passando, porque estão parados ou quase. É o pior caso.</li>
      </ol>
      <p className="muted">Pontos isolados embaixo com fluxo quase zero costumam ser um veículo lento sozinho (caminhão, moto) e não indicam problema.</p>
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

const hh = (h) => `${String(h).padStart(2, '0')}h`;
const NIVEIS = ['A', 'B', 'C', 'D', 'E', 'F'];

/** Nível de serviço acumulado por hora do dia: em que horário a via fica pior. */
function NivelHoraCard({ nh, preset }) {
  const horas = nh.horas || [];
  const P = nh.pior != null ? horas[nh.pior] : null;
  const M = nh.melhor != null ? horas[nh.melhor] : null;
  const ruim = (x) => (x.intervalos ? Math.round(((x.niveis.D + x.niveis.E + x.niveis.F) / x.intervalos) * 100) : null);
  const nDias = Math.max(0, ...horas.map((x) => x.dias));
  const periodo = preset === '7d' ? `soma de ${nDias} ${nDias === 1 ? 'dia' : 'dias'}` : preset === '24h' ? 'últimas 24 h' : 'hoje';
  const tabela = (
    <table>
      <thead><tr><th>Hora</th><th>Nível médio</th><th>Pior 15 min</th><th>% do tempo em D–F</th><th>Veíc./h</th><th>Vel. média</th><th>Densidade</th><th>Dias</th></tr></thead>
      <tbody>{horas.filter((x) => x.intervalos).map((x) => (
        <tr key={x.h}><td>{hh(x.h)}–{hh((x.h + 1) % 24)}</td><td><b style={{ color: NIVEL_COR[x.nivel] }}>{x.nivel}</b></td><td>{x.pior_nivel}</td><td>{ruim(x)}%</td>
          <td>{fN(x.veic_h)}</td><td>{f1(x.vel)} km/h</td><td>{f1(x.densidade)}</td><td>{x.dias}</td></tr>
      ))}</tbody>
    </table>
  );
  return (
    <Card title="Nível de serviço por hora do dia" table={tabela}
      sub={`acumulado do período (${periodo}) · cada barra = % do tempo em cada nível, em intervalos de 15 min · clique em Tabela para os números`}
      right={<div className="db-leg">{NIVEIS.map((n) => <span key={n} title={NIVEL_TXT[n]}><i style={{ background: NIVEL_COR[n] }} />{n}</span>)}</div>}>
      <NivelHora horas={horas} pior={nh.pior} />
      {P && (
        <div className="sat-nh-res">
          <div className="pior"><small>Pior horário</small><b>{hh(P.h)}–{hh((P.h + 1) % 24)}</b>
            <span>nível <b style={{ color: NIVEL_COR[P.nivel] }}>{P.nivel}</b> na média · {ruim(P)}% do tempo em D–F · {fN(P.veic_h)} veíc./h · {f1(P.vel)} km/h</span></div>
          {M && M.h !== P.h && <div><small>Melhor horário</small><b>{hh(M.h)}–{hh((M.h + 1) % 24)}</b>
            <span>nível <b style={{ color: NIVEL_COR[M.nivel] }}>{M.nivel}</b> · {fN(M.veic_h)} veíc./h · {f1(M.vel)} km/h</span></div>}
        </div>
      )}
    </Card>
  );
}

function NivelHora({ horas, pior }) {
  const [ref, w] = useWidth();
  const [show, hide, tip] = useTip();
  const H = 230, L = 40, B = 22, T = 22;
  if (!horas.some((x) => x.intervalos)) return <div ref={ref} className="db-plot empty">Sem veículos no período.</div>;
  const bw = (w - L) / 24;
  const y = (pct) => T + (1 - pct / 100) * (H - T - B);
  const bwr = Math.min(Math.max(4, bw * 0.72), 34);
  return (
    <div ref={ref} className="db-plot" onMouseLeave={hide}>
      <svg width={w} height={H}>
        {[0, 25, 50, 75, 100].map((v) => <g key={v}><line className="db-grid" x1={L} x2={w} y1={y(v)} y2={y(v)} /><text className="db-ax" x={L - 6} y={y(v) + 4} textAnchor="end">{v}%</text></g>)}
        {horas.map((x, i) => {
          const x0 = L + i * bw + (bw - bwr) / 2;
          let acc = 0;
          const dica = x.intervalos ? (
            <><b>{hh(x.h)}–{hh((x.h + 1) % 24)}{x.h === pior ? ' · pior horário' : ''}</b>
              <div>Nível médio <b>{x.nivel}</b> ({NIVEL_TXT[x.nivel]}) · pior 15 min: {x.pior_nivel}</div>
              {NIVEIS.filter((n) => x.niveis[n]).map((n) => <div key={n}><i style={{ background: NIVEL_COR[n] }} />{n}: {Math.round((x.niveis[n] / x.intervalos) * 100)}% do tempo</div>)}
              <div>{fN(x.veic_h)} veíc./h · {f1(x.vel)} km/h · densidade {f1(x.densidade)} veíc./km/faixa</div>
              <div>{x.dias} {x.dias === 1 ? 'dia' : 'dias'} com dado</div></>
          ) : <><b>{hh(x.h)}</b><div>Sem veículos neste horário</div></>;
          return (
            <g key={x.h} onMouseMove={(e) => show(e, dica)}>
              <rect x={L + i * bw} y={0} width={bw} height={H - B} fill="transparent" />
              {x.h === pior && <rect x={x0 - 3} y={T - 3} width={bwr + 6} height={H - T - B + 6} rx="3" className="sat-nh-pior" />}
              {/* de baixo para cima: A (livre) até F (congestionado) */}
              {x.intervalos ? NIVEIS.map((n) => {
                const v = x.niveis[n]; if (!v) return null;
                const pc = (v / x.intervalos) * 100;
                const r = <rect key={n} x={x0} y={y(acc + pc)} width={bwr} height={y(acc) - y(acc + pc)} fill={NIVEL_COR[n]} />;
                acc += pc;
                return r;
              }) : <rect x={x0} y={y(100)} width={bwr} height={y(0) - y(100)} className="sat-nh-vazio" />}
              {x.intervalos > 0 && <text x={x0 + bwr / 2} y={T - 7} textAnchor="middle" className="sat-nh-l" style={{ fill: NIVEL_COR[x.nivel] }}>{x.nivel}</text>}
              {(bw >= 26 || i % 2 === 0) && <text className={`db-ax ${x.h === pior ? 'sat-nh-ax' : ''}`} x={L + i * bw + bw / 2} y={H - 6} textAnchor="middle">{hh(x.h)}</text>}
            </g>
          );
        })}
      </svg>
      {tip}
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
function Registros({ camId, limite, onAjuda }) {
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
      <div className="sat-legcor">
        <span><i className="r" />Velocidade acima do limite{limite ? ` (${limite} km/h)` : ''}</span>
        <span><i className="r" />Headway/gap &lt; 1 s · muito colado</span>
        <span><i className="o" />1 a 2 s · abaixo da regra dos 2 segundos</span>
        <button className="db-lk" onClick={onAjuda}>O que é headway e gap?</button>
      </div>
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

/* ---------- ajuda ilustrada ---------- */

const m = (s, kmh) => Math.round(s * kmh / 3.6);

/** Carro visto de cima, apontando para a direita (frente em x + w). */
function Carro({ x, y, w = 70, cor = '#5B7393', caminhao }) {
  const h = caminhao ? 34 : 28;
  return (
    <g transform={`translate(${x},${y - h / 2})`}>
      <rect width={w} height={h} rx={caminhao ? 3 : 7} fill={cor} />
      {caminhao ? <rect x={w - 18} y="2" width="16" height={h - 4} rx="2" fill="#ffffff" opacity=".35" />
        : <><rect x={w - 24} y="4" width="11" height={h - 8} rx="2" fill="#ffffff" opacity=".45" /><rect x="10" y="5" width="9" height={h - 10} rx="2" fill="#ffffff" opacity=".3" /></>}
    </g>
  );
}

function AjudaSat({ limite, onClose }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mwrap"><div className="modal sat-help">
        <div className="panel-h"><Icon n="info" />Como ler o painel de Tráfego (SAT)<span className="r"><button className="btn icon" onClick={onClose}>✕</button></span></div>
        <div className="sat-help-b">

          <section>
            <h4>1 · Headway e gap: a distância entre um veículo e o da frente</h4>
            <svg viewBox="0 0 760 170" className="sat-fig">
              <rect x="0" y="40" width="760" height="70" fill="#3A4148" rx="4" />
              <line x1="0" y1="75" x2="760" y2="75" stroke="#fff" strokeDasharray="18 14" strokeWidth="2" opacity=".5" />
              <Carro x={90} y={57} cor="#2B5EA7" />
              <Carro x={430} y={57} cor="#5B7393" />
              <text x="125" y="98" className="sf-w" textAnchor="middle">VEÍCULO DE TRÁS</text>
              <text x="465" y="98" className="sf-w" textAnchor="middle">VEÍCULO DA FRENTE</text>
              <path d="M690 92 l40 0 m-10 -7 l10 7 l-10 7" stroke="#fff" strokeWidth="2" fill="none" opacity=".7" />
              <text x="700" y="128" className="sf-s" textAnchor="middle">sentido</text>
              {/* headway: frente a frente */}
              <line x1="160" y1="132" x2="500" y2="132" className="sf-hw" />
              <line x1="160" y1="124" x2="160" y2="140" className="sf-hw" /><line x1="500" y1="124" x2="500" y2="140" className="sf-hw" />
              <text x="330" y="156" className="sf-l hw" textAnchor="middle">HEADWAY · da frente de um até a frente do outro</text>
              {/* gap: traseira da frente até frente de trás */}
              <line x1="160" y1="20" x2="430" y2="20" className="sf-gap" transform="translate(0,0)" />
              <line x1="160" y1="12" x2="160" y2="28" className="sf-gap" /><line x1="430" y1="12" x2="430" y2="28" className="sf-gap" />
              <text x="295" y="12" className="sf-l gap" textAnchor="middle">GAP · espaço livre entre os dois</text>
            </svg>
            <p><b>Headway</b> é o tempo (ou a distância) entre a <b>frente</b> de um veículo e a <b>frente</b> do seguinte, na mesma faixa. <b>Gap</b> é o <b>espaço livre</b>: da traseira do veículo da frente até a frente do de trás. A diferença entre os dois é o comprimento do veículo da frente. A câmera mede os dois e manda no veículo de trás; em segundos e em metros (a distância depende da velocidade).</p>
          </section>

          <section>
            <h4>2 · A regra dos 2 segundos: quando a distância vira risco</h4>
            <svg viewBox="0 0 760 92" className="sat-fig">
              <rect x="20" y="20" width="144" height="26" fill="#C2363B" rx="3" />
              <rect x="164" y="20" width="144" height="26" fill="#D08A00" />
              <rect x="308" y="20" width="432" height="26" fill="#1F8A4C" opacity=".85" rx="3" />
              {[0, 1, 2, 3, 4, 5].map((t) => <g key={t}><line x1={20 + t * 144} x2={20 + t * 144} y1="46" y2="54" stroke="var(--muted)" /><text x={20 + t * 144} y="68" className="sf-s" textAnchor="middle">{t} s</text></g>)}
              <text x="92" y="38" className="sf-w" textAnchor="middle">MUITO COLADO</text>
              <text x="236" y="38" className="sf-w" textAnchor="middle">COLADO</text>
              <text x="524" y="38" className="sf-w" textAnchor="middle">DISTÂNCIA SEGURA</text>
              <text x="20" y="86" className="sf-s">a {limite} km/h: 1 s = {m(1, limite)} m · 2 s = {m(2, limite)} m · o carro percorre {m(1, limite)} m a cada segundo</text>
            </svg>
            <div className="sat-help-cores">
              <div><i style={{ background: '#C2363B' }} /><b>Vermelho · menos de 1 s</b><span>Não dá tempo de reagir se o da frente frear (o tempo de reação de um motorista é de 0,75 a 1,5 s). É o principal ponto crítico: colisão traseira.</span></div>
              <div><i style={{ background: '#D08A00' }} /><b>Laranja · de 1 a 2 s</b><span>Abaixo da regra dos 2 segundos recomendada. Normal em trânsito lento, preocupante em velocidade alta.</span></div>
              <div><i style={{ background: '#1F8A4C' }} /><b>Sem cor · 2 s ou mais</b><span>Distância adequada.</span></div>
            </div>
            <table className="sat-help-t">
              <thead><tr><th>Velocidade</th><th>1 s (muito colado)</th><th>2 s (mínimo seguro)</th><th>Distância de frenagem*</th></tr></thead>
              <tbody>{[60, 80, 100, 120].map((v) => <tr key={v}><td>{v} km/h</td><td>{m(1, v)} m</td><td>{m(2, v)} m</td><td>≈ {Math.round((v / 3.6) ** 2 / (2 * 6.5))} m</td></tr>)}</tbody>
            </table>
            <small className="muted">* só a frenagem, em pista seca (desaceleração de 6,5 m/s²), sem contar o tempo de reação.</small>
          </section>

          <section>
            <h4>3 · Velocidade</h4>
            <svg viewBox="0 0 760 100" className="sat-fig">
              {[[40, 62], [95, 70], [150, 74], [205, 78], [260, 79], [315, 83], [370, 86], [425, 91], [480, 98], [535, 104]].map(([x, v], i) => {
                const y = 88 - (v - 50) * 1.25;
                return <g key={i}><circle cx={x} cy={y} r="9" fill={v > limite ? '#C2363B' : '#5B7393'} /><text x={x} y={y + 3.5} className="sf-w sm" textAnchor="middle">{v}</text></g>;
              })}
              <line x1="20" x2="560" y1={88 - (limite - 50) * 1.25} y2={88 - (limite - 50) * 1.25} stroke="#C2363B" strokeDasharray="5 4" />
              <text x="566" y={88 - (limite - 50) * 1.25 + 4} className="sf-l" fill="#C2363B">limite {limite} km/h</text>
              <text x="566" y={88 - (limite - 50) * 1.25 + 22} className="sf-s">cada bolinha = um veículo</text>
            </svg>
            <p><b>Vermelho</b> na velocidade = acima do limite cadastrado para o ponto. <b>Velocidade média</b> é a média de todos; <b>V85</b> é a velocidade que 85% dos veículos não passam (a referência usada em engenharia de tráfego para definir limites). <b>Dispersão</b> (± km/h) mostra o quanto as velocidades variam: quanto maior, mais ultrapassagens e mais risco, mesmo com média baixa.</p>
            <p className="sat-help-obs">A velocidade do SAT é estatística: para virar multa por excesso de velocidade, o medidor precisa ser aprovado e aferido pelo Inmetro.</p>
          </section>

          <section>
            <h4>4 · Faixas e veículos pesados</h4>
            <svg viewBox="0 0 760 150" className="sat-fig">
              <rect x="0" y="10" width="760" height="130" fill="#3A4148" rx="4" />
              {[53, 96].map((y) => <line key={y} x1="0" y1={y} x2="760" y2={y} stroke="#fff" strokeDasharray="18 14" strokeWidth="2" opacity=".5" />)}
              <text x="12" y="36" className="sf-w">FAIXA 3 · esquerda</text><text x="12" y="79" className="sf-w">FAIXA 2</text><text x="12" y="122" className="sf-w">FAIXA 1 · direita</text>
              <Carro x={430} y={31} cor="#0D9488" w={120} caminhao />
              <rect x="424" y="10" width="132" height="43" fill="none" stroke="#C2363B" strokeWidth="3" rx="4" />
              <Carro x={250} y={75} cor="#2B5EA7" /><Carro x={560} y={118} cor="#0D9488" w={120} caminhao /><Carro x={300} y={118} cor="#5B7393" />
              <path d="M690 140 l0 0" />
            </svg>
            <p>A <b>faixa 1 é a mais à direita</b> no sentido do tráfego. Caminhões e ônibus devem andar pela direita (CTB art. 185, II): <b>pesado na faixa da esquerda</b> (contorno vermelho) atrapalha o fluxo e força ultrapassagens pela direita. No painel, o % mostra quantos dos pesados estavam na faixa mais à esquerda.</p>
          </section>

          <section>
            <h4>5 · Nível de serviço, densidade e ocupação</h4>
            <div className="sat-help-ns">
              {[['A', '≤ 7', 'Fluxo livre'], ['B', '≤ 11', 'Quase livre'], ['C', '≤ 16', 'Estável'], ['D', '≤ 22', 'Perto do instável'], ['E', '≤ 28', 'Na capacidade'], ['F', '> 28', 'Congestionado']].map(([l, dd, t]) => (
                <div key={l} style={{ '--ns': NIVEL_COR[l] }}><b>{l}</b><span>{t}</span><small>{dd} veíc./km/faixa</small></div>
              ))}
            </div>
            <p><b>Densidade</b> = quantos veículos cabem em 1 km de uma faixa (fluxo ÷ velocidade). O <b>nível de serviço</b> (Highway Capacity Manual) vai de <b>A</b> (livre) a <b>F</b> (congestionado). Em <b>D e E</b> qualquer freada vira efeito sanfona: é onde mais acontecem colisões traseiras em série.</p>
            <svg viewBox="0 0 760 80" className="sat-fig">
              <rect x="0" y="8" width="760" height="56" fill="#3A4148" rx="4" />
              <rect x="330" y="8" width="100" height="56" fill="#0F7BE0" opacity=".35" />
              <text x="380" y="77" className="sf-s" textAnchor="middle">zona de detecção (laço virtual)</text>
              <Carro x={360} y={36} cor="#2B5EA7" />
            </svg>
            <p><b>Ocupação</b> = % do tempo em que havia um veículo dentro da zona de detecção. Ocupação alta com velocidade baixa indica fila.</p>
          </section>

          <section>
            <h4>6 · Quedas bruscas de velocidade</h4>
            <svg viewBox="0 0 760 90" className="sat-fig">
              <polyline points="20,25 120,22 220,26 320,24 380,70 440,74 540,40 640,28 740,24" fill="none" stroke="var(--v-seq)" strokeWidth="2.5" />
              <circle cx="380" cy="70" r="7" fill="#C2363B" />
              <text x="392" y="60" className="sf-l" fill="#C2363B">queda de 40% em 5 min</text>
            </svg>
            <p>Quando a velocidade média de 5 min cai mais de 40% em relação aos 15 min anteriores, é sinal de <b>fila, acidente ou obstáculo à frente</b> (onda de choque). Quem chega rápido nessa fila é o caso clássico de engavetamento.</p>
          </section>

          <section className="sat-help-crit">
            <h4>O que olhar primeiro · pontos críticos</h4>
            <ol>
              <li><b>Muito colados (&lt; 1 s) em velocidade alta</b>, principalmente caminhões: maior risco de colisão traseira grave.</li>
              <li><b>Quedas bruscas</b>: fila se formando, risco de engavetamento.</li>
              <li><b>Nível de serviço D, E ou F</b> com muitos colados: efeito sanfona.</li>
              <li><b>Dispersão alta</b> e <b>acima do limite</b> alto: diferença de velocidade entre os veículos.</li>
              <li><b>Pesados na faixa da esquerda</b>: ultrapassagens pela direita.</li>
              <li><b>Infrações por mil veículos</b>: compara o risco entre pontos com volumes diferentes.</li>
            </ol>
            <p className="sat-help-obs">Por enquanto é estatística. Para virar infração falta a placa e a foto do veículo (LPR na mesma faixa, no mesmo instante). Os candidatos estão em <b>Analíticos de IA → Em laboratório</b>: distância de segurança (art. 192) e pesado fora da faixa da direita (art. 185).</p>
          </section>
        </div>
        <div className="mf"><span className="sp">Esc fecha</span><button className="btn" onClick={onClose}>Fechar</button></div>
      </div></div>
    </div>
  );
}
