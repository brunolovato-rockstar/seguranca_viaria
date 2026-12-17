// Sistema → Armazenamento e backup: quanto o disco ocupa e por quê (por mês e por dia), quando enche,
// e o fluxo do backup por mês: gerar → baixar → apagar o mês do servidor → remover o pacote. Restaurar volta um mês.
// Regras no servidor: server/src/services/backup.js
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { api, getToken } from '../api.js';
import { useApp } from '../App.jsx';
import { Head, Icon, copiarTexto, fmtBytes, fmtDT } from '../ui.jsx';
import { useWidth } from './Dashboard.jsx';

const GB = 1073741824;
const nomeMes = (m) => { const [a, mm] = m.split('-'); return `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(mm) - 1]}/${a.slice(2)}`; };
const n = (v) => Number(v || 0).toLocaleString('pt-BR');
const nivelDe = (pct) => (pct >= 80 ? 'bad' : pct >= 70 ? 'warn' : 'ok');

export default function Backup() {
  const { toast } = useApp();
  const [d, setD] = useState(null);
  const [sel, setSel] = useState([]);
  const [video, setVideo] = useState(true);
  const [ordem, setOrdem] = useState('mes');
  const [apagar, setApagar] = useState(null); // mês no diálogo de apagar
  const ler = useCallback((forcar) => api(`/backup${forcar ? '?forcar=1' : ''}`).then(setD).catch((e) => toast(e.message, 'bad')), [toast]);
  useEffect(() => { ler(); }, [ler]);
  // com trabalho em andamento: acompanha de 2 em 2 s; quando termina, relê tudo
  useEffect(() => {
    if (!d?.trabalho) { const t = setInterval(() => ler(), 60000); return () => clearInterval(t); }
    const t = setInterval(() => api('/backup/andamento').then((a) => {
      if (a.trabalho) setD((x) => ({ ...x, trabalho: a.trabalho, backups: a.backups }));
      else ler(true);
    }).catch(() => {}), 2000);
    return () => clearInterval(t);
  }, [d?.trabalho, ler]);

  if (!d) return <><Head crumb="Sistema" title="Armazenamento e backup" /><div className="empty">Medindo o disco…</div></>;
  const pct = Math.round((d.disco.usado / d.disco.total) * 100);
  const nivel = nivelDe(pct);
  const situacao = situacaoDosMeses(d.backups);
  const meses = [...d.meses].sort((a, b) => (ordem === 'uso' ? (b.fotos + b.videos) - (a.fotos + a.videos) : a.mes.localeCompare(b.mes)));
  const selBytes = d.meses.filter((m) => sel.includes(m.mes)).reduce((s, m) => s + m.fotos + (video ? m.videos : 0), 0);
  const noServidor = d.backups.filter((b) => !b.externo).reduce((s, b) => s + b.arquivos.filter((a) => a.no_servidor).reduce((x, a) => x + (a.bytes || 0), 0), 0);
  const ocupado = !!d.trabalho;

  const gerar = async () => {
    try { await api('/backup', { method: 'POST', body: { meses: sel, video } }); toast('Backup iniciado: acompanhe abaixo.'); setSel([]); ler(); } catch (e) { toast(e.message, 'bad'); }
  };
  const alternar = (m) => setSel((s) => (s.includes(m) ? s.filter((x) => x !== m) : [...s, m]));

  return (
    <>
      <Head crumb="Sistema" title="Armazenamento e backup">
        <span className="muted" style={{ fontSize: 12.5 }}>medido {fmtDT(d.medido_em)}</span>
        <button className="btn" onClick={() => ler(true)} disabled={ocupado}><Icon n="history" />Medir de novo</button>
      </Head>

      {nivel !== 'ok' && (
        <div className={`bk-alerta bk-${nivel}`}><Icon n="alert" />
          Disco em <b>{pct}%</b>. {nivel === 'bad' ? 'Acima de 80%: ' : 'Passou de 70%: '}
          faça o backup dos meses mais antigos, baixe e apague do servidor.
        </div>
      )}

      <div className="kpis">
        <div className="panel kpi">
          <small>Disco do servidor</small>
          <b className={`bk-t-${nivel}`}>{pct}%</b>
          <div className="bk-medidor"><i className={`bk-${nivel}`} style={{ width: `${Math.min(100, pct)}%` }} /><s style={{ left: '70%' }} title="70%" /><s style={{ left: '80%' }} title="80%" /></div>
          <small>{fmtBytes(d.disco.livre)} livres de {fmtBytes(d.disco.total)}</small>
        </div>
        <div className="panel kpi"><small>Entrando por dia (últimos 7 dias)</small><b>{fmtBytes(d.ritmo_dia)}</b><small>fotos + vídeos</small></div>
        <div className="panel kpi">
          <small>Previsão no ritmo atual</small>
          <b className={d.dias_ate_80 === 0 ? 'bk-t-bad' : d.dias_ate_80 != null && d.dias_ate_80 < 30 ? 'bk-t-warn' : ''}>{prev(d.dias_ate_80, '80%')}</b>
          <small>{prev(d.dias_ate_70, '70%')}</small>
        </div>
        <div className="panel kpi"><small>Pacotes de backup no servidor</small><b>{fmtBytes(noServidor)}</b><small>{d.backups.length} pacote(s) · remova depois de baixar</small></div>
      </div>

      <div className="panel bk-sec">
        <div className="panel-h">Ocupação por mês<span className="r">
          <span className="muted" style={{ fontSize: 12.5 }}>clique num mês para selecionar</span>
          <div className="segtabs xs">{[['mes', 'Por mês'], ['uso', 'Maior uso']].map(([k, t]) => <button key={k} className={ordem === k ? 'on' : ''} onClick={() => setOrdem(k)}>{t}</button>)}</div>
        </span></div>
        <BarrasMes meses={meses} sel={sel} onClick={alternar} />
        <div className="tablewrap">
          <table className="bk-tab">
            <thead><tr><th /><th>Mês</th><th>Registros</th><th>Infrações</th><th>Fotos</th><th>Vídeos</th><th>Total</th><th>Backup</th><th /></tr></thead>
            <tbody>
              {meses.map((m) => {
                const s = situacao[m.mes] || {};
                const atual = m.mes >= d.mes_atual;
                return (
                  <tr key={m.mes} className={sel.includes(m.mes) ? 'bk-on' : ''}>
                    <td><input type="checkbox" checked={sel.includes(m.mes)} onChange={() => alternar(m.mes)} disabled={ocupado} /></td>
                    <td><b>{nomeMes(m.mes)}</b>{atual && <small className="muted"> · em andamento</small>}</td>
                    <td className="mono">{n(m.registros)}</td>
                    <td><span className="mono">{n(m.infracoes)}</span>
                      <small className="muted"> · {n(m.aprovados)} aprov. · {n(m.descartados)} desc.{m.em_triagem ? ` · ${n(m.em_triagem)} em triagem` : ''}</small></td>
                    <td className="mono">{fmtBytes(m.fotos)}</td>
                    <td className="mono">{fmtBytes(m.videos)}</td>
                    <td className="mono"><b>{fmtBytes(m.fotos + m.videos)}</b></td>
                    <td><Situacao s={s} /></td>
                    <td>{s.baixado && !atual && m.registros > 0 && (
                      <button className="btn sm" disabled={ocupado} onClick={() => setApagar(m)} title="Tira do servidor os registros deste mês que já estão no backup baixado"><Icon n="trash" />Apagar do servidor</button>)}</td>
                  </tr>
                );
              })}
              {!meses.length && <tr><td colSpan={9} className="empty">Nada gravado ainda.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className={`bk-acao ${sel.length ? 'on' : ''}`}>
          <span><b>{sel.length}</b> mês(es) selecionado(s) · ~<b>{fmtBytes(selBytes)}</b></span>
          <label className="bk-chk"><input type="checkbox" checked={video} onChange={(e) => setVideo(e.target.checked)} /> incluir os vídeos</label>
          <span className="muted" style={{ fontSize: 12.5 }}>O pacote fica no servidor até você baixar: precisa desse espaço livre ({fmtBytes(d.disco.livre)} hoje).</span>
          <button className="btn pri" disabled={!sel.length || ocupado || selBytes * 1.05 + 2 * GB > d.disco.livre} onClick={gerar}><Icon n="download" />Gerar backup</button>
        </div>
      </div>

      <div className="panel bk-sec">
        <div className="panel-h">Últimos 30 dias<span className="r muted">quanto entrou em cada dia</span></div>
        <BarrasDia dias={d.dias} />
      </div>

      <div className="panel bk-sec">
        <div className="panel-h">Backups<span className="r muted">gerar → baixar → apagar o mês do servidor → remover o pacote</span></div>
        {!d.backups.length && <div className="empty">Nenhum backup ainda. Selecione os meses acima e clique em Gerar backup.</div>}
        {d.backups.map((b) => <Pacote key={b.id} b={b} trabalho={d.trabalho} ocupado={ocupado} toast={toast} ler={ler} />)}
      </div>

      <TrazerDeVolta externo={d.externo} ler={() => ler(true)} toast={toast} />

      {apagar && <ApagarMes m={apagar} onClose={() => setApagar(null)} onFeito={() => { setApagar(null); ler(true); }} toast={toast} />}
    </>
  );
}

const prev = (dias, rot) => (dias == null ? `${rot}: sem previsão` : dias === 0 ? `${rot}: já passou` : `${rot} em ~${dias} dia${dias === 1 ? '' : 's'}`);

/** Por mês: tem backup? baixado? apagado do servidor? restaurado? (o mais avançado entre os pacotes) */
function situacaoDosMeses(backups) {
  const s = {};
  for (const b of backups) {
    if (b.status !== 'pronto') continue;
    for (const m of b.meses) {
      const arqs = b.arquivos.filter((a) => a.mes === m);
      const x = (s[m] ||= {});
      x.backup = true;
      if (arqs.length && arqs.every((a) => a.baixado_em)) x.baixado = true;
      if (b.apagados?.[m]) x.apagado = b.apagados[m];
      if (b.restaurados?.[m]) x.restaurado = b.restaurados[m];
    }
  }
  return s;
}
function Situacao({ s }) {
  if (s.restaurado && (!s.apagado || s.restaurado.em > s.apagado.em)) return <span className="badge st-acc" title={`Restaurado em ${fmtDT(s.restaurado.em)}`}>Restaurado</span>;
  if (s.apagado) return <span className="badge st-mute" title={`${s.apagado.registros} registros apagados em ${fmtDT(s.apagado.em)}`}>No backup · fora do servidor</span>;
  if (s.baixado) return <span className="badge st-ok">Baixado</span>;
  if (s.backup) return <span className="badge st-warn">Backup gerado · falta baixar</span>;
  return <span className="muted">—</span>;
}

function BarrasMes({ meses, sel, onClick }) {
  const [ref, w] = useWidth();
  const H = 170, B = 22, T = 18;
  const max = Math.max(1, ...meses.map((m) => m.fotos + m.videos));
  const slot = Math.min(120, (w - 20) / Math.max(1, meses.length));
  const bw = Math.min(70, slot - 12);
  const y = (v) => T + (H - T - B) * (1 - v / max);
  return (
    <div ref={ref} className="db-plot bk-plot">
      <svg width={w} height={H}>
        {meses.map((m, i) => {
          const x = 10 + i * slot + 6;
          const on = sel.includes(m.mes);
          return (
            <g key={m.mes} className={`bk-bar ${on ? 'on' : ''}`} onClick={() => onClick(m.mes)}>
              <title>{`${nomeMes(m.mes)}: fotos ${fmtBytes(m.fotos)} · vídeos ${fmtBytes(m.videos)}`}</title>
              <rect x={x - 3} y={T - 4} width={bw + 6} height={H - T - B + 8} className="bk-hit" rx="4" />
              <rect x={x} y={y(m.fotos + m.videos)} width={bw} height={Math.max(0, y(m.fotos) - y(m.fotos + m.videos))} className="bk-vid" />
              <rect x={x} y={y(m.fotos)} width={bw} height={Math.max(0, H - B - y(m.fotos))} className="bk-fot" />
              <text x={x + bw / 2} y={y(m.fotos + m.videos) - 5} textAnchor="middle" className="db-ax">{fmtBytes(m.fotos + m.videos)}</text>
              <text x={x + bw / 2} y={H - 6} textAnchor="middle" className={`db-ax ${on ? 'bk-lbl-on' : ''}`}>{nomeMes(m.mes)}</text>
            </g>
          );
        })}
      </svg>
      <div className="tm-leg"><span><i className="bk-fot-c" />Fotos</span><span><i className="bk-vid-c" />Vídeos</span></div>
    </div>
  );
}
function BarrasDia({ dias }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const H = 120, B = 20, T = 10;
  const max = Math.max(1, ...dias.map((x) => x.fotos + x.videos));
  const passo = (w - 20) / Math.max(1, dias.length);
  const y = (v) => T + (H - T - B) * (1 - v / max);
  return (
    <div ref={ref} className="db-plot bk-plot" onMouseLeave={() => setHover(null)}>
      <svg width={w} height={H}>
        {dias.map((x, i) => {
          const X = 10 + i * passo + 1, bw = Math.max(2, passo - 3);
          return (
            <g key={x.dia} onMouseEnter={() => setHover({ ...x, X })}>
              <rect x={X} y={y(x.fotos + x.videos)} width={bw} height={Math.max(0, y(x.fotos) - y(x.fotos + x.videos))} className="bk-vid" />
              <rect x={X} y={y(x.fotos)} width={bw} height={Math.max(0, H - B - y(x.fotos))} className="bk-fot" />
              {(i % 5 === 0 || i === dias.length - 1) && <text x={X + bw / 2} y={H - 5} textAnchor="middle" className="db-ax">{x.dia.slice(8)}/{x.dia.slice(5, 7)}</text>}
            </g>
          );
        })}
      </svg>
      {hover && <div className="db-tip" style={{ left: Math.min(hover.X + 12, w - 220), top: 6 }}>
        <b>{hover.dia.split('-').reverse().join('/')}</b>
        <div>Fotos {fmtBytes(hover.fotos)} · vídeos {fmtBytes(hover.videos)}</div><div>{n(hover.registros)} registros</div>
      </div>}
    </div>
  );
}

function Pacote({ b, trabalho, ocupado, toast, ler }) {
  const [hist, setHist] = useState(false);
  const meu = trabalho && b.id === trabalho.id;
  const naoBaixados = b.arquivos.filter((a) => !a.baixado_em);
  const noServ = b.arquivos.filter((a) => a.no_servidor);
  const apagou = Object.keys(b.apagados || {});
  const passos = [
    ['Gerado', b.status === 'pronto'],
    ['Baixado', b.arquivos.length > 0 && !naoBaixados.length],
    ['Mês apagado do servidor', b.meses.every((m) => b.apagados?.[m])],
    ['Pacote removido do servidor', b.status === 'pronto' && !noServ.length],
  ];
  const acao = async (fn, ok) => { try { await fn(); if (ok) toast(ok); ler(true); } catch (e) { toast(e.message, 'bad'); } };
  const link = (nome) => `/api/backup/${b.id}/arquivo/${encodeURIComponent(nome)}?token=${encodeURIComponent(getToken() || '')}`;
  const scp = `scp -i caminho\\da\\chave.pem -r ubuntu@${window.location.hostname}:${b.pasta} .`;
  return (
    <div className="bk-pac">
      <div className="bk-pac-h">
        <div>
          <b>{b.meses.map(nomeMes).join(', ')}</b>{!b.video && <small className="muted"> · sem vídeo</small>}{b.externo && <span className="badge st-acc" style={{ marginLeft: 8 }}>trazido de volta</span>}
          <div className="muted" style={{ fontSize: 12.5 }}>{fmtDT(b.criado_em)} · {b.criado_por} · {b.bytes ? fmtBytes(b.bytes) : '…'} · {Object.values(b.registros || {}).reduce((s, x) => s + x, 0).toLocaleString('pt-BR')} registros</div>
        </div>
        <div className="bk-passos">
          {passos.map(([t, ok], i) => <Fragment key={t}>{i > 0 && <span className="bk-seta">›</span>}<span className={ok ? 'ok' : ''}>{ok ? '✓ ' : ''}{t}</span></Fragment>)}
        </div>
      </div>
      {(b.status === 'gerando' || meu) && (
        <div className="bk-prog"><div><i style={{ width: `${trabalho?.progresso || 3}%` }} /></div><span>{trabalho?.etapa || 'Gerando…'} {trabalho?.progresso ? `· ${trabalho.progresso}%` : ''}</span></div>
      )}
      {b.status === 'erro' && <div className="bk-alerta bk-bad"><Icon n="alert" />Falhou: {b.erro}</div>}
      {b.status === 'pronto' && (
        <table className="bk-arq">
          <tbody>
            {b.arquivos.map((a) => (
              <tr key={a.nome}>
                <td className="mono">{a.nome}</td><td className="mono">{fmtBytes(a.bytes)}</td>
                <td className="mono muted" title={a.sha256}>{a.sha256 ? `sha256 ${a.sha256.slice(0, 10)}…` : ''}</td>
                <td>{a.baixado_em ? <span className="badge st-ok" title={`${fmtDT(a.baixado_em)} · ${a.baixado_por}`}>baixado</span> : <span className="badge st-warn">falta baixar</span>}</td>
                <td>{a.no_servidor ? <a className="btn sm" href={link(a.nome)} download><Icon n="download" />Baixar</a> : <span className="muted">fora do servidor</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="bk-pac-f">
        {b.status === 'pronto' && noServ.length > 0 && <>
          <button className="btn sm" onClick={() => copiarTexto(scp).then((ok) => toast(ok ? 'Comando scp copiado.' : scp))} title={scp}><Icon n="copy" />Copiar comando scp</button>
          {naoBaixados.length > 0 && <button className="btn sm" disabled={ocupado} onClick={() => acao(() => api(`/backup/${b.id}/baixado`, { method: 'POST', body: {} }), 'Marcado como baixado.')}>Já baixei pelo scp e conferi</button>}
        </>}
        {b.status === 'pronto' && b.meses.map((m) => (b.arquivos.some((a) => a.mes === m && a.tipo === 'registros' && a.no_servidor)
          ? <button key={m} className="btn sm" disabled={ocupado} onClick={() => { if (window.confirm(`Restaurar ${nomeMes(m)} a partir deste pacote? Os registros que não estão no servidor voltam (mesmo número, fotos e vídeos); os que já estão ficam como estão. Nada volta para a fila da PRF.`)) acao(() => api(`/backup/${b.id}/restaurar`, { method: 'POST', body: { mes: m } }), 'Restauração iniciada.'); }}><Icon n="history" />Restaurar {nomeMes(m)}</button>
          : null))}
        {noServ.length > 0 && !b.externo && <button className="btn sm" disabled={ocupado || (b.status === 'pronto' && naoBaixados.length > 0)} title={naoBaixados.length ? 'Baixe antes de remover' : 'Libera o espaço do pacote no servidor; o que você baixou continua valendo'}
          onClick={() => { if (window.confirm('Remover os arquivos deste pacote do servidor? Guarde bem a cópia baixada: ela passa a ser a única.')) acao(() => api(`/backup/${b.id}/arquivos`, { method: 'DELETE' }), 'Pacote removido do servidor.'); }}><Icon n="trash" />Remover do servidor</button>}
        <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => setHist(!hist)}>{hist ? 'Esconder' : 'Histórico'}{apagou.length ? ` · apagado: ${apagou.map(nomeMes).join(', ')}` : ''}</button>
      </div>
      {hist && <ul className="bk-hist">{[...b.historico].reverse().map((h, i) => <li key={i}><span className="mono">{fmtDT(h.em)}</span> <b>{h.acao}</b> · {h.por}{h.detalhe ? ` · ${h.detalhe}` : ''}</li>)}</ul>}
    </div>
  );
}

function ApagarMes({ m, onClose, onFeito, toast }) {
  const [txt, setTxt] = useState('');
  const [vencidos, setVencidos] = useState(false);
  const [indo, setIndo] = useState(false);
  const fica = m.em_triagem - (vencidos ? m.vencidos : 0);
  const ir = async () => {
    setIndo(true);
    try {
      const r = await api(`/backup/meses/${m.mes}/apagar`, { method: 'POST', body: { confirmacao: txt, vencidos } });
      toast(`${nomeMes(m.mes)}: ${n(r.apagados)} registros apagados, ${fmtBytes(r.bytes)} liberados${r.mantidos ? ` · ${n(r.mantidos)} ficaram` : ''}.`);
      onFeito();
    } catch (e) { toast(e.message, 'bad'); setIndo(false); }
  };
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && !indo && onClose()}>
      <div className="mwrap sm"><div className="modal">
        <div className="panel-h">Apagar {nomeMes(m.mes)} do servidor</div>
        <div className="bk-dlg">
          <p>Tira do servidor os registros de <b>{nomeMes(m.mes)}</b> que estão no backup baixado: dados, fotos e vídeos (~{fmtBytes(m.fotos + m.videos)}).
            Depois, só voltam pelo <b>Restaurar</b>, com o pacote.</p>
          <ul>
            <li>Saem: aprovados e descartados já entregues à PRF, e as leituras de placa.</li>
            <li>Ficam no servidor: o que está em triagem ou ainda indo para a PRF{fica > 0 ? <> (<b>{n(fica)}</b> registros)</> : ''}.</li>
          </ul>
          {m.vencidos > 0 && <label className="bk-chk"><input type="checkbox" checked={vencidos} onChange={(e) => setVencidos(e.target.checked)} />
            Apagar também os <b>{n(m.vencidos)}</b> em triagem com prazo vencido (não podem mais virar notificação)</label>}
          <label className="bk-conf">Para confirmar, digite <b className="mono">{m.mes}</b>
            <input autoFocus value={txt} onChange={(e) => setTxt(e.target.value)} placeholder={m.mes} onKeyDown={(e) => e.key === 'Enter' && txt === m.mes && ir()} /></label>
        </div>
        <div className="mf"><button className="btn" onClick={onClose} disabled={indo}>Cancelar</button>
          <button className="btn pri" disabled={txt !== m.mes || indo} onClick={ir}><Icon n="trash" />{indo ? 'Apagando…' : 'Apagar do servidor'}</button></div>
      </div></div>
    </div>
  );
}

function TrazerDeVolta({ externo, ler, toast }) {
  const [aberto, setAberto] = useState(false);
  const host = window.location.hostname;
  const cmds = useMemo(() => [
    `ssh -i caminho\\da\\chave.pem ubuntu@${host} "mkdir -p ${externo} && chmod 755 ${externo}"`,
    `scp -i caminho\\da\\chave.pem -r bk_AAAAMMDD_HHMMSS ubuntu@${host}:${externo}/`,
    `ssh -i caminho\\da\\chave.pem ubuntu@${host} "chmod -R a+rX ${externo}"`,
  ], [host, externo]);
  return (
    <div className="panel bk-sec">
      <div className="panel-h" style={{ cursor: 'pointer' }} onClick={() => setAberto(!aberto)}>
        <Icon n="history" />Restaurar um pacote que está no seu computador<span className="r"><Icon n="down" style={{ transform: aberto ? 'rotate(180deg)' : 'none' }} /></span>
      </div>
      {aberto && (
        <div className="bk-volta">
          <ol>
            <li>No Prompt de Comando do seu PC, na pasta onde está o pacote (a pasta <span className="mono">bk_…</span> inteira, com o <span className="mono">manifest.json</span>), rode:
              {cmds.map((c) => <div key={c} className="bk-cmd"><code>{c}</code><button className="btn sm" onClick={() => copiarTexto(c).then((ok) => toast(ok ? 'Copiado.' : c))}><Icon n="copy" /></button></div>)}
            </li>
            <li>Clique em <b>Procurar pacotes</b>: ele aparece na lista de Backups como <i>trazido de volta</i>, com o botão <b>Restaurar</b> de cada mês.</li>
            <li>Depois de restaurar, apague a cópia: <span className="mono">ssh … "rm -rf {externo}"</span>.</li>
          </ol>
          <button className="btn pri" onClick={ler}><Icon n="history" />Procurar pacotes</button>
        </div>
      )}
    </div>
  );
}
