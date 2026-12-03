// Sistema → Telemetria: como a máquina se comportou ao longo do dia (CPU, memória, rede, usuários, dados chegando).
// Os gráficos dividem o mesmo eixo de tempo: passar o mouse mostra tudo daquele minuto, para cruzar causa e efeito.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Head } from '../ui.jsx';
import { Card, useWidth } from './Dashboard.jsx';

const PERIODOS = [
  ['1h', 'Última hora', 1], ['hoje', 'Hoje', null], ['24h', '24 h', 24], ['7d', '7 dias', 24 * 7], ['30d', '30 dias', 24 * 30],
];
const fN = (v, d = 0) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: d }));
const mbps = (kbps) => (kbps == null ? null : kbps / 1000);
const hm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dhm = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '');

const PAINEIS = [
  { titulo: 'CPU e memória', unidade: '%', max: 100, series: [
    { k: 'cpu', nome: 'CPU', cor: '#2F6FED' }, { k: 'cpu_max', nome: 'CPU pico', cor: '#2F6FED', fraca: true, so: (p) => p > 60 },
    { k: 'mem', nome: 'Memória', cor: '#8E4EC6' }] },
  { titulo: 'Rede', unidade: 'Mbps', series: [
    { k: 'tx', nome: 'Saindo', cor: '#D9622B', conv: mbps, d: 1 }, { k: 'rx', nome: 'Chegando', cor: '#12A594', conv: mbps, d: 1 }] },
  { titulo: 'Uso', unidade: '', degrau: true, series: [
    { k: 'usuarios', nome: 'Usuários online', cor: '#1F8A4C', area: true }, { k: 'video', nome: 'Vendo vídeo', cor: '#C2363B' }, { k: 'gravando', nome: 'Gravando', cor: '#B8A100' }] },
  { titulo: 'Resposta do servidor', unidade: 'ms', series: [
    { k: 'req_ms', nome: 'Tempo de resposta (média)', cor: '#2F6FED' }, { k: 'lag_ms', nome: 'Atraso do Node', cor: '#C2363B' }] },
  { titulo: 'Dados chegando', unidade: '/min', series: [
    { k: 'eventos', nome: 'Eventos das câmeras', cor: '#0F7BE0', porMin: true }, { k: 'registros', nome: 'Registros gravados', cor: '#1F8A4C', porMin: true },
    { k: 'sat', nome: 'Veículos SAT', cor: '#D08A00', porMin: true }] },
];

