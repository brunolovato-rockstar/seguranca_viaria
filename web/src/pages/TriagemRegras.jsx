// Triagem → Regras e motivos: liga/desliga a triagem, etapas, prazo e alertas, hora da rotina dos lotes,
// a lista de enquadramentos (e o que cada analítico sugere) e a lista de motivos de descarte. Mudanças valem na hora. Regras: docs/TRIAGEM.md
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Head, Icon, fmtDT } from '../ui.jsx';
import TriagemEnquadramentos from './TriagemEnquadramentos.jsx';

const GRUPOS = { imagem: 'Imagem', video: 'Vídeo', analitico: 'Analítico', regra: 'Regra', sistema: 'Sistema', camera: 'Câmera', outros: 'Outros' };
const fmtV = (it, v) => (it.tipo === 'bool' ? (v ? 'ligada' : 'desligada') : `${Number(v).toLocaleString('pt-BR')}${it.unidade ? ` ${it.unidade}` : ''}`);
const NOVO = { nome: '', grupo: 'imagem', erro_analitico: false, exige_texto: false, ativo: true, ordem: 100 };

export default function TriagemRegras() {
  const { toast, pode, lerTriagem } = useApp();
  const agir = pode('triagem_regras', 'agir');
  const [itens, setItens] = useState(null);
  const [rasc, setRasc] = useState({});
  const [motivos, setMotivos] = useState(null);
  const [ed, setEd] = useState(null);

  const ler = useCallback(() => {
    api('/triagem/regras').then(setItens).catch((e) => toast(e.message, 'bad'));
    api('/triagem/motivos?todos=1').then(setMotivos).catch(() => {});
  }, [toast]);
  useEffect(() => { ler(); }, [ler]);

  const salvar = async (it, valor) => {
    try {
      setItens(await api(`/triagem/regras/${it.chave}`, { method: 'PUT', body: { valor } }));
      setRasc((r) => { const n = { ...r }; delete n[it.chave]; return n; });
      toast(`${it.nome}: ${fmtV(it, valor)}.`); lerTriagem();
    } catch (e) { toast(e.message, 'bad'); }
  };
  const restaurar = async (it) => {
    try { setItens(await api(`/triagem/regras/${it.chave}`, { method: 'DELETE' })); toast(`${it.nome}: de volta ao padrão.`); lerTriagem(); } catch (e) { toast(e.message, 'bad'); }
  };
  const salvarMotivo = async () => {
    try {
      if (ed.id) await api(`/triagem/motivos/${ed.id}`, { method: 'PUT', body: ed }); else await api('/triagem/motivos', { method: 'POST', body: ed });
      toast(`Motivo "${ed.nome}" salvo.`); setEd(null); ler();
    } catch (e) { toast(e.message, 'bad'); }
  };
  const ativa = itens?.find((x) => x.chave === 'triagemAtiva')?.valor;

  return (
    <>
      <Head crumb="Triagem" title="Regras e motivos" />
      <p className="cfg-nota">As mudanças valem na hora, para todos. O padrão de cada regra vem do <code>server/.env</code>. As regras completas da triagem estão em <code>docs/TRIAGEM.md</code>.</p>
      <section className="panel cfg-grupo">
        <div className="panel-h">Regras da triagem</div>
        {!itens ? <div className="empty">Carregando…</div> : itens.map((it) => {
          const inativo = it.depende && !ativa;
          const r = rasc[it.chave];
          const sujo = r != null && String(r) !== String(it.valor);
          return (
            <div key={it.chave} className={`cfg-item ${inativo ? 'inativo' : ''} ${it.depende ? 'sub' : ''}`}>
              <div className="cfg-txt">
                <b>{it.nome}</b>{it.desc && <p>{it.desc}</p>}
                <small>{it.padrao != null && <>Padrão: {fmtV(it, it.padrao)}</>}
                  {it.alterado && <> · alterado por <b>{it.alterado.por || '—'}</b> em {fmtDT(it.alterado.em)}{agir && <> · <button className="cfg-lk" onClick={() => restaurar(it)}>voltar ao padrão</button></>}</>}</small>
              </div>
              <div className="cfg-ctl">
                {it.tipo === 'bool' ? (
                  <span className={`toggle ${it.valor ? 'on' : ''} ${agir ? '' : 'ro'}`} role="switch" aria-checked={!!it.valor} tabIndex={0} onClick={() => agir && salvar(it, !it.valor)}><span className="sw" />{it.valor ? 'Ligada' : 'Desligada'}</span>
                ) : (
                  <form className="cfg-num" onSubmit={(e) => { e.preventDefault(); if (sujo) salvar(it, Number(r)); }}>
                    <input type="number" min={it.min} max={it.max} value={r ?? it.valor} disabled={inativo || !agir} onChange={(e) => setRasc({ ...rasc, [it.chave]: e.target.value })} />
                    {it.unidade && <span>{it.unidade}</span>}
                    {sujo && <button className="btn sm pri">Salvar</button>}
                  </form>
                )}
              </div>
            </div>
          );
        })}
      </section>

      <TriagemEnquadramentos agir={agir} />

      <section className="panel" style={{ marginTop: 16 }}>
        <div className="panel-h">Motivos de descarte<span className="r">{agir && <button className="btn sm pri" onClick={() => setEd({ ...NOVO })}><Icon n="plus" />Novo motivo</button>}</span></div>
        <p className="cfg-nota" style={{ margin: '10px 16px' }}>Todo descarte exige um motivo desta lista. O que estiver marcado como <b>erro do analítico</b> conta na taxa de acerto do analítico (Painel da triagem). Motivo em uso não é excluído: desative.</p>
        <div className="tablewrap"><table>
          <thead><tr><th>Ordem</th><th>Motivo</th><th>Grupo</th><th>Erro do analítico</th><th>Exige observação</th><th>Usado</th><th>Situação</th><th /></tr></thead>
          <tbody>
            {(motivos || []).map((m) => (
              <tr key={m.id} className={m.ativo ? '' : 'inativo'}>
                <td className="mono">{m.ordem}</td><td><b>{m.nome}</b></td><td>{GRUPOS[m.grupo] || m.grupo}</td>
                <td>{m.erro_analitico ? <span className="badge st-warn">sim</span> : '—'}</td><td>{m.exige_texto ? 'sim' : '—'}</td>
                <td>{m.usados}</td><td>{m.ativo ? <span className="badge st-ok">ativo</span> : <span className="badge st-mute">desativado</span>}</td>
                <td>{agir && <button className="btn sm" onClick={() => setEd({ ...m })}><Icon n="edit" />Editar</button>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>

      {ed && (
        <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && setEd(null)}>
          <div className="mwrap sm"><div className="modal">
            <div className="panel-h">{ed.id ? 'Editar motivo' : 'Novo motivo de descarte'}</div>
            <div className="form">
              <div className="f full"><label>Nome</label><input autoFocus value={ed.nome} onChange={(e) => setEd({ ...ed, nome: e.target.value })} maxLength={80} /></div>
              <div className="f"><label>Grupo</label><select value={ed.grupo} onChange={(e) => setEd({ ...ed, grupo: e.target.value })}>{Object.entries(GRUPOS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></div>
              <div className="f"><label>Ordem na lista</label><input type="number" value={ed.ordem} onChange={(e) => setEd({ ...ed, ordem: e.target.value })} /></div>
              <label className="chk full"><input type="checkbox" checked={!!ed.erro_analitico} onChange={(e) => setEd({ ...ed, erro_analitico: e.target.checked })} />Conta como erro do analítico</label>
              <label className="chk full"><input type="checkbox" checked={!!ed.exige_texto} onChange={(e) => setEd({ ...ed, exige_texto: e.target.checked })} />Exige observação escrita</label>
              <label className="chk full"><input type="checkbox" checked={!!ed.ativo} onChange={(e) => setEd({ ...ed, ativo: e.target.checked })} />Ativo (aparece na hora de descartar)</label>
            </div>
            <div className="mf"><button className="btn" onClick={() => setEd(null)}>Cancelar</button><button className="btn pri" onClick={salvarMotivo}>Salvar</button></div>
          </div></div>
        </div>
      )}
    </>
  );
}
