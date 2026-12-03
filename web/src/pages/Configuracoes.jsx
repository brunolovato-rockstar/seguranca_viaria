// Sistema → Configurações: liga/desliga recursos e ajusta limites sem mexer no .env nem reiniciar.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { Head, fmtDT } from '../ui.jsx';

const fmtV = (it, v) => (it.tipo === 'bool' ? (v ? 'ligado' : 'desligado') : `${Number(v).toLocaleString('pt-BR')}${it.unidade ? ` ${it.unidade}` : ''}`);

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
      toast(`${it.nome}: ${fmtV(it, valor)}.`);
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
      {!d ? <div className="panel empty">Carregando…</div> : Object.entries(d.grupos).map(([g, nomeGrupo]) => (
        <section key={g} className="panel cfg-grupo">
          <div className="panel-h">{nomeGrupo}</div>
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
        </section>
      ))}
    </>
  );
}
