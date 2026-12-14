// Sistema → Configurações: liga/desliga recursos e ajusta limites sem mexer no .env nem reiniciar.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { Head, Icon, fmtDT } from '../ui.jsx';

// cabeçalho de cada grupo: ícone e uma linha dizendo o que ele controla
const GRUPO_INFO = {
  video: ['film', 'Clipes das infrações e gravações do Ao Vivo'],
  registros: ['records', 'Captura de eventos, leituras de placa e dados do SAT'],
  uso: ['users', 'Avisos de carga do servidor no topo da tela'],
  acesso: ['lock', 'Login e sessões dos usuários'],
  cadastro: ['plate', 'Consulta do veículo pela placa, usada na triagem'],
  triagem: ['inbox', 'Mesa de triagem, prazos, lotes e envio à PRF'],
  integracao: ['plug', 'O que a API da PRF entrega em cada registro'],
};

const fmtV = (it, v) => (it.tipo === 'bool' ? (v ? 'ligado' : 'desligado')
  : it.tipo === 'segredo' ? (v?.definida ? `definida (termina em ${v.final})` : 'em branco')
    : it.tipo === 'opcao' ? (it.opcoes.find(([k]) => k === v)?.[1] || v)
      : it.tipo === 'texto' ? (v ? `"${v}"` : 'em branco')
        : `${Number(v).toLocaleString('pt-BR')}${it.unidade ? ` ${it.unidade}` : ''}`);

