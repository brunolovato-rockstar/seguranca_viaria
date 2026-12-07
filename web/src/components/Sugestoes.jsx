// Canal de sugestões e melhorias: botão "Sugestões" no topo (qualquer usuário), com o envio e as "Minhas"
// (status e resposta de quem cuida). A gestão de todas fica em Sistema → Sugestões e melhorias.
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, media } from '../api.js';
import { useApp } from '../App.jsx';
import { Icon, fmtDT } from '../ui.jsx';

export const TIPOS = [
  ['melhoria', 'Melhoria', 'bulb', 'O que poderia ser melhor ou o que falta no sistema?'],
  ['problema', 'Problema', 'alert', 'O que aconteceu? O que você esperava que acontecesse?'],
  ['duvida', 'Dúvida', 'help', 'Qual é a sua dúvida?'],
];
export const STATUS = {
  nova: ['Nova', 'st-acc'], analise: ['Em análise', 'st-warn'], planejada: ['Planejada', 'st-acc'], feita: ['Feita', 'st-ok'], descartada: ['Descartada', 'st-mute'],
};
export const TIPO_NOME = Object.fromEntries(TIPOS.map(([k, n]) => [k, n]));

/** Reduz o print para no máximo 1920 px de largura, em JPEG (fica bem abaixo do limite de 2 MB). */
function comprimir(arquivo) {
  return new Promise((ok, falha) => {
    const img = new Image();
    const url = URL.createObjectURL(arquivo);
    img.onload = () => {
      const f = Math.min(1, 1920 / img.width);
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * f); c.height = Math.round(img.height * f);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      ok(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); falha(new Error('Não consegui ler a imagem.')); };
    img.src = url;
  });
}

