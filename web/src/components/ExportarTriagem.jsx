// Exportar para Excel as decisões da triagem (quem validou, aprovou, descartou… e quando).
// Painel · ver: só as próprias decisões. Painel · agir: escolhe um agente ou a equipe toda. Regras: docs/TRIAGEM.md
import { useEffect, useState } from 'react';
import { api, getToken } from '../api.js';
import { useApp } from '../App.jsx';
import { Icon } from '../ui.jsx';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const diasAtras = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
const PERIODOS = [
  ['hoje', 'Hoje', () => [diasAtras(0), diasAtras(0)]],
  ['ontem', 'Ontem', () => [diasAtras(1), diasAtras(1)]],
  ['7', '7 dias', () => [diasAtras(6), diasAtras(0)]],
  ['30', '30 dias', () => [diasAtras(29), diasAtras(0)]],
  ['outro', 'Outro período', null],
];
const DECISOES = [['validado', 'Validados (1ª etapa)'], ['aprovado', 'Aprovados na revisão'], ['descartado', 'Descartados'], ['devolvido', 'Devolvidos'], ['pulado', 'Pulados']];

/** Ícone de planilha em verde (genérico: folha com grade), para os botões de exportar para Excel. */
export const IconePlanilha = () => (
  <svg className="ic-planilha" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6 2.5h8.5L19.5 7.5V20a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 20V4A1.5 1.5 0 0 1 6 2.5z" fill="#1D7A45" />
    <path d="M14.5 2.5v3.5a1.5 1.5 0 0 0 1.5 1.5h3.5z" fill="#5FB57E" />
    <path d="M7.5 10.5h9v7.5h-9z" fill="#fff" />
    <path d="M7.5 13h9M7.5 15.5h9M11 10.5v7.5" stroke="#1D7A45" strokeWidth="1.1" fill="none" />
  </svg>
);

export default function ExportarTriagem({ dias = 1, onClose }) {
  const { toast, user } = useApp();
  const [periodo, setPeriodo] = useState(dias === 7 ? '7' : dias === 30 ? '30' : 'hoje');
  const [de, setDe] = useState(diasAtras(0));
  const [ate, setAte] = useState(diasAtras(0));
  const [op, setOp] = useState(null);
  const [quem, setQuem] = useState('eu');
  const [tipos, setTipos] = useState(new Set(DECISOES.map(([k]) => k)));
  const [baixando, setBaixando] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    api('/triagem/exportar/opcoes').then((r) => { setOp(r); setQuem(r.equipe ? 'todos' : 'eu'); }).catch((e) => setErro(e.message));
  }, []);
  useEffect(() => { const p = PERIODOS.find((x) => x[0] === periodo); if (p?.[2]) { const [a, b] = p[2](); setDe(a); setAte(b); } }, [periodo]);
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); e.stopImmediatePropagation(); };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);

  const marcar = (k) => setTipos((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const baixar = async () => {
    if (!tipos.size) { setErro('Escolha ao menos um tipo de decisão.'); return; }
    if (ate < de) { setErro('A data final é antes da inicial.'); return; }
    setBaixando(true); setErro('');
    try {
      const qs = new URLSearchParams({ de, ate, usuario: quem, decisoes: [...tipos].join(',') });
      const r = await fetch(`/api/triagem/exportar?${qs}`, { headers: { Authorization: `Bearer ${getToken()}` } });
      if (!r.ok) { const j = await r.json().catch(() => null); throw new Error(j?.erro || `Erro ${r.status}`); }
      const nome = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '')?.[1] || 'triagem.xlsx';
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast(`Planilha ${nome} baixada.`);
      onClose();
    } catch (e) { setErro(e.message); }
    setBaixando(false);
  };

  return (
    <div className="modal-bg tri-dlg-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mwrap sm"><div className="modal">
        <div className="panel-h"><IconePlanilha />Exportar decisões da triagem<span className="r muted">Excel (.xlsx)</span></div>
        <div className="exp-corpo">
          <div className="exp-l"><small>Período</small>
            <div className="segtabs exp-seg">{PERIODOS.map(([k, n]) => <button key={k} className={periodo === k ? 'on' : ''} onClick={() => setPeriodo(k)}>{n}</button>)}</div>
            {periodo === 'outro' && <div className="exp-datas"><input type="date" value={de} max={ate} onChange={(e) => setDe(e.target.value)} /><span>a</span><input type="date" value={ate} min={de} onChange={(e) => setAte(e.target.value)} /></div>}
          </div>
          <div className="exp-l"><small>De quem</small>
            {!op ? <span className="muted">Carregando…</span> : op.equipe ? (
              <select value={quem} onChange={(e) => setQuem(e.target.value)}>
                <option value="todos">Equipe toda</option>
                <option value="eu">Só as minhas decisões ({user.usuario})</option>
                <optgroup label="Um agente">{op.usuarios.filter((u) => u.id !== user.id).map((u) => <option key={u.id} value={u.id}>{u.nome} ({u.usuario})</option>)}</optgroup>
              </select>
            ) : <span className="exp-fixo">Só as suas decisões ({user.usuario})</span>}
          </div>
          <div className="exp-l"><small>Decisões</small>
            <div className="exp-tipos">{DECISOES.map(([k, n]) => <label key={k}><input type="checkbox" checked={tipos.has(k)} onChange={() => marcar(k)} />{n}</label>)}</div>
          </div>
          <p className="exp-nota">Uma linha por decisão: quando, quem, etapa, origem (ao vivo ou passivo), tempo de análise, o registro (infração, placa, câmera, local) e o motivo do descarte. A aba <b>Resumo por agente</b> traz os totais e os tempos médios.</p>
          {erro && <div className="pl-err">{erro}</div>}
        </div>
        <div className="mf">
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn pri" disabled={baixando || !op} onClick={baixar}><Icon n="download" />{baixando ? 'Gerando…' : 'Baixar Excel'}</button></div>
      </div></div>
    </div>
  );
}
