// Regras e motivos → Enquadramentos: a lista de enquadramentos (artigo do CTB, código da PRF, gravidade)
// e quais cada analítico sugere (padrão já vem marcado na triagem). Regras: docs/TRIAGEM.md, seção 5.2.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Icon } from '../ui.jsx';
import { GRAV, rotuloEnq } from '../components/Enquadramento.jsx';

const NOVO = { codigo: '', artigo: 'Art. ', descricao: '', gravidade: 'media', ativo: true, ordem: 1000 };
const COM_EXCESSO = ['velocidade', 'vel_media'];

export default function TriagemEnquadramentos({ agir }) {
  const { toast } = useApp();
  const [d, setD] = useState(null);
  const [ed, setEd] = useState(null);    // enquadramento em edição
  const [vin, setVin] = useState(null);  // { chave, nome, vinculos: Map id → {padrao, regra} }
  const [imp, setImp] = useState(null);  // { texto, resultado }

  const ler = useCallback(() => api('/triagem/enquadramentos').then(setD).catch((e) => toast(e.message, 'bad')), [toast]);
  useEffect(() => { ler(); }, [ler]);
  const cat = useMemo(() => new Map((d?.lista || []).map((x) => [x.id, x])), [d]);
  const porEnq = useMemo(() => {
    const m = new Map();
    for (const a of d?.analiticos || []) for (const v of a.vinculos) { if (!m.has(v.id)) m.set(v.id, []); m.get(v.id).push(a.nome); }
    return m;
  }, [d]);

  const salvar = async () => {
    try {
      setD(await api(ed.id ? `/triagem/enquadramentos/${ed.id}` : '/triagem/enquadramentos', { method: ed.id ? 'PUT' : 'POST', body: ed }));
      toast(`Enquadramento "${ed.artigo}" salvo.`); setEd(null);
    } catch (e) { toast(e.message, 'bad'); }
  };
  const salvarVinc = async () => {
    try {
      const vinculos = [...vin.vinculos.entries()].map(([id, v]) => ({ id, padrao: v.padrao, regra: v.regra }));
      setD(await api(`/triagem/enquadramentos/analitico/${vin.chave}`, { method: 'PUT', body: { vinculos } }));
      toast(`Enquadramentos de "${vin.nome}" salvos.`); setVin(null);
    } catch (e) { toast(e.message, 'bad'); }
  };
  const importar = async () => {
    try {
      const r = await api('/triagem/enquadramentos/importar', { method: 'POST', body: { texto: imp.texto } });
      setD(r); setImp({ ...imp, resultado: r });
      toast(`${r.novos} novo(s), ${r.alterados} atualizado(s).`, r.erros.length ? 'bad' : undefined);
    } catch (e) { toast(e.message, 'bad'); }
  };
  const abrirVinc = (a) => setVin({ chave: a.chave, nome: a.nome, vinculos: new Map(a.vinculos.map((v) => [v.id, { padrao: v.padrao, regra: v.regra || null }])) });
  const mudaVinc = (id, f) => setVin((v) => { const m = new Map(v.vinculos); f(m, m.get(id)); return { ...v, vinculos: m }; });
  const faixaTxt = (r) => (r ? `${r.excesso_min != null ? `> ${r.excesso_min}%` : ''}${r.excesso_min != null && r.excesso_max != null ? ' e ' : ''}${r.excesso_max != null ? `≤ ${r.excesso_max}%` : ''}` : '');

  return (
    <>
      <section className="panel" style={{ marginTop: 16 }}>
        <div className="panel-h">Enquadramentos<span className="r">{agir && <>
          <button className="btn sm" onClick={() => setImp({ texto: '', resultado: null })}><Icon n="copy" />Colar lista da PRF</button>
          <button className="btn sm pri" onClick={() => setEd({ ...NOVO })}><Icon n="plus" />Novo enquadramento</button></>}</span></div>
        <p className="cfg-nota" style={{ margin: '10px 16px' }}>Na triagem o agente confirma o enquadramento de cada registro e pode marcar mais de um (ex.: sem cinto e celular na mesma foto). O que vai para a PRF é o que estiver marcado aqui com <b>código</b>, <b>artigo</b> e <b>gravidade</b>. A lista inicial é provisória (artigos do CTB, sem código): quando a PRF mandar a lista oficial, cole em <b>Colar lista da PRF</b>. Enquadramento já usado não é excluído: desative.</p>
        <div className="tablewrap"><table className="enq-tab">
          <thead><tr><th>Ordem</th><th>Código</th><th>Artigo</th><th>Descrição</th><th>Gravidade</th><th>Analíticos que sugerem</th><th>Usado</th><th>Situação</th><th /></tr></thead>
          <tbody>
            {!d ? <tr><td colSpan={9} className="empty">Carregando…</td></tr> : d.lista.map((x) => (
              <tr key={x.id} className={x.ativo ? '' : 'inativo'}>
                <td className="mono">{x.ordem}</td><td className="mono">{x.codigo || <span className="muted">—</span>}</td><td><b>{x.artigo}</b></td>
                <td style={{ maxWidth: 420 }}>{x.descricao}</td>
                <td>{x.gravidade ? <span className={`enq-grav g-${x.gravidade}`}>{GRAV[x.gravidade]}</span> : '—'}</td>
                <td className="enq-tab-an">{(porEnq.get(x.id) || []).join(', ') || <span className="muted">—</span>}</td>
                <td>{x.usados}</td><td>{x.ativo ? <span className="badge st-ok">ativo</span> : <span className="badge st-mute">desativado</span>}</td>
                <td>{agir && <button className="btn sm" onClick={() => setEd({ ...x, codigo: x.codigo || '' })}><Icon n="edit" />Editar</button>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>

      <section className="panel" style={{ marginTop: 16 }}>
        <div className="panel-h">Enquadramento sugerido por analítico</div>
        <p className="cfg-nota" style={{ margin: '10px 16px' }}>Os marcados com <b>★ padrão</b> já vêm selecionados no registro; os outros aparecem como sugestão para o agente acrescentar com um clique. Velocidade: o padrão sai pela faixa de excesso sobre o limite (art. 218, I, II ou III).</p>
        <div className="tablewrap"><table>
          <thead><tr><th>Analítico</th><th>Enquadramentos</th><th /></tr></thead>
          <tbody>
            {(d?.analiticos || []).map((a) => (
              <tr key={a.chave}>
                <td><b>{a.nome}</b>{a.laboratorio && <span className="badge st-mute" style={{ marginLeft: 6 }}>laboratório</span>}</td>
                <td><div className="enq-vincs">{a.vinculos.length ? a.vinculos.map((v) => { const x = cat.get(v.id); return x && (
                  <span key={v.id} className={`enq-vinc g-${x.gravidade || 'na'}${v.padrao ? ' pad' : ''}${x.ativo ? '' : ' off'}`} title={x.descricao}>
                    {v.padrao && '★ '}{rotuloEnq(x)}{v.regra && <small> {faixaTxt(v.regra)}</small>}</span>); })
                  : <span className="muted">nenhum: o agente escolhe na lista</span>}</div></td>
                <td>{agir && <button className="btn sm" onClick={() => abrirVinc(a)}><Icon n="edit" />Editar</button>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>

      {ed && (
        <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && setEd(null)}>
          <div className="mwrap sm"><div className="modal">
            <div className="panel-h">{ed.id ? 'Editar enquadramento' : 'Novo enquadramento'}</div>
            <div className="form">
              <div className="f"><label>Código (PRF/RENAINF)</label><input value={ed.codigo} maxLength={20} placeholder="ex.: 518-51" onChange={(e) => setEd({ ...ed, codigo: e.target.value })} /></div>
              <div className="f"><label>Artigo</label><input autoFocus value={ed.artigo} maxLength={60} onChange={(e) => setEd({ ...ed, artigo: e.target.value })} /></div>
              <div className="f full"><label>Descrição</label><textarea rows={3} value={ed.descricao} maxLength={300} onChange={(e) => setEd({ ...ed, descricao: e.target.value })} /></div>
              <div className="f"><label>Gravidade</label><select value={ed.gravidade || ''} onChange={(e) => setEd({ ...ed, gravidade: e.target.value || null })}><option value="">—</option>{Object.entries(GRAV).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></div>
              <div className="f"><label>Ordem na lista</label><input type="number" value={ed.ordem} onChange={(e) => setEd({ ...ed, ordem: e.target.value })} /></div>
              <label className="chk full"><input type="checkbox" checked={!!ed.ativo} onChange={(e) => setEd({ ...ed, ativo: e.target.checked })} />Ativo (aparece para o agente na triagem)</label>
            </div>
            <div className="mf"><button className="btn" onClick={() => setEd(null)}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar</button></div>
          </div></div>
        </div>
      )}

      {vin && (
        <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && setVin(null)}>
          <div className="mwrap"><div className="modal">
            <div className="panel-h">Enquadramentos de “{vin.nome}”</div>
            <div className="enq-vin-l">
              {d.lista.filter((x) => x.ativo || vin.vinculos.has(x.id)).map((x) => {
                const v = vin.vinculos.get(x.id);
                return (
                  <div key={x.id} className={`enq-vin-it${v ? ' on' : ''}`}>
                    <label className="chk"><input type="checkbox" checked={!!v} onChange={(e) => mudaVinc(x.id, (m) => (e.target.checked ? m.set(x.id, { padrao: false, regra: null }) : m.delete(x.id)))} />
                      <span><b>{rotuloEnq(x)}</b> <span className="muted">{x.descricao}</span></span></label>
                    {v && <label className="chk"><input type="checkbox" checked={v.padrao} onChange={(e) => mudaVinc(x.id, (m, o) => m.set(x.id, { ...o, padrao: e.target.checked }))} />★ padrão</label>}
                    {v && COM_EXCESSO.includes(vin.chave) && (
                      <span className="enq-vin-fx">excesso &gt;<input type="number" value={v.regra?.excesso_min ?? ''} onChange={(e) => mudaVinc(x.id, (m, o) => m.set(x.id, { ...o, regra: { ...(o.regra || {}), excesso_min: e.target.value === '' ? null : Number(e.target.value) } }))} />% e ≤<input type="number" value={v.regra?.excesso_max ?? ''} onChange={(e) => mudaVinc(x.id, (m, o) => m.set(x.id, { ...o, regra: { ...(o.regra || {}), excesso_max: e.target.value === '' ? null : Number(e.target.value) } }))} />%</span>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mf"><button className="btn" onClick={() => setVin(null)}>Cancelar</button><button className="btn pri" onClick={salvarVinc}>Salvar</button></div>
          </div></div>
        </div>
      )}

      {imp && (
        <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && setImp(null)}>
          <div className="mwrap"><div className="modal">
            <div className="panel-h">Colar lista de enquadramentos</div>
            <div className="form">
              <p className="cfg-nota full" style={{ margin: 0 }}>Uma linha por enquadramento, na ordem <b>código · artigo · descrição · gravidade</b>, separados por tabulação (copiado do Excel), <code>;</code> ou <code>|</code>. Se o código já existe, atualiza; se não, procura pelo artigo e pela descrição (a lista provisória ganha o código); o resto entra como novo. A gravidade pode ser leve, média, grave ou gravíssima.</p>
              <div className="f full"><textarea rows={10} className="mono" autoFocus value={imp.texto} placeholder={'518-51\tArt. 167\tDeixar o condutor de usar o cinto de segurança\tGrave\n763-31\tArt. 252, parágrafo único\tDirigir segurando ou manuseando telefone celular\tGravíssima'} onChange={(e) => setImp({ ...imp, texto: e.target.value })} /></div>
              {imp.resultado && <div className="full cfg-nota" style={{ margin: 0 }}><b>{imp.resultado.novos}</b> novo(s) · <b>{imp.resultado.alterados}</b> atualizado(s){imp.resultado.erros.length > 0 && <> · {imp.resultado.erros.join(' · ')}</>}</div>}
            </div>
            <div className="mf"><button className="btn" onClick={() => setImp(null)}>Fechar</button><button className="btn pri" disabled={!imp.texto.trim()} onClick={importar}>Importar</button></div>
          </div></div>
        </div>
      )}
    </>
  );
}