export default function SugestaoDialog({ telas, telaAtual, aba: abaIni = 'enviar', naoVistas = 0, onVisto, onClose }) {
  const { toast } = useApp();
  const loc = useLocation();
  const [aba, setAba] = useState(abaIni);
  const [tipo, setTipo] = useState('melhoria');
  const [tela, setTela] = useState(telaAtual || 'Geral');
  const [texto, setTexto] = useState('');
  const [img, setImg] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [minhas, setMinhas] = useState(null);
  const arq = useRef(null);
  const caixa = useRef(null);

  useEffect(() => { if (aba === 'minhas') api('/sugestoes/minhas').then((l) => { setMinhas(l); onVisto?.(); }).catch((e) => setErro(e.message)); }, [aba]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (aba === 'enviar') setTimeout(() => caixa.current?.focus(), 50); }, [aba]);
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); e.stopImmediatePropagation(); };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  const anexar = async (f) => {
    if (!f || !f.type?.startsWith('image/')) return;
    try { setImg(await comprimir(f)); setErro(''); } catch (e) { setErro(e.message); }
  };
  // Ctrl+V com um print na área de transferência
  useEffect(() => {
    const colar = (e) => { const it = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/')); if (it) { e.preventDefault(); anexar(it.getAsFile()); } };
    window.addEventListener('paste', colar);
    return () => window.removeEventListener('paste', colar);
  }, []);

  const enviar = async () => {
    if (texto.trim().length < 5) { setErro('Escreva a sugestão (pelo menos algumas palavras).'); return; }
    setEnviando(true); setErro('');
    try {
      const r = await api('/sugestoes', { method: 'POST', body: {
        tipo, tela, rota: loc.pathname, texto, imagem: img,
        contexto: { navegador: navigator.userAgent, janela: `${window.innerWidth}×${window.innerHeight}`, tema: document.documentElement.dataset.mode || 'day' },
      } });
      toast(`Obrigado! Sua ${TIPO_NOME[tipo].toLowerCase()} foi enviada (#${r.id}).`);
      setTexto(''); setImg(null); setMinhas(null); setAba('minhas');
    } catch (e) { setErro(e.message); }
    setEnviando(false);
  };

  return (
    <div className="modal-bg tri-dlg-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mwrap sug-wrap"><div className="modal">
        <div className="panel-h"><Icon n="bulb" />Sugestões e melhorias
          <div className="r segtabs sug-abas">
            <button className={aba === 'enviar' ? 'on' : ''} onClick={() => setAba('enviar')}><Icon n="send" />Enviar</button>
            <button className={aba === 'minhas' ? 'on' : ''} onClick={() => setAba('minhas')}>Minhas{naoVistas > 0 && <em className="sug-n">{naoVistas}</em>}</button>
          </div></div>
        {aba === 'enviar' ? (
          <>
            <div className="sug-corpo">
              <p className="sug-intro">O sistema é novo e está sendo ajustado com quem usa no dia a dia. Conte o que pode melhorar, o que não funcionou ou o que ficou confuso. Toda mensagem é lida pela equipe da Pumatronix.</p>
              <div className="sug-tipos">{TIPOS.map(([k, n, ic]) => (
                <button key={k} className={tipo === k ? 'on' : ''} onClick={() => setTipo(k)}><Icon n={ic} />{n}</button>))}</div>
              <label className="sug-l"><small>Em qual tela?</small>
                <select value={tela} onChange={(e) => setTela(e.target.value)}>
                  <option>Geral</option>
                  {telas.map((t) => <option key={t}>{t}</option>)}
                </select></label>
              <label className="sug-l"><small>{TIPOS.find((t) => t[0] === tipo)[3]}</small>
                <textarea ref={caixa} rows={6} maxLength={4000} value={texto} onChange={(e) => { setTexto(e.target.value); setErro(''); }}
                  placeholder={tipo === 'problema' ? 'Ex.: no Passivo, ao clicar em Validar com o filtro de câmera ligado, a tela voltou para o primeiro registro.' : tipo === 'duvida' ? 'Ex.: o que significa "devolvido" na Revisão?' : 'Ex.: no Passivo, seria bom filtrar também pela faixa.'} /></label>
              <div className="sug-print">
                {img ? (
                  <div className="sug-prev"><img src={img} alt="Print anexado" /><button className="btn sm" onClick={() => setImg(null)}><Icon n="x" />Tirar o print</button></div>
                ) : (
                  <button className="sug-drop" onClick={() => arq.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); anexar(e.dataTransfer.files?.[0]); }}>
                    <Icon n="image" /><span><b>Anexar um print (opcional)</b>Cole com Ctrl+V, arraste a imagem para cá ou clique para escolher</span>
                  </button>
                )}
                <input ref={arq} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { anexar(e.target.files?.[0]); e.target.value = ''; }} />
              </div>
              <small className="sug-ctx">Vai junto: seu usuário, a tela aberta ({loc.pathname}), o navegador e o tamanho da janela, para ajudar a reproduzir.</small>
              {erro && <div className="pl-err">{erro}</div>}
            </div>
            <div className="mf"><span className="sp">Você acompanha o andamento e a resposta em <b>Minhas</b>.</span>
              <button className="btn" onClick={onClose}>Cancelar</button>
              <button className="btn pri" disabled={enviando} onClick={enviar}><Icon n="send" />{enviando ? 'Enviando…' : 'Enviar'}</button></div>
          </>
        ) : (
          <>
            <div className="sug-corpo sug-lista">
              {!minhas ? <div className="muted">Carregando…</div> : !minhas.length ? <div className="empty">Você ainda não enviou nenhuma sugestão.</div> : minhas.map((s) => (
                <div key={s.id} className={`sug-item ${!s.autor_viu ? 'novo' : ''}`}>
                  <div className="sug-item-h"><b>#{s.id}</b><span className="badge st-mute">{TIPO_NOME[s.tipo]}</span>{s.tela && <span className="muted">{s.tela}</span>}
                    <span className={`badge ${STATUS[s.status][1]}`}>{STATUS[s.status][0]}</span><span className="muted sug-dt">{fmtDT(s.criado_em)}</span></div>
                  <p>{s.texto}</p>
                  {s.imagem_url && <a href={media(s.imagem_url)} target="_blank" rel="noreferrer" className="sug-thumb"><img src={media(s.imagem_url)} alt="Print" /></a>}
                  {s.resposta && <div className="sug-resp"><small>Resposta de {s.respondido_por} · {fmtDT(s.respondido_em)}</small>{s.resposta}</div>}
                </div>
              ))}
            </div>
            <div className="mf"><button className="btn" onClick={onClose}>Fechar</button><button className="btn pri" onClick={() => setAba('enviar')}><Icon n="send" />Enviar outra</button></div>
          </>
        )}
      </div></div>
    </div>
  );
}