export default function Telemetria() {
  const [per, setPer] = useState('hoje');
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const intervalo = useCallback(() => {
    const ate = new Date();
    const p = PERIODOS.find((x) => x[0] === per);
    const de = p[2] ? new Date(ate.getTime() - p[2] * 3600000) : new Date(new Date().setHours(0, 0, 0, 0));
    return { de, ate };
  }, [per]);
  const carregar = useCallback(() => {
    const { de, ate } = intervalo();
    api(`/sistema/telemetria?de=${de.toISOString()}&ate=${ate.toISOString()}`).then((r) => { setD(r); setErro(''); }).catch((e) => setErro(e.message));
  }, [intervalo]);
  useEffect(() => { setD(null); carregar(); const t = setInterval(carregar, 60000); return () => clearInterval(t); }, [carregar]);

  const k = useMemo(() => resumo(d), [d]);
  return (
    <>
      <Head crumb="Sistema" title="Telemetria do servidor">
        <div className="segtabs">{PERIODOS.map(([id, nome]) => <button key={id} className={per === id ? 'on' : ''} onClick={() => setPer(id)}>{nome}</button>)}</div>
      </Head>
      {erro && <div className="db-err">{erro}</div>}
      {!d ? <div className="panel empty">Carregando…</div> : !d.pts.length ? (
        <div className="panel empty">Ainda não há amostras neste período. O servidor grava uma por minuto a partir de agora.</div>
      ) : (
        <div className="db">
          <div className="db-kpis tm-kpis">
            <Kpi nome="CPU" v={`${fN(k.cpu)}%`} sub={`pico ${fN(k.cpuPico.v)}% às ${hm(k.cpuPico.t)} · ${d.nucleos} núcleos`} nivel={k.cpuPico.v >= 90 ? 'bad' : k.cpuPico.v >= 70 ? 'warn' : ''} />
            <Kpi nome="Memória" v={`${fN(k.mem)}%`} sub={`pico ${fN(k.memPico.v)}% às ${hm(k.memPico.t)} · ${fN(d.mem_total_gb, 1)} GB`} nivel={k.memPico.v >= 92 ? 'bad' : k.memPico.v >= 85 ? 'warn' : ''} />
            <Kpi nome="Rede saindo" v={`${fN(mbps(k.tx), 1)} Mbps`} sub={`pico ${fN(mbps(k.txPico.v), 1)} Mbps às ${hm(k.txPico.t)}${d.rede_limite_mbps ? ` · link ${d.rede_limite_mbps}` : ''}`} />
            <Kpi nome="Usuários online" v={fN(k.usuPico.v)} sub={k.usuPico.v ? `pico às ${hm(k.usuPico.t)} · ${fN(k.vidPico)} vendo vídeo no máximo` : 'ninguém no período'} rotulo="pico" />
            <Kpi nome="Tempo de resposta" v={`${fN(k.reqMs)} ms`} sub={`pior minuto ${fN(k.reqPico.v)} ms às ${hm(k.reqPico.t)}${k.erros ? ` · ${fN(k.erros)} erro(s) 5xx` : ''}`} nivel={k.reqPico.v >= 2000 ? 'bad' : k.reqPico.v >= 800 ? 'warn' : ''} />
            <Kpi nome="Eventos recebidos" v={fN(k.eventos)} sub={`${fN(k.registros)} viraram registro · ${fN(k.sat)} veículos SAT`} rotulo="total" />
          </div>

          <Card title="Ao longo do período" sub={`uma amostra a cada ${d.passo === 60 ? 'minuto' : `${d.passo / 60} min (média; picos marcados)`} · passe o mouse para ver tudo daquele momento`}>
            <Paineis pts={d.pts} passo={d.passo} limite={d.rede_limite_mbps} />
          </Card>

          <Card title="Câmeras: estão respondendo?" sub="teste a cada minuto até a câmera, através do túnel Varco · HTTP (página da câmera) e RTSP (vídeo)">
            <Cameras cams={d.cameras || []} de={d.pts[0].t} ate={d.pts[d.pts.length - 1].t} passo={d.passo} />
          </Card>

          <Card title="Os usuários afetaram o servidor?" sub="médias por quantidade de usuários online, no período escolhido">
            <Impacto imp={d.impacto} />
          </Card>
          <p className="tm-nota">Amostras guardadas por {d.retencao_dias} dias · última em {d.ultima ? dhm(d.ultima) : '—'}. CPU e memória são da máquina inteira (AWS), não só do sistema.</p>
        </div>
      )}
    </>
  );
}

function Kpi({ nome, v, sub, nivel = '', rotulo }) {
  return <div className={`panel tm-kpi ${nivel}`}><small>{nome}{rotulo ? <em> · {rotulo}</em> : ' · média'}</small><b>{v}</b><span>{sub}</span></div>;
}

