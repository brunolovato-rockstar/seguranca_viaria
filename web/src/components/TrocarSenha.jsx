// Troca da própria senha: obrigatória no primeiro acesso com senha inicial (tela cheia, no estilo do login)
// e a qualquer hora pelo menu do usuário (janela). Regras iguais às do servidor (regraSenha em server/src/auth.js).
import { useState } from 'react';
import { api, setToken } from '../api.js';
import { useApp } from '../App.jsx';
import { Icon } from '../ui.jsx';
import bg from '../assets/bg.jpg';
import logo from '../assets/logo_allwhite.png';

function regras(nova, conf, atual, usuario) {
  return [
    ['Pelo menos 8 caracteres', nova.length >= 8],
    ['Letras e números', /[A-Za-zÀ-ÿ]/.test(nova) && /\d/.test(nova)],
    ['Diferente da senha atual', !!nova && nova !== atual],
    ['Sem o seu usuário dentro', !!nova && !(usuario && nova.toLowerCase().includes(usuario.toLowerCase()))],
    ['Confirmação igual', !!conf && nova === conf],
  ];
}

/** Os três campos, a lista de regras com ✓ e o envio. classe: 'lg' (tela de login) ou 'dlg' (janela). */
function FormSenha({ classe, onOk, rodape }) {
  const { user, setUser, toast } = useApp();
  const [atual, setAtual] = useState('');
  const [nova, setNova] = useState('');
  const [conf, setConf] = useState('');
  const [ver, setVer] = useState(false);
  const [erro, setErro] = useState('');
  const [busy, setBusy] = useState(false);
  const lista = regras(nova, conf, atual, user?.usuario);
  const ok = !!atual && lista.every(([, v]) => v);

  const salvar = async (e) => {
    e.preventDefault();
    if (!ok) { setErro(lista.find(([, v]) => !v)?.[0] ? `Falta: ${lista.find(([, v]) => !v)[0].toLowerCase()}.` : 'Informe a senha atual.'); return; }
    setBusy(true); setErro('');
    try {
      const r = await api('/auth/senha', { method: 'POST', body: { atual, nova } });
      toast('Senha trocada.');
      setUser(r.usuario);
      onOk?.();
    } catch (err) { setErro(err.message); }
    setBusy(false);
  };
  const campo = (id, rotulo, valor, set, auto, foco) => (
    <div className="field"><label htmlFor={id}>{rotulo}</label>
      <div className="inp"><Icon n="lock" /><input id={id} type={ver ? 'text' : 'password'} autoComplete={auto} autoFocus={foco} value={valor} onChange={(e) => { set(e.target.value); setErro(''); }} />
        <button type="button" onClick={() => setVer(!ver)} aria-label="Mostrar senha" tabIndex={-1}><Icon n="eye" /></button></div></div>
  );
  return (
    <form className={`ts-form ${classe}`} onSubmit={salvar}>
      {campo('ts-a', 'Senha atual', atual, setAtual, 'current-password', true)}
      {campo('ts-n', 'Nova senha', nova, setNova, 'new-password')}
      {campo('ts-c', 'Repita a nova senha', conf, setConf, 'new-password')}
      <ul className="ts-regras">
        {lista.map(([t, v]) => <li key={t} className={v ? 'ok' : ''}><Icon n={v ? 'check' : 'x'} />{t}</li>)}
      </ul>
      {erro && <div className="ts-erro">{erro}</div>}
      {rodape(busy, ok)}
    </form>
  );
}

/** Primeiro acesso: tela cheia, nada do sistema abre antes de trocar. */
export function TrocarSenhaTela() {
  const { user, setUser } = useApp();
  const sair = async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* ok */ }
    setToken(null); setUser(null);
  };
  return (
    <section className="login" style={{ backgroundImage: `url(${bg})` }}>
      <div className="lg-col">
        <img className="lg-logo" src={logo} alt="Pumatronix" />
        <div className="lg-card ts-card">
          <h2>Crie a sua senha</h2>
          <p className="ts-txt">Olá, <b>{user?.nome}</b>. Você entrou com a senha inicial. Para continuar, troque por uma senha só sua.</p>
          <FormSenha classe="lg" rodape={(busy) => (
            <>
              <button className="go" disabled={busy}>{busy ? 'Salvando…' : 'Salvar e entrar'}</button>
              <div className="ts-sair">Não é você? <a href="#" className="link" onClick={(e) => { e.preventDefault(); sair(); }}>Sair</a></div>
            </>
          )} />
        </div>
      </div>
    </section>
  );
}

/** Menu do usuário → Trocar senha. */
export function TrocarSenhaDialog({ onClose }) {
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mwrap sm"><div className="modal">
        <div className="panel-h"><Icon n="lock" style={{ marginRight: 8 }} />Trocar a minha senha</div>
        <FormSenha classe="dlg" onOk={onClose} rodape={(busy) => (
          <div className="mf"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={busy}>{busy ? 'Salvando…' : 'Salvar nova senha'}</button></div>
        )} />
      </div></div>
    </div>
  );
}
