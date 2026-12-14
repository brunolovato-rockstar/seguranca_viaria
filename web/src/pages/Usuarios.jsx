// Sistema → Usuários e perfis. Perfil = o que a pessoa vê no menu e o que pode fazer em cada tela.
// Quem não é administrador só dá a alguém um perfil que não passe do seu. Regras: docs/TRIAGEM.md, "Perfis e menu".
import { Fragment, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Head, Icon, fmtDT } from '../ui.jsx';

export default function Usuarios() {
  const [tab, setTab] = useState('usuarios');
  return (
    <>
      <Head crumb="Sistema" title="Usuários e perfis">
        <div className="segtabs">
          <button className={tab === 'usuarios' ? 'on' : ''} onClick={() => setTab('usuarios')}><Icon n="users" />Usuários</button>
          <button className={tab === 'perfis' ? 'on' : ''} onClick={() => setTab('perfis')}><Icon n="lock" />Perfis e menu</button>
          <button className={tab === 'sessoes' ? 'on' : ''} onClick={() => setTab('sessoes')}><Icon n="live" />Sessões</button>
        </div>
      </Head>
      {tab === 'usuarios' ? <ListaUsuarios /> : tab === 'perfis' ? <Perfis /> : <Sessoes />}
    </>
  );
}

function ListaUsuarios() {
  const { toast, pode, user } = useApp();
  const agir = pode('usuarios', 'agir');
  const [rows, setRows] = useState([]);
  const [perfis, setPerfis] = useState([]);
  const [f, setF] = useState(null);
  const load = () => { api('/usuarios').then(setRows).catch((e) => toast(e.message, 'bad')); api('/perfis').then((r) => setPerfis(r.perfis)).catch(() => {}); };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const daveis = perfis.filter((p) => p.pode_dar);
  const salvar = async () => {
    try {
      if (f.id) {
        const body = { nome: f.nome, email: f.email, perfil_id: Number(f.perfil_id), ativo: f.ativo };
        if (f.senha) { body.senha = f.senha; body.trocar_senha = f.trocar !== false; }
        if (f.desbloquear) body.desbloquear = true;
        await api(`/usuarios/${f.id}`, { method: 'PUT', body });
        toast(`Usuário ${f.usuario} atualizado.`);
      } else {
        await api('/usuarios', { method: 'POST', body: { ...f, perfil_id: Number(f.perfil_id), trocar_senha: f.trocar !== false } });
        toast('Usuário criado.');
      }
      setF(null); load();
    } catch (e) { toast(e.message, 'bad'); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const bloqueado = (u) => u.bloqueado_ate && new Date(u.bloqueado_ate) > new Date();
  return (
    <>
      {agir && <div className="ptitle" style={{ marginTop: -8 }}><div className="right"><button className="btn pri" onClick={() => setF({ usuario: '', nome: '', email: '', perfil_id: daveis.find((p) => p.nome === 'Agente')?.id || daveis[0]?.id || '', senha: '' })}><Icon n="plus" />Novo usuário</button></div></div>}
      <div className="panel tablewrap">
        <table>
          <thead><tr><th>Usuário</th><th>Nome</th><th>Perfil</th><th>E-mail</th><th>Situação</th><th>Último acesso</th><th /></tr></thead>
          <tbody>{rows.map((u) => {
            const pf = perfis.find((p) => p.id === u.perfil_id);
            return (
              <tr key={u.id}><td className="mono">{u.usuario}</td><td>{u.nome}</td>
                <td><span className={`badge ${u.perfil_admin ? 'st-warn' : 'st-acc'}`}>{u.perfil_nome || '—'}</span></td><td>{u.email || '—'}</td>
                <td>{bloqueado(u) ? <span className="badge st-bad">bloqueado</span> : u.ativo ? <span className="badge st-ok">ativo</span> : <span className="badge st-mute">inativo</span>}
                  {!!u.trocar_senha && <span className="badge st-warn" style={{ marginLeft: 6 }} title="Entrou (ou vai entrar) com senha inicial: troca a senha no próximo acesso">troca a senha</span>}</td>
                <td className="mono">{fmtDT(u.ultimo_acesso)}</td>
                <td>{agir && (!pf || pf.pode_dar) && <button className="btn sm" onClick={() => setF({ ...u, email: u.email || '', senha: '', ativo: !!u.ativo, bloqueado: bloqueado(u) })}><Icon n="edit" />Editar</button>}</td></tr>
            );
          })}</tbody>
        </table>
      </div>
      {f && (
        <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && setF(null)}>
          <div className="mwrap sm"><div className="modal">
            <div className="panel-h">{f.id ? `Editar ${f.usuario}` : 'Novo usuário'}</div>
            <div className="form">
              <div className="f"><label>Usuário</label><input value={f.usuario} onChange={set('usuario')} placeholder="prf.andrade" disabled={!!f.id} /></div>
              <div className="f"><label>Nome</label><input value={f.nome} onChange={set('nome')} /></div>
              <div className="f"><label>E-mail</label><input value={f.email} onChange={set('email')} /></div>
              <div className="f"><label>Perfil</label><select value={f.perfil_id} onChange={set('perfil_id')} disabled={f.id === user.id}>
                {daveis.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select>
                {daveis.length < perfis.length && <span className="hint">Só aparecem os perfis que não passam do seu.</span>}</div>
              {f.id && <label className="chk"><input type="checkbox" checked={f.ativo} disabled={f.id === user.id} onChange={(e) => setF({ ...f, ativo: e.target.checked })} />Ativo (pode entrar)</label>}
              {f.id && f.bloqueado && <label className="chk"><input type="checkbox" checked={!!f.desbloquear} onChange={(e) => setF({ ...f, desbloquear: e.target.checked })} />Desbloquear (errou a senha 5 vezes)</label>}
              <div className="f full"><label>{f.id ? 'Nova senha (deixe em branco para manter)' : 'Senha inicial'}</label><input type="password" value={f.senha} onChange={set('senha')} /><span className="hint">Mínimo 6 caracteres</span></div>
              {(f.senha || !f.id) && f.id !== user.id && <label className="chk full"><input type="checkbox" checked={f.trocar !== false} onChange={(e) => setF({ ...f, trocar: e.target.checked })} />Pedir para trocar a senha no primeiro acesso</label>}
              {(() => { const p = perfis.find((x) => x.id === Number(f.perfil_id)); return p?.descricao ? <div className="f full hint"><b>{p.nome}:</b> {p.descricao}</div> : null; })()}
            </div>
            <div className="mf"><button className="btn" onClick={() => setF(null)}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar</button></div>
          </div></div>
        </div>
      )}
    </>
  );
}

const NIV = { ver: 'ver', agir: 'agir' };
/** Matriz perfis × itens do menu. Administrador edita (clique na célula); os outros só consultam. */
function Perfis() {
  const { toast, user } = useApp();
  const admin = !!user.admin;
  const [d, setD] = useState(null);
  const [rasc, setRasc] = useState({}); // id → { nome, descricao, permissoes }
  const [novo, setNovo] = useState(null);
  const load = () => api('/perfis').then((r) => { setD(r); setRasc({}); }).catch((e) => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const grupos = useMemo(() => {
    const g = [];
    for (const it of d?.itens || []) { let x = g.find((y) => y.nome === it.grupo); if (!x) { x = { nome: it.grupo, itens: [] }; g.push(x); } x.itens.push(it); }
    return g;
  }, [d]);
  if (!d) return <div className="panel empty">Carregando…</div>;
  const perm = (p) => rasc[p.id]?.permissoes || p.permissoes;
  const ciclo = (p, it) => {
    if (!admin || p.admin) return;
    const niveis = [null, ...Object.keys(it.niveis)];
    const atual = perm(p)[it.chave] || null;
    const prox = niveis[(niveis.indexOf(atual) + 1) % niveis.length];
    const np = { ...perm(p) };
    if (prox) np[it.chave] = prox; else delete np[it.chave];
    setRasc({ ...rasc, [p.id]: { nome: p.nome, descricao: p.descricao, ...rasc[p.id], permissoes: np } });
  };
  const sujos = Object.keys(rasc);
  const salvar = async () => {
    try {
      for (const id of sujos) await api(`/perfis/${id}`, { method: 'PUT', body: rasc[id] });
      toast(`${sujos.length} perfil(is) salvo(s). Valem na hora; o menu de quem está usando se ajusta em até 1 min.`); load();
    } catch (e) { toast(e.message, 'bad'); }
  };
  const criar = async () => {
    try {
      const base = d.perfis.find((p) => p.id === Number(novo.base));
      await api('/perfis', { method: 'POST', body: { nome: novo.nome, descricao: novo.descricao, permissoes: base && !base.admin ? base.permissoes : {} } });
      toast(`Perfil "${novo.nome}" criado.`); setNovo(null); load();
    } catch (e) { toast(e.message, 'bad'); }
  };
  const excluir = async (p) => {
    try { await api(`/perfis/${p.id}`, { method: 'DELETE' }); toast(`Perfil "${p.nome}" excluído.`); load(); } catch (e) { toast(e.message, 'bad'); }
  };
  return (
    <>
      <p className="cfg-nota">Cada coluna é um perfil; cada linha, uma tela do menu. <b className="pm-ver">ver</b> abre a tela só para consultar; <b className="pm-agir">agir</b> também faz as ações da tela; vazio = a tela não aparece no menu e a API recusa.
        {admin ? ' Clique numa célula para trocar e depois em Salvar.' : ' Só o administrador altera perfis.'} O servidor confere as mesmas permissões (docs/TRIAGEM.md).</p>
      <div className="panel tablewrap pm">
        <table>
          <thead>
            <tr><th>Tela</th>{d.perfis.map((p) => (
              <th key={p.id} title={p.descricao || ''}><b>{p.nome}</b><small>{p.usuarios} usuário(s){p.admin ? ' · tudo' : ''}</small>
                {admin && !p.sistema && <button className="pm-x" onClick={() => excluir(p)} title="Excluir perfil"><Icon n="trash" /></button>}</th>
            ))}</tr>
          </thead>
          <tbody>
            {grupos.map((g) => (
              <Fragment key={g.nome}>
                <tr className="pm-g"><td colSpan={d.perfis.length + 1}>{g.nome}</td></tr>
                {g.itens.map((it) => (
                  <tr key={it.chave}>
                    <td><b>{it.nome}</b>{it.acao && <span className="badge st-mute">ação</span>}<small>{Object.entries(it.niveis).map(([k, v]) => `${k}: ${v}`).join(' · ')}</small></td>
                    {d.perfis.map((p) => {
                      const v = p.admin ? 'agir' : perm(p)[it.chave];
                      const mudou = rasc[p.id] && (rasc[p.id].permissoes[it.chave] || null) !== (p.permissoes[it.chave] || null);
                      return <td key={p.id} className={`pm-c ${admin && !p.admin ? 'ed' : ''} ${mudou ? 'mudou' : ''}`} onClick={() => ciclo(p, it)} title={v ? it.niveis[v] : 'Não aparece'}>
                        {v ? <span className={`pm-${v}`}>{NIV[v]}</span> : <span className="pm-no">—</span>}</td>;
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {admin && (
        <div className="pm-bar">
          <button className="btn" onClick={() => setNovo({ nome: '', descricao: '', base: d.perfis.find((p) => p.nome === 'Agente')?.id || '' })}><Icon n="plus" />Novo perfil</button>
          {sujos.length > 0 && <><span className="muted">{sujos.length} perfil(is) com mudanças</span><button className="btn" onClick={() => setRasc({})}>Descartar</button><button className="btn pri" onClick={salvar}>Salvar</button></>}
        </div>
      )}
      {novo && (
        <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && setNovo(null)}>
          <div className="mwrap sm"><div className="modal">
            <div className="panel-h">Novo perfil</div>
            <div className="form">
              <div className="f full"><label>Nome</label><input autoFocus value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} /></div>
              <div className="f full"><label>Descrição</label><input value={novo.descricao} onChange={(e) => setNovo({ ...novo, descricao: e.target.value })} /></div>
              <div className="f full"><label>Começar com as permissões de</label><select value={novo.base} onChange={(e) => setNovo({ ...novo, base: e.target.value })}>
                <option value="">Nenhuma (vazio)</option>{d.perfis.filter((p) => !p.admin).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></div>
            </div>
            <div className="mf"><button className="btn" onClick={() => setNovo(null)}>Cancelar</button><button className="btn pri" onClick={criar}>Criar</button></div>
          </div></div>
        </div>
      )}
    </>
  );
}

/** Sessões abertas: quem está logado, de onde, e o botão para encerrar (uma sessão por usuário). */
function Sessoes() {
  const { toast, pode, user } = useApp();
  const agir = pode('usuarios', 'agir');
  const [d, setD] = useState(null);
  const ler = () => api('/auth/sessoes').then(setD).catch((e) => toast(e.message, 'bad'));
  useEffect(() => { ler(); const t = setInterval(ler, 20000); return () => clearInterval(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const encerrar = async (s) => {
    if (!window.confirm(`Encerrar a sessão de ${s.nome || s.usuario}? A tela dele volta para o login.`)) return;
    try { await api(`/auth/sessoes/${s.id}/encerrar`, { method: 'POST' }); toast(`Sessão de ${s.usuario} encerrada.`); ler(); } catch (e) { toast(e.message, 'bad'); }
  };
  if (!d) return <div className="panel empty">Carregando…</div>;
  const hm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return (
    <>
      <div className={`ses-regra ${d.sessao_unica ? '' : 'off'}`}>
        <Icon n={d.sessao_unica ? 'lock' : 'info'} />
        {d.sessao_unica
          ? <span><b>Uma sessão por usuário (ligado).</b> Com uma sessão em uso, um novo login do mesmo usuário é recusado. A sessão fica em uso enquanto a tela está aberta e até {d.inativa_min} min depois do último uso. Encerrar aqui libera o login na hora.</span>
          : <span><b>Uma sessão por usuário está desligada.</b> O mesmo usuário pode entrar em vários lugares. Ligue em Configurações → Acesso e sessões.</span>}
      </div>
      <div className="panel tablewrap">
        <table>
          <thead><tr><th>Usuário</th><th>Onde</th><th>Entrou</th><th>Último uso</th><th>Situação</th><th /></tr></thead>
          <tbody>
            {!d.sessoes.length && <tr><td colSpan={6} className="muted">Nenhuma sessão aberta.</td></tr>}
            {d.sessoes.map((s) => (
              <tr key={s.id}>
                <td><b>{s.nome}</b> <span className="muted mono">{s.usuario}</span>{s.usuario === user.usuario && <span className="badge st-acc" style={{ marginLeft: 6 }}>você</span>}</td>
                <td>{s.ip || '—'} <span className="muted">· {s.navegador}</span></td>
                <td>{fmtDT(s.criada_em)}</td>
                <td>{fmtDT(s.ultimo_uso)}</td>
                <td>{s.em_uso ? <span className="badge st-ok">Em uso</span> : <span className="badge st-mute" title="Sem uso: um novo login deste usuário é aceito e encerra esta sessão">Parada · libera às {hm(new Date(new Date(s.ultimo_uso).getTime() + d.inativa_min * 60000))}</span>}</td>
                <td style={{ textAlign: 'right' }}>{agir && s.usuario !== user.usuario && <button className="btn sm" onClick={() => encerrar(s)}><Icon n="out" />Encerrar</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