function resumo(d) {
  const pts = d?.pts || [];
  const media = (k) => { const v = pts.map((p) => p[k]).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const pico = (k) => pts.reduce((a, p) => (p[k] != null && (a.v == null || p[k] > a.v) ? { v: p[k], t: p.t } : a), { v: null, t: null });
  const soma = (k) => pts.reduce((a, p) => a + (p[k] || 0), 0);
  const reqs = soma('req');
  return {
    cpu: media('cpu'), cpuPico: pico('cpu_max'), mem: media('mem'), memPico: pico('mem'), tx: media('tx'), txPico: pico('tx_max'),
    usuPico: pico('usuarios'), vidPico: pico('video').v, reqMs: reqs ? pts.reduce((a, p) => a + (p.req || 0) * (p.req_ms || 0), 0) / reqs : null,
    reqPico: pico('req_ms_max'), erros: soma('req_erros'), eventos: soma('eventos'), registros: soma('registros'), sat: soma('sat'),
  };
}

/** Painéis empilhados com o mesmo eixo de tempo e uma linha de leitura comum. */
function Paineis({ pts, passo, limite }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const L = 52, R = 12, PH = 96, GAP = 30, TOP = 18, B = 22;
  const H = TOP + PAINEIS.length * (PH + GAP) - GAP + B;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t || t0 + 1;
  const x = (t) => L + ((t - t0) / Math.max(1, t1 - t0)) * (w - L - R);
  const valor = (p, s) => { const v = p[s.k]; if (v == null) return null; const c = s.conv ? s.conv(v) : v; return s.porMin && passo > 60 ? c / (passo / 60) : c; };
  const marcas = useMemo(() => {
    const n = Math.max(2, Math.floor((w - L - R) / 110));
    return Array.from({ length: n + 1 }, (_, i) => t0 + ((t1 - t0) * i) / n);
  }, [w, t0, t1]);
  const multiDia = t1 - t0 > 26 * 3600000;

  const mover = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    if (px < L) { setHover(null); return; }
    const t = t0 + ((px - L) / (w - L - R)) * (t1 - t0);
    let best = pts[0];
    for (const p of pts) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
    setHover(best);
  };

  return (
    <div ref={ref} className="db-plot tm-plot" onMouseLeave={() => setHover(null)}>
      <svg width={w} height={H} onMouseMove={mover}>
        {PAINEIS.map((pn, i) => {
          const y0 = TOP + i * (PH + GAP);
          const vals = pts.flatMap((p) => pn.series.map((s) => valor(p, s))).filter((v) => v != null);
          const top = pn.max || Math.max(pn.unidade === 'Mbps' && limite ? limite : 0, ...vals, pn.degrau ? 2 : 1) * 1.15;
          const y = (v) => y0 + PH - (Math.min(v, top) / top) * PH;
          return (
            <g key={pn.titulo}>
              <text x={L} y={y0 - 6} className="tm-pt">{pn.titulo}{pn.unidade ? ` (${pn.unidade})` : ''}</text>
              <line x1={L} x2={w - R} y1={y0 + PH} y2={y0 + PH} className="db-grid" />
              <line x1={L} x2={w - R} y1={y0} y2={y0} className="db-grid" />
              <text x={L - 6} y={y0 + 4} textAnchor="end" className="db-ax">{fN(top, top < 10 ? 1 : 0)}</text>
              <text x={L - 6} y={y0 + PH + 4} textAnchor="end" className="db-ax">0</text>
              {pn.unidade === 'Mbps' && limite && <line x1={L} x2={w - R} y1={y(limite)} y2={y(limite)} className="tm-lim" />}
              {pn.series.map((s) => {
                let dd = ''; let ant = null;
                for (const p of pts) {
                  const v = valor(p, s);
                  if (v == null || (s.so && !s.so(v))) { ant = null; continue; }
                  const X = x(p.t), Y = y(v);
                  if (ant == null) dd += `M${X},${Y}`;
                  else dd += pn.degrau ? `H${X}V${Y}` : `L${X},${Y}`;
                  ant = p;
                }
                if (!dd) return null;
                return (
                  <g key={s.k}>
                    {s.area && <path d={`${dd}V${y0 + PH}H${x(pts[0].t)}Z`} fill={s.cor} opacity=".12" />}
                    <path d={dd} fill="none" stroke={s.cor} strokeWidth={s.fraca ? 1 : 1.6} opacity={s.fraca ? 0.35 : 1} strokeDasharray={s.fraca ? '2 2' : undefined} />
                  </g>
                );
              })}
            </g>
          );
        })}
        {marcas.map((t) => <text key={t} x={x(t)} y={H - 4} textAnchor="middle" className="db-ax">{multiDia ? dhm(t) : hm(t)}</text>)}
        {hover && <line x1={x(hover.t)} x2={x(hover.t)} y1={TOP - 4} y2={H - B} className="tm-cursor" />}
      </svg>
      <div className="tm-leg">{PAINEIS.flatMap((pn) => pn.series.filter((s) => !s.fraca)).map((s) => <span key={s.k}><i style={{ background: s.cor }} />{s.nome}</span>)}</div>
      {hover && (
        <div className="db-tip tm-tip" style={{ left: Math.min(x(hover.t) + 14, w - 250), top: 10 }}>
          <b>{multiDia ? dhm(hover.t) : hm(hover.t)}{passo > 60 ? ` (+${passo / 60} min)` : ''}</b>
          <div>CPU <b>{fN(hover.cpu)}%</b>{hover.cpu_max != null && passo > 60 ? ` (pico ${fN(hover.cpu_max)}%)` : ''} · memória <b>{fN(hover.mem)}%</b></div>
          <div>Rede: saindo <b>{fN(mbps(hover.tx), 1)}</b> · chegando <b>{fN(mbps(hover.rx), 1)}</b> Mbps</div>
          <div>Usuários <b>{fN(hover.usuarios)}</b> ({fN(hover.abas)} telas) · vídeo <b>{fN(hover.video)}</b> · gravando {fN(hover.gravando)}</div>
          <div>Resposta <b>{fN(hover.req_ms)} ms</b> (pior {fN(hover.req_ms_max)}) · {fN(hover.req)} req · atraso {fN(hover.lag_ms)} ms</div>
          <div>Eventos {fN(hover.eventos)} · registros {fN(hover.registros)} · SAT {fN(hover.sat)}</div>
          <div>Câmeras online {fN(hover.cams_online)}/{fN(hover.cams_total)} · disco livre {fN(hover.disco, 1)} GB</div>
        </div>
      )}
    </div>
  );
}