export default function Configuracoes() {
  const { toast } = useApp();
  const [d, setD] = useState(null);
  const [rasc, setRasc] = useState({}); // números digitados ainda não salvos
  const [salvando, setSalvando] = useState(null);

  const carregar = () => api('/sistema/configuracoes').then(setD).catch((e) => toast(e.message, 'bad'));
  useEffect(() => {
    carregar();
    const on = () => carregar(); // a captura também muda pela tela Ao Vivo
    bus.addEventListener('captura', on);
    return () => bus.removeEventListener('captura', on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const salvar = async (it, valor) => {
    setSalvando(it.chave);
    try {
      setD(await api(`/sistema/configuracoes/${it.chave}`, { method: 'PUT', body: { valor } }));
      setRasc((r) => { const n = { ...r }; delete n[it.chave]; return n; });
      toast(it.tipo === 'segredo' ? `${it.nome}: ${valor ? 'salva' : 'apagada'}.` : `${it.nome}: ${fmtV(it, valor)}.`);
    } catch (e) { toast(e.message, 'bad'); }
    setSalvando(null);
  };
  const restaurar = async (it) => {
    try {
      setD(await api(`/sistema/configuracoes/${it.chave}`, { method: 'DELETE' }));
      setRasc((r) => { const n = { ...r }; delete n[it.chave]; return n; });
      toast(`${it.nome}: de volta ao padrão (${fmtV(it, it.padrao)}).`);
    } catch (e) { toast(e.message, 'bad'); }
  };

  const valorDe = (k) => d?.itens.find((x) => x.chave === k)?.valor;
  return (
    <>
      <Head crumb="Sistema" title="Configurações" />
      <p className="cfg-nota">As mudanças valem na hora, para todos os usuários, e continuam depois de reiniciar ou atualizar o servidor. O valor padrão de cada item vem do arquivo <code>server/.env</code>.</p>
      {d && (
        <nav className="cfg-indice">
          {Object.entries(d.grupos).map(([g, nome]) => {
            const alt = d.itens.filter((it) => it.grupo === g && it.alterado).length;
            return (
              <a key={g} href={`#cfg-${g}`} onClick={(e) => { e.preventDefault(); document.getElementById(`cfg-${g}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
                <Icon n={GRUPO_INFO[g]?.[0] || 'gear'} />{nome.replace(/ \(.*\)$/, '')}{alt > 0 && <em title={`${alt} alterado(s) pela tela`}>{alt}</em>}
              </a>
            );
          })}
        </nav>
      )}
      {!d ? <div className="panel empty">Carregando…</div> : Object.entries(d.grupos).map(([g, nomeGrupo]) => {
        const itens = d.itens.filter((it) => it.grupo === g);
        const alt = itens.filter((it) => it.alterado).length;
        return (
        <section key={g} id={`cfg-${g}`} className="panel cfg-grupo">
          <header className="cfg-gh">
            <span className="cfg-gi"><Icon n={GRUPO_INFO[g]?.[0] || 'gear'} /></span>
            <div><h2>{nomeGrupo}</h2>{GRUPO_INFO[g] && <small>{GRUPO_INFO[g][1]}</small>}</div>
            <span className="cfg-gc">{itens.length} {itens.length === 1 ? 'item' : 'itens'}{alt > 0 && <b> · {alt} alterado{alt > 1 ? 's' : ''} pela tela</b>}</span>
          </header>
          {d.itens.filter((it) => it.grupo === g).map((it) => {
            const inativo = it.depende && !valorDe(it.depende);
            const r = rasc[it.chave];
            const sujo = r != null && String(r) !== String(it.valor);
            return (
              <div key={it.chave} className={`cfg-item ${inativo ? 'inativo' : ''} ${it.depende ? 'sub' : ''}`}>
                <div className="cfg-txt">
                  <b>{it.nome}</b>
                  {it.desc && <p>{it.desc}</p>}
                  <small>
                    {it.padrao != null && <>Padrão do servidor: {fmtV(it, it.padrao)}</>}
                    {it.alterado && <> · alterado por <b>{it.alterado.por || '—'}</b> em {fmtDT(it.alterado.em)} · <button className="cfg-lk" onClick={() => restaurar(it)}>voltar ao padrão</button></>}
                  </small>
                </div>
                <div className="cfg-ctl">
                  {it.tipo === 'bool' ? (
                    <span className={`toggle ${it.valor ? 'on' : ''} ${salvando === it.chave ? 'busy' : ''}`} role="switch" aria-checked={!!it.valor} tabIndex={0}
                      onClick={() => salvando !== it.chave && salvar(it, !it.valor)}
                      onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && salvar(it, !it.valor)}>
                      <span className="sw" />{it.valor ? 'Ligado' : 'Desligado'}
                    </span>
                  ) : it.tipo === 'opcao' ? (
                    <select className="cfg-sel" value={it.valor} disabled={inativo || salvando === it.chave} onChange={(e) => salvar(it, e.target.value)}>
                      {it.opcoes.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
                    </select>
                  ) : it.tipo === 'texto' ? (
                    <form className="cfg-txtin" onSubmit={(e) => { e.preventDefault(); if (sujo) salvar(it, r); }}>
                      <input type="text" value={r ?? it.valor ?? ''} placeholder={it.placeholder || ''} disabled={inativo} spellCheck={false}
                        onChange={(e) => setRasc({ ...rasc, [it.chave]: e.target.value })} />
                      {sujo && <button className="btn sm pri" disabled={salvando === it.chave}>Salvar</button>}
                    </form>
                  ) : it.tipo === 'segredo' ? (
                    <form className="cfg-txtin" onSubmit={(e) => { e.preventDefault(); if (r) salvar(it, r); }}>
                      <span className={`cfg-seg ${it.valor?.definida ? 'ok' : ''}`}>{it.valor?.definida ? `Definida · …${it.valor.final}` : 'Não definida'}</span>
                      <input type="password" autoComplete="new-password" value={r ?? ''} placeholder={it.valor?.definida ? 'Nova chave (para trocar)' : 'Cole a chave'} disabled={inativo}
                        onChange={(e) => setRasc({ ...rasc, [it.chave]: e.target.value })} />
                      {r ? <button className="btn sm pri" disabled={salvando === it.chave}>Salvar</button>
                        : it.valor?.definida && <button type="button" className="btn sm" disabled={inativo} onClick={() => window.confirm('Apagar a chave de acesso?') && salvar(it, '')}>Apagar</button>}
                    </form>
                  ) : (
                    <form className="cfg-num" onSubmit={(e) => { e.preventDefault(); if (sujo) salvar(it, Number(r)); }}>
                      <input type="number" min={it.min} max={it.max} value={r ?? it.valor} disabled={inativo}
                        onChange={(e) => setRasc({ ...rasc, [it.chave]: e.target.value })} />
                      {it.unidade && <span>{it.unidade}</span>}
                      {sujo && <button className="btn sm pri" disabled={salvando === it.chave}>Salvar</button>}
                    </form>
                  )}
                </div>
              </div>
            );
          })}
          {g === 'cadastro' && <TesteCadastro ativo={!!valorDe('cadastroAtivo')} />}
        </section>
        );
      })}
    </>
  );
}

/** Testar a consulta do veículo com uma placa (vai sempre à base, sem cache). */
function TesteCadastro({ ativo }) {
  const [placa, setPlaca] = useState('');
  const [r, setR] = useState(null);
  const [busy, setBusy] = useState(false);
  const testar = async (e) => {
    e.preventDefault();
    setBusy(true); setR(null);
    try { setR(await api('/sistema/configuracoes/cadastro/testar', { method: 'POST', body: { placa } })); } catch (err) { setR({ ok: false, motivo: err.message }); }
    setBusy(false);
  };
  const d = r?.dados;
  return (
    <div className={`cfg-item sub ${ativo ? '' : 'inativo'}`}>
      <div className="cfg-txt"><b>Testar a consulta</b><p>Consulta uma placa agora, sem usar o cache, e mostra o que a triagem vai receber. Bom para conferir endereço, caminho e chave.</p>
        {r && (
          <div className={`cfg-teste ${r.ok && d?.encontrado !== false ? 'ok' : r.ok ? 'warn' : 'bad'}`}>
            <div>{r.status ? `HTTP ${r.status}` : 'Sem resposta'}{r.ms != null && ` · ${r.ms} ms`}{r.url && <span className="mono"> · {r.url}</span>}</div>
            {r.info && (r.info.restantes != null || r.info.cache) && (
              <div className="cfg-teste-info">
                {r.info.restantes != null && <span>Consultas restantes no mês: <b>{r.info.restantes.toLocaleString('pt-BR')}</b>{r.info.cota != null && ` de ${r.info.cota.toLocaleString('pt-BR')}`}{r.info.renova_em && ` · renova em ${new Date(r.info.renova_em).toLocaleDateString('pt-BR')}`}</span>}
                {r.info.cache && <span>Cache do serviço: {r.info.cache === 'HIT' ? 'sim (não consumiu da base de origem)' : 'não (veio da base de origem)'}</span>}
                {r.info.ms_servidor != null && <span>Tempo no serviço: {r.info.ms_servidor} ms</span>}
              </div>
            )}
            {!r.ok ? <div><b>{d?.motivo || r.motivo}</b></div>
              : d?.encontrado === false ? <div><b>{d.motivo}</b></div>
                : <div className="cfg-teste-d">
                    <span><small>Tipo</small>{d.tipo || '—'}{d.sub_segmento && <em className="muted"> · {d.sub_segmento}</em>}</span><span><small>Marca / modelo</small>{d.marca_modelo || '—'}</span><span><small>Cor</small>{d.cor || '—'}</span>
                    <span><small>Ano</small>{[d.ano, d.ano_modelo].filter(Boolean).join('/') || '—'}</span><span><small>Município</small>{[d.municipio, d.uf].filter(Boolean).join('/') || '—'}</span>
                    <span><small>Situação</small>{d.situacao || '—'}</span><span><small>Restrições</small>{d.restricoes?.length ? d.restricoes.join(' · ') : 'nenhuma'}</span>
                  </div>}
          </div>
        )}
      </div>
      <div className="cfg-ctl">
        <form className="cfg-txtin" onSubmit={testar}>
          <input type="text" value={placa} maxLength={8} placeholder="ABC1D23" onChange={(e) => setPlaca(e.target.value.toUpperCase())} style={{ width: 110 }} disabled={!ativo} />
          <button className="btn sm pri" disabled={busy || !ativo || placa.length < 7}>{busy ? 'Consultando…' : 'Testar'}</button>
        </form>
      </div>
    </div>
  );
}
