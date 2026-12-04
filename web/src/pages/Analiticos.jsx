import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Link } from 'react-router-dom';
import { useApp } from '../App.jsx';
import { AN_ICON, Head, Icon, groupOf } from '../ui.jsx';

const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export default function Analiticos() {
  const { pode } = useApp();
  const [list, setList] = useState([]);
  const [detalhe, setDetalhe] = useState(() => new Set()); // cartões do laboratório com os detalhes abertos
  const verDetalhe = (k) => setDetalhe((d) => { const n = new Set(d); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const load = () => api('/analiticos?todos=1').then(setList);
  useEffect(() => { load(); }, []);
  const gravar = (a) => api(`/analiticos/${a.chave}`, { method: 'PUT', body: { ativo: !a.ativo } }).then(load);
  const mudarLab = (a, lab) => {
    const msg = lab ? `Voltar "${a.nome}" para o laboratório? Ele deixa de gerar registros (só conta).`
      : `Liberar "${a.nome}"? A partir de agora ele gera registros de infração, que vão para a validação dos agentes.`;
    if (window.confirm(msg)) api(`/analiticos/${a.chave}/laboratorio`, { method: 'PUT', body: { laboratorio: lab } }).then(load);
  };
  const liberados = list.filter((a) => !a.laboratorio);
  const validacao = list.filter((a) => a.laboratorio);
  const nomeDe = (k) => list.find((x) => x.chave === k)?.nome || k;
  return (
    <>
      <Head crumb="Dispositivos" title="Analíticos de IA"><span className="badge st-mute">Executados na própria câmera</span></Head>
      <div className="panel tablewrap">
        <table>
          <thead><tr><th>Analítico</th><th>Grupo</th><th>Tipo</th><th>Hoje</th><th>Gravar</th><th>Câmeras</th><th>Códigos da câmera que viram este analítico</th></tr></thead>
          <tbody>
            {liberados.map((a) => {
              const g = groupOf(a.grupo);
              return (
                <tr key={a.chave}>
                  <td><span style={{ color: g.c, display: 'inline-flex', gap: 8, alignItems: 'center', fontWeight: 600 }}><Icon n={AN_ICON[a.chave]} />{a.nome}</span>{a.destaque ? <span className="badge st-acc" style={{ marginLeft: 8 }}>destaque</span> : null}<br /><small className="muted">{a.descricao}</small></td>
                  <td>{g.n}</td>
                  <td>{a.infracao ? 'Infração (vai para validação)' : 'Informativo'}</td>
                  <td className="mono">{a.hoje > 0
                    ? <Link className="hoje-lk" to={`/registros?chaves=${a.chave}&de=${hojeISO()}&ate=${hojeISO()}`} title={`Ver os registros de hoje de ${a.nome}`}>{a.hoje}<Icon n="chevR" /></Link>
                    : a.hoje}</td>
                  <td>{pode('analiticos', 'agir') ? <span className={`toggle ${a.ativo ? 'on' : ''}`} onClick={() => gravar(a)} role="switch" aria-checked={!!a.ativo}><span className="sw" />{a.ativo ? 'Sim' : 'Não'}</span> : (a.ativo ? 'Sim' : 'Não')}</td>
                  <td>{a.cameras}</td>
                  <td style={{ whiteSpace: 'normal' }}>{a.execucao === 'servidor' && !a.codigos.length
                    ? <span className="muted">Calculado no servidor{a.chave === 'vel_media' && <> · <Link to="/velocidade-media?aba=trechos">trechos</Link></>}
                      {Object.keys(a.gatilho || {}).length > 0 && a.chave !== 'vel_media' && pode('analiticos', 'agir') && <> · <button className="an-val-mais" onClick={() => mudarLab(a, true)}>voltar ao laboratório</button></>}</span>
                    : a.codigos.map((c) => <span key={c} className="code" style={{ marginRight: 4 }}>{c}</span>)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {validacao.length > 0 && (
        <section className="an-val">
          <div className="an-val-h">
            <Icon n="flask" />
            <div>
              <b>Em laboratório</b>
              <small>Analíticos novos em teste no servidor. Ficam aqui até serem validados e, enquanto isso, não geram registros.</small>
            </div>
          </div>
          <div className="an-val-grid">
            {validacao.map((a) => {
              const g = groupOf(a.grupo);
              return (
                <div key={a.chave} className={`an-val-card ${a.ativo ? '' : 'off'}`}>
                  <span className="an-val-ic" style={{ color: g.c, background: g.bg }}><Icon n={AN_ICON[a.chave]} /></span>
                  <div className="an-val-tx">
                    <div className="an-val-top">
                      <b>{a.nome}</b>
                      {pode('analiticos', 'agir')
                        ? <span className={`toggle ${a.ativo ? 'on' : ''}`} onClick={() => gravar(a)} role="switch" aria-checked={!!a.ativo} title={a.ativo ? 'Habilitado' : 'Desabilitado'}><span className="sw" /></span>
                        : <span className={`badge ${a.ativo ? 'st-ok' : 'st-mute'}`}>{a.ativo ? 'habilitado' : 'desabilitado'}</span>}
                    </div>
                    <small>{a.descricao}</small>
                    {detalhe.has(a.chave) && a.execucao === 'servidor' && (
                      <div className="an-val-gat">
                        <span className="an-val-lb">{a.gatilho?.sat ? 'Calculado sobre' : 'Analisa as fotos de'}</span>
                        <span className="an-val-chips">
                          {a.gatilho?.sat && <span className="anb an-veic"><Icon n="traffic" />Dados SAT · {a.gatilho.sat}</span>}
                          {a.gatilho?.lpr && <span className="anb an-veic"><Icon n="plate" />{a.gatilho.lpr}</span>}
                          {(a.gatilho?.chaves || []).map((k) => <span key={k} className="anb" style={{ color: groupOf(list.find((x) => x.chave === k)?.grupo).c, background: groupOf(list.find((x) => x.chave === k)?.grupo).bg }}><Icon n={AN_ICON[k]} />{nomeDe(k)}</span>)}
                          {(a.gatilho?.veiculos || []).map((v) => <span key={v} className="anb an-veic"><Icon n={{ Caminhonete: 'truckbed', Motocicleta: 'bike' }[v] || 'plate'} />{v}</span>)}
                        </span>
                        <span className="an-val-lb">Hoje</span>
                        {!a.ativo ? <span className="muted">{a.gatilho?.sat ? 'Desabilitado: não calcula' : 'Desabilitado: não olha as fotos'}</span> : <span><b className="mono">{a.lab?.elegiveis || 0}</b> {a.gatilho?.sat ? 'ocorrências' : 'fotos'}{a.lab?.ultimo ? <span className="muted"> · última às {new Date(a.lab.ultimo).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span> : null}</span>}
                        <span className="an-val-lb">Algoritmo</span>
                        <span>{a.gatilho?.sat ? <span className="muted">{a.gatilho?.lpr ? 'Regra simples sobre o SAT e o LPR · no laboratório só conta' : 'Regra simples sobre o SAT · só estatística'}</span> : a.lab?.modelo ? 'Rodando (só teste, não grava)' : <span className="muted">Ainda não ligado</span>}</span>
                      </div>
                    )}
                    {detalhe.has(a.chave) && pode('analiticos', 'agir') && a.gatilho?.lpr && (
                      <button className="btn sm an-val-lib" onClick={() => mudarLab(a, false)}>Liberar: passar a gerar registros</button>
                    )}
                    {a.execucao === 'servidor' && <button className="an-val-mais" onClick={() => verDetalhe(a.chave)}>{detalhe.has(a.chave) ? 'menos detalhes' : 'detalhes'}</button>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
      <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>Para incluir um código novo que apareça em Diagnóstico, adicione uma linha na tabela <span className="code">analitico_codigos</span> (fase 2: tela de edição).</p>
    </>
  );
}
