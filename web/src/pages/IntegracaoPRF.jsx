// Sistema → Integração PRF: a PRF busca os registros decididos na triagem (aprovados e descartados) pela API /api/prf/v1 com um token gerado aqui.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Head, Icon, copiarTexto, fmtDT } from '../ui.jsx';

const DICIONARIO = '/docs/Dicionario_Integracao_PRF_v1.5.pdf';

export default function IntegracaoPRF() {
  const { toast } = useApp();
  const [d, setD] = useState(null);
  const [novo, setNovo] = useState(null); // { nome } no formulário, { nome, token } depois de gerar
  const base = `${window.location.origin}/api/prf/v1`;
  const carregar = () => api('/integracao').then(setD).catch((e) => toast(e.message, 'bad'));
  useEffect(() => { carregar(); const t = setInterval(carregar, 15000); return () => clearInterval(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const gerar = async () => {
    try { const r = await api('/integracao/tokens', { method: 'POST', body: { nome: novo.nome } }); setNovo(r); carregar(); } catch (e) { toast(e.message, 'bad'); }
  };
  const revogar = async (t) => {
    if (!window.confirm(`Revogar o token "${t.nome}"? Quem usa este token perde o acesso na hora.`)) return;
    try { await api(`/integracao/tokens/${t.id}`, { method: 'DELETE' }); toast('Token revogado.'); carregar(); } catch (e) { toast(e.message, 'bad'); }
  };
  const copiar = async (txt, msg) => { if (await copiarTexto(txt)) toast(msg); else toast('Não foi possível copiar: selecione e copie manualmente.', 'bad'); };
  const curl = (tok) => `curl -H "Authorization: Bearer ${tok}" "${base}/registros?limite=100"`;

  const f = d?.fila || {};
  const ativos = (d?.tokens || []).filter((t) => !t.revogado_em);
  return (
    <>
      <Head crumb="Sistema" title="Integração PRF">
        <a className="btn" href={DICIONARIO} download><Icon n="download" />Dicionário de dados (PDF)</a>
        <button className="btn pri" onClick={() => setNovo({ nome: '' })}><Icon n="plus" />Gerar token</button>
      </Head>

      <div className="kpis">
        <div className="panel kpi"><small>Aguardando coleta pela PRF</small><b style={{ color: f.na_fila ? 'var(--warn)' : undefined }}>{f.na_fila ?? '—'}</b></div>
        <div className="panel kpi"><small>Entregues hoje</small><b>{f.entregues_hoje ?? '—'}</b></div>
        <div className="panel kpi"><small>Entregues no total</small><b>{f.entregues ?? '—'}</b></div>
        <div className="panel kpi"><small>No lote · aguardando fechar</small><b>{f.no_lote ?? '—'}</b></div>
      </div>

      <div className="panel int-como">
        <div className="panel-h">Como a PRF acessa</div>
        <div className="int-como-b">
          <ol>
            <li>Gere um token para a PRF (botão <b>Gerar token</b>) e envie por um canal seguro.</li>
            <li>A PRF consulta <code>GET {base}/registros</code> com o cabeçalho <code>Authorization: Bearer &lt;token&gt;</code>.</li>
            <li>Vêm os registros <b>decididos na triagem</b>, os aprovados e os descartados (campo <code>situacao</code>; o descartado traz o motivo em <code>descarte</code>), quando o lote do dia fecha. Do mais antigo para o mais novo; para os próximos, a PRF repete a consulta com <code>desde=</code> o valor de <code>proximo</code>.</li>
            <li>{d?.midia
              ? <>Fotos e vídeo: <b>ligados</b>. Os aprovados trazem os links em <code>imagens</code> e <code>video</code>.</>
              : <>Só os dados: <b>sem fotos e vídeo</b> (as rotas de mídia da API ficam fechadas). Para mudar: Sistema → Configurações → Integração PRF.</>}</li>
            <li>Se o agente corrigir a placa depois da entrega, o registro volta para a fila com o mesmo <code>id</code> e <code>reenvio: true</code>.</li>
          </ol>
          <div className="int-url">
            <small>Endereço da API</small>
            <div><code>{base}</code><button className="btn sm" onClick={() => copiar(base, 'Endereço copiado.')}>Copiar</button></div>
            <small>Teste de conexão</small>
            <div><code>{base}/status</code></div>
          </div>
        </div>
      </div>

      <div className="panel tablewrap int-sec">
        <div className="panel-h">Tokens de acesso<span className="r muted">{ativos.length} ativo{ativos.length === 1 ? '' : 's'}</span></div>
        <table>
          <thead><tr><th>Nome</th><th>Token</th><th>Criado</th><th>Último uso</th><th>Consultas</th><th>Situação</th><th /></tr></thead>
          <tbody>
            {d && !d.tokens.length && <tr><td colSpan={7} className="empty">Nenhum token ainda. Gere um para a PRF poder consultar.</td></tr>}
            {(d?.tokens || []).map((t) => (
              <tr key={t.id} className={t.revogado_em ? 'int-rev' : ''}>
                <td><b>{t.nome}</b></td>
                <td className="mono">{t.prefixo}…</td>
                <td><span className="mono">{fmtDT(t.criado_em)}</span><small className="muted"> · {t.criado_por || '—'}</small></td>
                <td>{t.ultimo_uso ? <><span className="mono">{fmtDT(t.ultimo_uso)}</span><small className="muted"> · {t.ultimo_ip}</small></> : <span className="muted">nunca usado</span>}</td>
                <td className="mono">{t.consultas}</td>
                <td>{t.revogado_em ? <span className="badge st-mute">revogado {fmtDT(t.revogado_em)}</span> : <span className="badge st-ok">ativo</span>}</td>
                <td>{!t.revogado_em && <button className="btn sm" onClick={() => revogar(t)}><Icon n="trash" />Revogar</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="panel tablewrap int-sec">
        <div className="panel-h">Últimas consultas da PRF<span className="r muted">atualiza a cada 15 s</span></div>
        <table>
          <thead><tr><th>Quando</th><th>Token</th><th>IP</th><th>Consulta</th><th>Registros</th><th>Resultado</th><th>Tempo</th></tr></thead>
          <tbody>
            {d && !d.log.length && <tr><td colSpan={7} className="empty">A PRF ainda não consultou.</td></tr>}
            {(d?.log || []).map((l) => (
              <tr key={l.id}>
                <td className="mono">{fmtDT(l.em)}</td>
                <td>{l.token || '—'}</td>
                <td className="mono">{l.ip}</td>
                <td className="mono int-rota" title={l.rota}>{(() => { try { return decodeURIComponent(l.rota); } catch { return l.rota; } })().replace('/api/prf/v1', '')}</td>
                <td className="mono">{l.qtd}</td>
                <td><span className={`badge ${l.status < 300 ? 'st-ok' : l.status < 500 ? 'st-warn' : 'st-bad'}`}>{l.status}</span></td>
                <td className="mono">{l.ms != null ? `${l.ms} ms` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {novo && (
        <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && !novo.token && setNovo(null)}>
          <div className="mwrap sm"><div className="modal">
            <div className="panel-h">{novo.token ? 'Token gerado' : 'Gerar token para a PRF'}</div>
            {!novo.token ? (
              <>
                <div className="form">
                  <div className="f full"><label>Nome (quem vai usar)</label>
                    <input autoFocus value={novo.nome} onChange={(e) => setNovo({ nome: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && gerar()} placeholder="PRF – Superintendência PR" />
                    <span className="hint">Um token por sistema ou equipe: assim dá para revogar um sem afetar os outros.</span></div>
                </div>
                <div className="mf"><button className="btn" onClick={() => setNovo(null)}>Cancelar</button><button className="btn pri" onClick={gerar} disabled={!novo.nome.trim()}>Gerar</button></div>
              </>
            ) : (
              <>
                <div className="int-tok">
                  <div className="int-aviso">Copie agora: por segurança o token <b>não aparece de novo</b>. Se perder, gere outro e revogue este.</div>
                  <label>{novo.nome}</label>
                  <div className="int-tok-v"><code>{novo.token}</code><button className="btn sm pri" onClick={() => copiar(novo.token, 'Token copiado.')}>Copiar</button></div>
                  <label>Exemplo de consulta</label>
                  <div className="int-tok-v"><code>{curl(novo.token)}</code><button className="btn sm" onClick={() => copiar(curl(novo.token), 'Exemplo copiado.')}>Copiar</button></div>
                </div>
                <div className="mf"><button className="btn pri" onClick={() => setNovo(null)}>Já copiei</button></div>
              </>
            )}
          </div></div>
        </div>
      )}
    </>
  );
}
