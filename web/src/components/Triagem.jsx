// Peças da mesa de triagem: barra da fila, prazo, descarte com motivo, botões de decisão e cronômetro.
// Regras: docs/TRIAGEM.md
import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Icon, fmtTempo } from '../ui.jsx';

/** Prazo do registro: "faltam 9 dias" · "vencido há 2 dias", na cor do alerta. */
export function prazoDe(ocorrido, regras) {
  const P = regras?.prazo_dias ?? 25;
  const [a1, a2, a3] = regras?.alertas || [15, 20, 23];
  const idade = Math.floor((Date.now() - new Date(ocorrido).getTime()) / 86400000);
  const nivel = idade >= P ? 'vencido' : a3 && idade >= a3 ? 'a3' : a2 && idade >= a2 ? 'a2' : a1 && idade >= a1 ? 'a1' : 'ok';
  return { idade, restam: P - idade, nivel };
}
const COR = { ok: 'st-mute', a1: 'st-warn', a2: 'st-warn', a3: 'st-bad', vencido: 'st-bad' };
export function PrazoChip({ ocorrido, prazo }) {
  const { triagem } = useApp();
  const p = prazo || prazoDe(ocorrido, triagem?.regras);
  const txt = p.nivel === 'vencido' ? `vencido há ${-p.restam} ${-p.restam === 1 ? 'dia' : 'dias'}` : p.restam === 0 ? 'vence hoje' : `faltam ${p.restam} ${p.restam === 1 ? 'dia' : 'dias'}`;
  return <span className={`badge ${COR[p.nivel]} prazo-${p.nivel}`} title={`Infração de ${p.idade} ${p.idade === 1 ? 'dia' : 'dias'} · prazo de ${triagem?.regras?.prazo_dias ?? 25} dias até a notificação`}><Icon n="timer" />{txt}</span>;
}

/** Barra da fila: o que está esperando, quem está triando e os alertas de prazo. */
export function BarraFila({ compacta }) {
  const { triagem: b } = useApp();
  if (!b) return null;
  const ag = b.agentes;
  const al = b.alertas;
  const [a1, a2, a3] = b.regras.alertas;
  return (
    <div className={`tri-barra ${compacta ? 'compacta' : ''}`}>
      <div><small>Na fila</small><b>{b.fila}</b><span>{b.fila ? `mais antigo há ${fmtTempo(b.espera_s)}` : 'vazia'}</span></div>
      <div><small>Em análise</small><b>{b.analise + b.analise_passivo}</b><span>{b.analise} ao vivo · {b.analise_passivo} passivo</span></div>
      <div><small>Agentes ao vivo</small><b>{ag.online}</b><span>{ag.disponiveis} livres · {ag.em_analise} analisando · {ag.pausa} em pausa</span></div>
      <div><small>Passivo</small><b>{b.pendente}</b><span>{b.pendente ? 'sem agente na hora' : 'em dia'}</span></div>
      {b.regras.etapas >= 2 && <div><small>Aguardando revisão</small><b>{b.validado + b.revisao}</b><span>{b.revisao} em revisão agora</span></div>}
      <div className={al.vencidos || al.a3 ? 'bad' : al.a1 || al.a2 ? 'warn' : ''}>
        <small>Prazo ({b.regras.prazo_dias} dias)</small>
        <b>{al.vencidos ? `${al.vencidos} vencidos` : al.a3 ? `${al.a3} > ${a3} dias` : al.a2 ? `${al.a2} > ${a2} dias` : al.a1 ? `${al.a1} > ${a1} dias` : 'em dia'}</b>
        <span>{[a1 && `${al.a1} > ${a1}d`, a2 && `${al.a2} > ${a2}d`, a3 && `${al.a3} > ${a3}d`].filter(Boolean).join(' · ')}</span>
      </div>
    </div>
  );
}