function Impacto({ imp }) {
  if (!imp?.length) return <div className="db-empty">Sem amostras.</div>;
  const base = imp.find((r) => r.usuarios === '0' || r.usuarios === '1');
  const topo = imp[imp.length - 1];
  let frase = null;
  if (base && topo && topo !== base && topo.minutos >= 5) {
    const dc = (topo.cpu ?? 0) - (base.cpu ?? 0);
    const dr = (topo.req_ms ?? 0) - (base.req_ms ?? 0);
    frase = Math.abs(dc) < 5 && Math.abs(dr) < 100
      ? `Com ${topo.usuarios} usuários o servidor ficou praticamente igual a com ${base.usuarios}: CPU ${fN(base.cpu)}% → ${fN(topo.cpu)}%, resposta ${fN(base.req_ms)} → ${fN(topo.req_ms)} ms.`
      : `Com ${topo.usuarios} usuários a CPU média foi de ${fN(base.cpu)}% para ${fN(topo.cpu)}% e a resposta de ${fN(base.req_ms)} para ${fN(topo.req_ms)} ms (comparado com ${base.usuarios}).`;
  }
  return (
    <>
      {frase && <p className="tm-frase">{frase}</p>}
      <div className="db-table">
        <table>
          <thead><tr><th>Usuários online</th><th>Tempo no período</th><th>CPU média (pico)</th><th>Memória</th><th>Rede saindo média (pico)</th><th>Resposta média</th><th>Atraso pior</th></tr></thead>
          <tbody>{imp.map((r) => (
            <tr key={r.usuarios}><td><b>{r.usuarios}</b></td><td>{r.minutos >= 120 ? `${fN(r.minutos / 60, 1)} h` : `${fN(r.minutos)} min`}</td>
              <td>{fN(r.cpu)}% ({fN(r.cpu_max)}%)</td><td>{fN(r.mem)}%</td><td>{fN(mbps(r.tx), 1)} ({fN(mbps(r.tx_max), 1)}) Mbps</td>
              <td>{fN(r.req_ms)} ms</td><td>{fN(r.lag_ms)} ms</td></tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

const agoTxt = (s) => (s == null ? '—' : s < 90 ? `há ${s} s` : s < 5400 ? `há ${Math.round(s / 60)} min` : `há ${fN(s / 3600, 1)} h`);
const corOk = (ok) => (ok == null ? 'var(--mute-bg)' : ok >= 0.99 ? '#1F8A4C' : ok > 0 ? '#D08A00' : '#C2363B');

function Cameras({ cams, de, ate, passo }) {
  if (!cams.length) return <div className="db-empty">Nenhuma câmera ativa.</div>;
  const larg = Math.max(1, ate - de + passo * 1000);
  return (
    <div className="tm-cams">
      {cams.map((c) => {
        const a = c.agora;
        const testado = c.tem_rtsp || (c.tem_http && !c.so_envia);
        const ok = a ? (a.rtsp_ok ?? a.http_ok) : null;
        const disp = c.rtsp.disp ?? c.http.disp;
        return (
          <div key={c.id} className="tm-cam">
            <div className="tm-cam-n">
              <b>{c.codigo}</b><span>{c.nome}</span>
              {!testado ? <span className="badge st-mute">só envia (sem teste)</span>
                : ok == null ? <span className="badge st-mute">sem amostra ainda</span>
                  : ok ? <span className="badge st-ok">respondendo</span>
                    : <span className="badge st-bad" title={a.rtsp_erro || a.http_erro || ''}>sem resposta{a.rtsp_erro || a.http_erro ? ` · ${a.rtsp_erro || a.http_erro}` : ''}</span>}
            </div>
            <div className="tm-cam-m">
              <div><small>Disponível</small><b className={disp != null && disp < 95 ? 'bad' : ''}>{disp == null ? '—' : `${fN(disp, 1)}%`}</b></div>
              <div><small>HTTP (média · pico)</small><b>{c.http.ms != null ? `${fN(c.http.ms)} ms` : '—'}</b><span>{c.http.max ? `${fN(c.http.max)} ms` : ''}</span></div>
              <div><small>RTSP (média · pico)</small><b>{c.rtsp.ms != null ? `${fN(c.rtsp.ms)} ms` : '—'}</b><span>{c.rtsp.max ? `${fN(c.rtsp.max)} ms` : ''}</span></div>
              <div><small>Quedas</small><b className={c.quedas ? 'bad' : ''}>{fN(c.quedas)}</b><span>{c.ultima_queda ? `última ${hm(c.ultima_queda)}` : ''}</span></div>
              <div><small>Último evento</small><b>{agoTxt(a?.ultimo_evento_s)}</b><span>{a?.estado || ''}</span></div>
            </div>
            <div className="tm-cam-faixa" title="verde = respondeu · laranja = falhou em parte do intervalo · vermelho = não respondeu · cinza = sem teste">
              {c.serie.map((p) => (
                <i key={p.t} style={{ left: `${((p.t - de) / larg) * 100}%`, width: `${Math.max(0.15, ((passo * 1000) / larg) * 100)}%`, background: corOk(p.ok) }}
                  title={`${hm(p.t)} · ${p.ok == null ? 'sem teste' : p.ok >= 0.99 ? 'respondeu' : p.ok > 0 ? `respondeu ${Math.round(p.ok * 100)}% das vezes` : 'não respondeu'}${p.rtsp_ms != null ? ` · RTSP ${p.rtsp_ms} ms` : ''}${p.http_ms != null ? ` · HTTP ${p.http_ms} ms` : ''}`} />
              ))}
            </div>
          </div>
        );
      })}
      <p className="tm-nota">O túnel Varco abre uma porta no próprio servidor; conectar nela só prova que o túnel está rodando. Por isso o teste vai até a câmera: um pedido HTTP (qualquer resposta conta, até "senha necessária") e um OPTIONS no RTSP. O tempo é a ida e volta servidor → túnel → câmera. Câmeras que só enviam (ITSCAM REST, SAT) não são testadas: o sinal de vida delas é o último evento.</p>
    </div>
  );
}