/** Cronômetro a partir de "s" segundos já passados (vindos do servidor). */
export function Cronometro({ s, prefixo = '' }) {
  const [t0] = useState(() => Date.now() - (Number(s) || 0) * 1000);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  return <span className="tri-crono"><Icon n="timer" />{prefixo}{fmtTempo((Date.now() - t0) / 1000)}</span>;
}

/** Escolha do motivo de descarte (e observação). onOk({ motivo_id, obs }). */
export function DescarteDialog({ titulo = 'Descartar registro', qtd, onOk, onClose }) {
  const [motivos, setMotivos] = useState(null);
  const [sel, setSel] = useState(null);
  const [obs, setObs] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const caixa = useRef(null);
  useEffect(() => { api('/triagem/motivos').then(setMotivos).catch((e) => setErro(e.message)); }, []);
  const m = motivos?.find((x) => x.id === sel);
  const ok = async () => {
    if (!sel) { setErro('Escolha um motivo.'); return; }
    if (m?.exige_texto && !obs.trim()) { setErro(`"${m.nome}" exige uma observação.`); caixa.current?.focus(); return; }
    setEnviando(true);
    try { await onOk({ motivo_id: sel, obs: obs.trim() || null }); } catch (e) { setErro(e.message); setEnviando(false); }
  };
  useEffect(() => {
    const k = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); ok(); }
      const n = Number(e.key);
      if (motivos && e.target.tagName !== 'TEXTAREA' && n >= 1 && n <= Math.min(9, motivos.length)) { setSel(motivos[n - 1].id); setErro(''); }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  });
  return (
    <div className="modal-bg tri-dlg-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mwrap sm"><div className="modal">
        <div className="panel-h"><Icon n="x" />{titulo}{qtd > 1 && <span className="badge st-bad">{qtd} registros</span>}</div>
        <div className="tri-motivos">
          {!motivos ? <div className="muted">Carregando motivos…</div> : motivos.map((x, i) => (
            <label key={x.id} className={sel === x.id ? 'on' : ''}>
              <input type="radio" name="motivo" checked={sel === x.id} onChange={() => { setSel(x.id); setErro(''); }} />
              <kbd>{i + 1}</kbd><span>{x.nome}</span>
              {x.erro_analitico && <em title="Conta na taxa de acerto do analítico">erro do analítico</em>}
            </label>
          ))}
          <textarea ref={caixa} rows={2} placeholder={m?.exige_texto ? 'Observação (obrigatória para este motivo)' : 'Observação (opcional)'} value={obs} onChange={(e) => { setObs(e.target.value); setErro(''); }} maxLength={300} />
          {erro && <div className="pl-err">{erro}</div>}
        </div>
        <div className="mf"><span className="sp">Teclas 1–9 escolhem o motivo · Enter confirma</span>
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn pri danger" disabled={enviando} onClick={ok}><Icon n="x" />Descartar</button></div>
      </div></div>
    </div>
  );
}

/**
 * Botões de decisão sobre o registro aberto + atalhos de teclado.
 * acoes: [{ k: 'V', rotulo, icone, cls, fn }] — a tecla funciona fora de campos de texto e sem outro pop-up aberto.
 */
export function AcoesTriagem({ titulo, sub, acoes, ocupado, extra }) {
  useEffect(() => {
    const k = (e) => {
      if (ocupado || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input,select,textarea') || document.querySelector('.tri-dlg-bg, .zv')) return;
      const a = acoes.find((x) => x.k && x.k.toLowerCase() === e.key.toLowerCase() && !x.disabled);
      if (a) { e.preventDefault(); a.fn(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [acoes, ocupado]);
  return (
    <div className="vband tri-acoes">
      <div><b>{titulo}</b>{sub && <small>{sub}</small>}</div>
      {extra}
      {acoes.map((a) => (
        <button key={a.rotulo} className={`btn lg ${a.cls || ''}`} disabled={ocupado || a.disabled} onClick={a.fn} title={a.title}>
          <Icon n={a.icone} />{a.rotulo}{a.k && <kbd>{a.k}</kbd>}
        </button>
      ))}
    </div>
  );
}
