import { createContext, useContext, useEffect, useMemo, useState, useCallback, lazy, Suspense } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, connectWs, getToken, setToken, wsPagina } from './api.js';
import { Icon, fmtBytes } from './ui.jsx';
import logoWhite from './assets/logo_allwhite.png';
import Login from './pages/Login.jsx';
import AoVivo from './pages/AoVivo.jsx';
import Registros from './pages/Registros.jsx';
import Cameras from './pages/Cameras.jsx';
import Analiticos from './pages/Analiticos.jsx';
import Diagnostico from './pages/Diagnostico.jsx';
import LogAcesso from './pages/LogAcesso.jsx';
import Usuarios from './pages/Usuarios.jsx';
import Gravacoes from './pages/Gravacoes.jsx';
import IntegracaoPRF from './pages/IntegracaoPRF.jsx';
import Configuracoes from './pages/Configuracoes.jsx';
import TriagemAoVivo from './pages/TriagemAoVivo.jsx';
import { TriagemPassivo, TriagemRevisao } from './pages/TriagemFila.jsx';
import TriagemPainel from './pages/TriagemPainel.jsx';
import TriagemLotes from './pages/TriagemLotes.jsx';
import TriagemRegras from './pages/TriagemRegras.jsx';
import Sugestoes from './pages/Sugestoes.jsx';
import SugestaoDialog from './components/Sugestoes.jsx';
import { TrocarSenhaTela, TrocarSenhaDialog } from './components/TrocarSenha.jsx';

const Mapa = lazy(() => import('./pages/Mapa.jsx')); // Mapbox só carrega ao abrir o mapa
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const VelocidadeMedia = lazy(() => import('./pages/VelocidadeMedia.jsx'));
const Trafego = lazy(() => import('./pages/Trafego.jsx'));
const Veiculo = lazy(() => import('./pages/Veiculo.jsx'));
const Telemetria = lazy(() => import('./pages/Telemetria.jsx'));
const Backup = lazy(() => import('./pages/Backup.jsx'));

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

// Barramento simples para as mensagens do WebSocket
export const bus = new EventTarget();

export default function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(!!getToken());
  const [toasts, setToasts] = useState([]);
  const [mode, setMode] = useState(() => localStorage.getItem('sv_mode') || 'day');

  useEffect(() => { document.documentElement.dataset.mode = mode; localStorage.setItem('sv_mode', mode); }, [mode]);

  const toast = useCallback((msg, kind) => {
    const id = Math.random();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);

  useEffect(() => {
    if (!getToken()) return;
    api('/auth/me').then((r) => setUser(r.usuario)).catch(() => setToken(null)).finally(() => setChecking(false));
  }, []);
  useEffect(() => {
    const out = () => setUser(null);
    window.addEventListener('sv-logout', out);
    // o administrador encerrou esta sessão: volta para o login na hora, com o motivo
    const caiu = (e) => {
      sessionStorage.setItem('sv_saida', `Sua sessão foi encerrada: ${e.detail?.motivo || 'o administrador encerrou'}. Entre novamente.`);
      setToken(null); setUser(null);
    };
    bus.addEventListener('sessao_encerrada', caiu);
    return () => { window.removeEventListener('sv-logout', out); bus.removeEventListener('sessao_encerrada', caiu); };
  }, []);
  const liberado = !!user && !user.trocar_senha; // senha inicial: só a tela de trocar a senha, até trocar
  useEffect(() => {
    if (!liberado) return;
    return connectWs((m) => bus.dispatchEvent(new CustomEvent(m.type, { detail: m })));
  }, [liberado]);
  // o servidor pediu a troca (senha redefinida pelo administrador com a tela aberta): lê o usuário de novo
  useEffect(() => {
    const on = () => api('/auth/me').then((r) => setUser(r.usuario)).catch(() => {});
    window.addEventListener('sv-trocar-senha', on);
    return () => window.removeEventListener('sv-trocar-senha', on);
  }, []);
  // perfil alterado pelo administrador: o menu se ajusta sem novo login
  useEffect(() => {
    if (!user) return undefined;
    const t = setInterval(() => api('/auth/me').then((r) => setUser((u) => (JSON.stringify(u) === JSON.stringify(r.usuario) ? u : r.usuario))).catch(() => {}), 60000);
    return () => clearInterval(t);
  }, [!!user]); // eslint-disable-line react-hooks/exhaustive-deps

  // perfil de acesso: pode('registros') / pode('triagem_lotes', 'agir') — regras em docs/TRIAGEM.md, "Perfis e menu"
  const pode = useCallback((chave, nivel = 'ver') => {
    if (!user) return false;
    if (user.admin) return true;
    const v = user.permissoes?.[chave];
    return !!v && (nivel === 'ver' || v === 'agir');
  }, [user]);
  // barra da fila da triagem (contadores do menu, regras): atualizada pelo WebSocket
  const [triagem, setTriagem] = useState(null);
  const lerTriagem = useCallback(() => api('/triagem/barra').then(setTriagem).catch(() => {}), []);
  const logado = liberado;
  useEffect(() => {
    if (!logado) return undefined;
    lerTriagem();
    const on = (e) => { if (e.detail?.barra) setTriagem(e.detail.barra); };
    bus.addEventListener('triagem', on);
    const t = setInterval(lerTriagem, 30000);
    return () => { bus.removeEventListener('triagem', on); clearInterval(t); };
  }, [logado, lerTriagem]);
  const ctx = useMemo(() => ({ user, setUser, toast, mode, setMode, pode, triagem, lerTriagem }), [user, toast, mode, pode, triagem, lerTriagem]);
  if (checking) return null;
  return (
    <Ctx.Provider value={ctx}>
      {user ? (user.trocar_senha ? <TrocarSenhaTela /> : <Shell />) : <Login />}
      <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind || ''}`}>{t.msg}</div>)}</div>
    </Ctx.Provider>
  );
}

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  return <div className="clock">{now.toLocaleString('pt-BR').replace(',', '')}</div>;
}

/** Itens do menu: o perfil decide quais aparecem (server/src/permissoes.js). */
const MENU = [
  { grupo: 'Monitoramento', itens: [
    { to: '/dashboard', icon: 'chart', nome: 'Dashboard', p: 'dashboard' },
    { to: '/ao-vivo', icon: 'live', nome: 'Vídeo Ao Vivo', p: 'ao_vivo' },
    { to: '/gravacoes', icon: 'film', nome: 'Gravações', p: 'gravacoes' },
    { to: '/registros', icon: 'records', nome: 'Registros', p: 'registros' },
    { to: '/veiculo', icon: 'plate', nome: 'Consulta de placa', p: 'veiculo' },
    { to: '/mapa', icon: 'map', nome: 'Mapa', p: 'mapa' },
    { to: '/velocidade-media', icon: 'avgspeed', nome: 'Velocidade Média', p: 'velocidade_media' },
    { to: '/trafego', icon: 'traffic', nome: 'Tráfego (SAT)', p: 'trafego' },
  ] },
  { grupo: 'Triagem', triagem: true, itens: [
    { to: '/triagem', icon: 'chart', nome: 'Painel da triagem', p: 'triagem_painel', fim: true },
    { to: '/triagem/ao-vivo', icon: 'inbox', nome: 'Triagem ao vivo', p: 'triagem_aovivo', n: (b) => b.fila + b.analise },
    { to: '/triagem/revisao', icon: 'check2', nome: 'Revisão', p: 'triagem_revisao', n: (b) => b.validado + b.revisao, so2: true },
    { to: '/triagem/passivo', icon: 'stack', nome: 'Passivo', p: 'triagem_passivo', n: (b) => b.pendente + b.analise_passivo, alerta: (b) => b.alertas.a3 + b.alertas.vencidos > 0 },
    { to: '/triagem/lotes', icon: 'box', nome: 'Lotes', p: 'triagem_lotes', n: (b) => b.lotes_abertos },
    { to: '/triagem/regras', icon: 'gear', nome: 'Regras e motivos', p: 'triagem_regras', sempre: true },
  ] },
  { grupo: 'Dispositivos', itens: [
    { to: '/cameras', icon: 'camera', nome: 'Câmeras', p: 'cameras' },
    { to: '/analiticos', icon: 'ai', nome: 'Analíticos de IA', p: 'analiticos' },
  ] },
  { grupo: 'Sistema', itens: [
    { to: '/diagnostico', icon: 'pulse', nome: 'Diagnóstico', p: 'diagnostico' },
    { to: '/telemetria', icon: 'chart', nome: 'Telemetria', p: 'telemetria' },
    { to: '/log-acesso', icon: 'log', nome: 'Log de Acesso', p: 'log_acesso' },
    { to: '/usuarios', icon: 'users', nome: 'Usuários e perfis', p: 'usuarios' },
    { to: '/integracao-prf', icon: 'plug', nome: 'Integração PRF', p: 'integracao_prf', nivel: 'agir' },
    { to: '/configuracoes', icon: 'gear', nome: 'Configurações', p: 'configuracoes', nivel: 'agir' },
    { to: '/backup', icon: 'disk', nome: 'Armazenamento e backup', p: 'configuracoes', nivel: 'agir' },
    { to: '/sugestoes', icon: 'bulb', nome: 'Sugestões e melhorias', p: 'sugestoes', nx: (x) => x.sugNovas },
  ] },
];

/** Itens do menu visíveis para o perfil (a triagem desligada mostra só "Regras e motivos", para religar). */
export function menuVisivel(pode, triagem) {
  return MENU.map((g) => ({
    ...g,
    itens: g.itens.filter((it) => pode(it.p, it.nivel || (it.p === 'triagem_aovivo' || it.p === 'triagem_reabrir' ? 'agir' : 'ver'))
      && (!g.triagem || it.sempre || triagem?.regras?.ativa !== false)
      && (!it.so2 || (triagem?.regras?.etapas ?? 2) >= 2)),
  })).filter((g) => g.itens.length);
}

/** Tela que o perfil não pode abrir. */
function SemAcesso() {
  return <div className="panel empty"><Icon n="lock" style={{ width: 28, height: 28 }} /><p style={{ marginTop: 10 }}>Seu perfil não tem acesso a esta tela.</p><small className="muted">Peça ao administrador ou ao supervisor para ajustar o seu perfil.</small></div>;
}
const Prot = ({ p, nivel = 'ver', children }) => { const { pode } = useApp(); return pode(p, nivel) ? children : <SemAcesso />; };

function Shell() {
  const { user, setUser, mode, setMode, pode, triagem } = useApp();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sv_side') === '1');
  const [menu, setMenu] = useState(false);
  const [cams, setCams] = useState({ total: 0, online: 0 });
  const nav = useNavigate();

  useEffect(() => { localStorage.setItem('sv_side', collapsed ? '1' : '0'); }, [collapsed]);
  const loc = useLocation();
  // sugestões e melhorias: botão no topo (todos) e contador de novas no menu (quem cuida do canal)
  const [sug, setSug] = useState({ nao_vistas: 0, novas: null });
  const [sugAberto, setSugAberto] = useState(null); // 'enviar' | 'minhas'
  const [senhaAberta, setSenhaAberta] = useState(false);
  useEffect(() => {
    const ler = () => api('/sugestoes/resumo').then(setSug).catch(() => {});
    ler();
    let t = null;
    const on = () => { clearTimeout(t); t = setTimeout(ler, 800); };
    bus.addEventListener('sugestoes', on);
    const iv = setInterval(ler, 120000);
    return () => { bus.removeEventListener('sugestoes', on); clearTimeout(t); clearInterval(iv); };
  }, []);
  const visiveis = menuVisivel(pode, triagem);
  const telas = visiveis.flatMap((g) => g.itens.map((it) => it.nome)).filter((n) => n !== 'Sugestões e melhorias');
  const telaAtual = visiveis.flatMap((g) => g.itens).filter((it) => loc.pathname === it.to || loc.pathname.startsWith(`${it.to}/`)).sort((a, b) => b.to.length - a.to.length)[0]?.nome;
  useEffect(() => { wsPagina(loc.pathname); }, [loc.pathname]);
  useEffect(() => {
    const load = () => Promise.all([api('/cameras'), api('/cameras/status')]).then(([list, st]) => {
      const ativos = list.filter((c) => c.ativo);
      setCams({ total: ativos.length, online: ativos.filter((c) => ['online', 'aguardando push', 'aguardando envio', 'sem envios recentes', 'captura pausada', 'eventos desligados'].includes(st[c.id]?.estado)).length });
    }).catch(() => {});
    load();
    const on = () => load();
    bus.addEventListener('camera_status', on);
    const t = setInterval(load, 30000);
    return () => { bus.removeEventListener('camera_status', on); clearInterval(t); };
  }, []);

  const sair = async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* ok */ }
    setToken(null);
    setUser(null);
  };
  const off = cams.total - cams.online;

  return (
    <div className={`app ${collapsed ? 'collapsed' : ''}`}>
      <header className="top">
        <div className="brand" role="button" tabIndex={0} title="Recolher / expandir menu" onClick={() => setCollapsed(!collapsed)}>
          <img src={logoWhite} alt="Pumatronix" />
        </div>
        <div className="tb-title">Segurança Viária</div>
        <span className="tb-sep" />
        <div className="tb-item"><span className="k">Câmeras</span><span className="v">{cams.online} de {cams.total} online</span>{off > 0 && <span className="tb-warn">· {off} offline</span>}</div>
        <Presenca admin={pode('usuarios')} podeEncerrar={pode('usuarios', 'agir')} />
        <div className="tb-spacer" />
        <div className={`tb-st hide-md ${off ? 'bad' : ''}`}><i />{off ? 'Atenção: câmera sem conexão' : 'Operação normal'}</div>
        <span className="tb-sep hide-md" />
        <Clock />
        <span className="tb-sep" />
        <button className="tb-sug" onClick={() => setSugAberto(sug.nao_vistas ? 'minhas' : 'enviar')} title={sug.nao_vistas ? `${sug.nao_vistas} sugestão(ões) sua(s) com novidade` : 'Mandar uma sugestão, melhoria ou problema para a equipe'}>
          <Icon n="bulb" /><span>Sugestões</span>{sug.nao_vistas > 0 && <em>{sug.nao_vistas}</em>}</button>
        <button className="tb-btn" title={mode === 'night' ? 'Modo dia' : 'Modo noite'} onClick={() => setMode(mode === 'night' ? 'day' : 'night')}><Icon n={mode === 'night' ? 'sun' : 'moon'} /></button>
        <button className="tb-user" onClick={() => setMenu(!menu)}><Icon n="user" />{user.usuario}<Icon n="down" style={{ width: 12, height: 12 }} /></button>
        {menu && (
          <div className="umenu" onMouseLeave={() => setMenu(false)}>
            <div className="who"><b>{user.nome}</b><small>{user.perfil_nome || (user.admin ? 'Administrador' : 'Operador')}</small></div>
            <button onClick={() => { setMenu(false); setSenhaAberta(true); }}><Icon n="lock" />Trocar senha</button>
            <button onClick={() => { setMenu(false); nav('/log-acesso'); }}><Icon n="log" />Log de acesso</button>
            <button onClick={() => { setMenu(false); setSugAberto('enviar'); }}><Icon n="bulb" />Enviar sugestão</button>
            <button onClick={() => { setMenu(false); setSugAberto('minhas'); }}><Icon n="history" />Minhas sugestões{sug.nao_vistas > 0 && <em className="sug-n">{sug.nao_vistas}</em>}</button>
            <button onClick={sair}><Icon n="out" />Sair</button>
          </div>
        )}
      </header>
      <nav className="side">
        {visiveis.map((g) => (
          <div key={g.grupo} className={g.triagem ? 'side-g tri' : 'side-g'}>
            <h6>{g.grupo}</h6>
            {g.itens.map((it) => {
              const n = it.nx ? it.nx({ sugNovas: sug.novas || 0 }) : triagem && it.n ? it.n(triagem) : 0;
              const al = triagem && it.alerta ? it.alerta(triagem) : false;
              return (
                <NavLink key={it.to} to={it.to} end={it.fim}><Icon n={it.icon} /><span>{it.nome}</span>
                  {n > 0 && <em className={`side-n ${al ? 'bad' : ''}`} title={al ? 'Há registros perto do prazo ou vencidos' : undefined}>{n > 999 ? `${(n / 1000).toFixed(1).replace('.', ',')} mil` : n}</em>}
                </NavLink>
              );
            })}
          </div>
        ))}
        <DiscoLateral />
      </nav>
      <main>
        <Routes>
          <Route path="/ao-vivo" element={<Prot p="ao_vivo"><AoVivo /></Prot>} />
          <Route path="/registros" element={<Prot p="registros"><Registros /></Prot>} />
          <Route path="/gravacoes" element={<Prot p="gravacoes"><Gravacoes /></Prot>} />
          <Route path="/dashboard" element={<Prot p="dashboard"><Suspense fallback={<div className="empty">Carregando…</div>}><Dashboard /></Suspense></Prot>} />
          <Route path="/mapa" element={<Prot p="mapa"><Suspense fallback={<div className="empty">Carregando mapa…</div>}><Mapa /></Suspense></Prot>} />
          <Route path="/velocidade-media" element={<Prot p="velocidade_media"><Suspense fallback={<div className="empty">Carregando…</div>}><VelocidadeMedia /></Suspense></Prot>} />
          <Route path="/trafego" element={<Prot p="trafego"><Suspense fallback={<div className="empty">Carregando…</div>}><Trafego /></Suspense></Prot>} />
          <Route path="/veiculo" element={<Prot p="veiculo"><Suspense fallback={<div className="empty">Carregando…</div>}><Veiculo /></Suspense></Prot>} />
          <Route path="/veiculo/:placa" element={<Prot p="veiculo"><Suspense fallback={<div className="empty">Carregando…</div>}><Veiculo /></Suspense></Prot>} />
          <Route path="/triagem" element={<Prot p="triagem_painel"><TriagemPainel /></Prot>} />
          <Route path="/triagem/ao-vivo" element={<Prot p="triagem_aovivo" nivel="agir"><TriagemAoVivo /></Prot>} />
          <Route path="/triagem/revisao" element={<Prot p="triagem_revisao"><TriagemRevisao /></Prot>} />
          <Route path="/triagem/passivo" element={<Prot p="triagem_passivo"><TriagemPassivo /></Prot>} />
          <Route path="/triagem/lotes" element={<Prot p="triagem_lotes"><TriagemLotes /></Prot>} />
          <Route path="/triagem/regras" element={<Prot p="triagem_regras"><TriagemRegras /></Prot>} />
          <Route path="/cameras" element={<Prot p="cameras"><Cameras /></Prot>} />
          <Route path="/analiticos" element={<Prot p="analiticos"><Analiticos /></Prot>} />
          <Route path="/diagnostico" element={<Prot p="diagnostico"><Diagnostico /></Prot>} />
          <Route path="/log-acesso" element={<Prot p="log_acesso"><LogAcesso /></Prot>} />
          <Route path="/usuarios" element={<Prot p="usuarios"><Usuarios /></Prot>} />
          <Route path="/integracao-prf" element={<Prot p="integracao_prf" nivel="agir"><IntegracaoPRF /></Prot>} />
          <Route path="/configuracoes" element={<Prot p="configuracoes" nivel="agir"><Configuracoes /></Prot>} />
          <Route path="/backup" element={<Prot p="configuracoes" nivel="agir"><Suspense fallback={<div className="empty">Carregando…</div>}><Backup /></Suspense></Prot>} />
          <Route path="/sugestoes" element={<Prot p="sugestoes"><Sugestoes /></Prot>} />
          <Route path="/telemetria" element={<Prot p="telemetria"><Suspense fallback={<div className="empty">Carregando…</div>}><Telemetria /></Suspense></Prot>} />
          <Route path="*" element={<Navigate to={menuVisivel(pode, triagem)[0]?.itens[0]?.to || '/log-acesso'} replace />} />
        </Routes>
      </main>
      {senhaAberta && <TrocarSenhaDialog onClose={() => setSenhaAberta(false)} />}
      {sugAberto && <SugestaoDialog aba={sugAberto} telas={telas} telaAtual={telaAtual} naoVistas={sug.nao_vistas} onVisto={() => setSug((x) => ({ ...x, nao_vistas: 0 }))} onClose={() => setSugAberto(null)} />}
    </div>
  );
}

/** Espaço em disco do servidor no rodapé da barra lateral: quanto o sistema ocupa e quanto sobra. */
function DiscoLateral() {
  const { pode } = useApp();
  const [d, setD] = useState(null);
  const [aberto, setAberto] = useState(() => localStorage.getItem('sv_disco') === '1');
  const nav = useNavigate();
  useEffect(() => { localStorage.setItem('sv_disco', aberto ? '1' : '0'); }, [aberto]);
  useEffect(() => {
    let vivo = true;
    const ler = () => api('/disco').then((r) => vivo && setD(r)).catch(() => {});
    ler();
    const t = setInterval(ler, 60000);
    const on = (e) => { if (e.detail?.gravacao?.status !== 'gravando') ler(); }; // concluída, com erro ou excluída
    bus.addEventListener('gravacao', on);
    return () => { vivo = false; clearInterval(t); bus.removeEventListener('gravacao', on); };
  }, []);
  if (!d) return null;
  const s = d.sistema || {};
  const partes = [
    { k: 'grav', nome: 'Gravações', v: s.gravacoes },
    { k: 'clip', nome: 'Clipes das infrações', v: s.clipes },
    { k: 'img', nome: 'Fotos dos registros', v: s.imagens },
    { k: 'db', nome: 'Banco de dados', v: s.banco },
  ];
  const doSistema = partes.reduce((a, p) => a + (p.v || 0), 0) + (s.logs || 0);
  const outros = Math.max(0, d.usado - doSistema);
  const pct = (v) => `${Math.max(0, Math.min(100, (v / d.total) * 100))}%`;
  const usoPct = Math.round((d.usado / d.total) * 100);
  const nivel = d.livre < d.min_livre || usoPct >= 80 ? 'bad' : usoPct >= 70 ? 'warn' : 'ok'; // 70% avisa, 80% alerta (Armazenamento e backup)
  const dica = `Disco do servidor: ${fmtBytes(d.usado)} usados de ${fmtBytes(d.total)} (${usoPct}%) · ${fmtBytes(d.livre)} livres\n`
    + partes.map((p) => `${p.nome}: ${fmtBytes(p.v)}`).join('\n') + `\nOutros (sistema operacional e demais arquivos): ${fmtBytes(outros)}`;
  return (
    <div className={`disco disco-${nivel} ${aberto ? 'aberto' : ''}`}>
      <button type="button" className="disco-h" title={dica} onClick={() => setAberto(!aberto)} aria-expanded={aberto}>
        <Icon n="disk" /><span>Armazenamento</span><b>{usoPct}%</b><span className="disco-seta"><Icon n="down" /></span>
      </button>
      <div className="disco-bar" title={dica} onClick={() => setAberto(!aberto)}>
        {partes.map((p) => <i key={p.k} className={`dk-${p.k}`} style={{ width: pct(p.v || 0) }} />)}
        <i className="dk-out" style={{ width: pct(outros) }} />
      </div>
      {aberto && (
        <div className="disco-det">
          <div className="disco-txt"><b>{fmtBytes(d.livre)}</b> livres de {fmtBytes(d.total)}</div>
          <ul className="disco-leg">
            {partes.map((p) => <li key={p.k}><i className={`dk-${p.k}`} />{p.nome}<span>{p.v == null ? 'calculando…' : fmtBytes(p.v)}</span></li>)}
            <li><i className="dk-out" />Outros<span>{fmtBytes(outros)}</span></li>
          </ul>
          <button type="button" className="disco-lk" onClick={() => nav(pode('configuracoes', 'agir') ? '/backup' : '/gravacoes')}>{pode('configuracoes', 'agir') ? 'Armazenamento e backup' : 'Ver gravações'}</button>
        </div>
      )}
      {nivel !== 'ok' && <div className="disco-alerta">{usoPct >= 80 ? 'Disco acima de 80%' : 'Disco acima de 70%'}: faça o backup dos meses antigos{pode('configuracoes', 'agir') ? <> em <a onClick={() => nav('/backup')}>Armazenamento e backup</a></> : ''}</div>}
    </div>
  );
}

const TELAS = {
  '/dashboard': 'Dashboard', '/ao-vivo': 'Vídeo Ao Vivo', '/gravacoes': 'Gravações', '/registros': 'Registros', '/veiculo': 'Consulta de placa', '/mapa': 'Mapa',
  '/velocidade-media': 'Velocidade Média', '/trafego': 'Tráfego', '/cameras': 'Câmeras', '/analiticos': 'Analíticos',
  '/diagnostico': 'Diagnóstico', '/log-acesso': 'Log de Acesso', '/usuarios': 'Usuários', '/integracao-prf': 'Integração PRF', '/configuracoes': 'Configurações', '/backup': 'Armazenamento e backup', '/telemetria': 'Telemetria',
  '/triagem': 'Painel da triagem', '/triagem/ao-vivo': 'Triagem ao vivo', '/triagem/revisao': 'Revisão', '/triagem/passivo': 'Passivo', '/triagem/lotes': 'Lotes', '/triagem/regras': 'Regras e motivos',
};
const mbps = (b) => (b == null ? '—' : `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0).replace('.', ',')} Mbps`);
const haQuanto = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'agora' : m < 60 ? `há ${m} min` : `há ${Math.floor(m / 60)} h ${m % 60} min`; };

/** Selo no topo com quantos usuários estão com o sistema aberto; ao clicar, a carga do servidor e (admin) quem são. */
function Presenca({ admin, podeEncerrar }) {
  const [p, setP] = useState(null);
  const [aberto, setAberto] = useState(false);
  useEffect(() => {
    let vivo = true;
    const ler = () => api('/presenca').then((r) => vivo && setP(r)).catch(() => {});
    ler();
    const t = setInterval(ler, aberto ? 5000 : 15000);
    bus.addEventListener('presenca', ler);
    return () => { vivo = false; clearInterval(t); bus.removeEventListener('presenca', ler); };
  }, [aberto]);
  const { toast, user: eu } = useApp();
  const meu = eu?.usuario;
  const encerrar = async (u) => {
    if (!window.confirm(`Encerrar a sessão de ${u.nome || u.usuario}? A tela dele volta para o login.`)) return;
    try { for (const sid of u.sids) await api(`/auth/sessoes/${sid}/encerrar`, { method: 'POST' }); toast(`Sessão de ${u.usuario} encerrada.`); } catch (e) { toast(e.message, 'bad'); }
  };
  if (!p) return null;
  const s = p.servidor || {};
  const cor = (v, w, b) => (v == null ? '' : v >= b ? 'bad' : v >= w ? 'warn' : 'ok');
  return (
    <>
      <span className="tb-sep hide-sm" />
      <div className="pres-wrap hide-sm">
      <button className={`tb-pres ${p.nivel}`} onClick={() => setAberto(!aberto)}
        title={p.nivel === 'ok' ? 'Usuários com o sistema aberto agora' : `Atenção: ${p.motivos.join(', ')}`}>
        <Icon n="users" /><b>{p.usuarios}</b> online{p.nivel !== 'ok' && <em>{p.nivel === 'bad' ? 'servidor sobrecarregado' : 'servidor carregado'}</em>}
      </button>
      {aberto && (
        <div className="pres-pop" onMouseLeave={() => setAberto(false)}>
          <div className="pres-h"><b>Uso do sistema agora</b><small>atualiza a cada 5 s</small></div>
          {p.nivel !== 'ok' && <div className={`pres-alerta ${p.nivel}`}>Atenção: {p.motivos.join(' · ')}. O sistema pode ficar lento.</div>}
          <div className="pres-grid">
            <div><small>Usuários online</small><b>{p.usuarios}</b><span>{p.abas} {p.abas === 1 ? 'tela aberta' : 'telas abertas'}</span></div>
            <div><small>Vendo vídeo ao vivo</small><b>{p.vendo_video ?? '—'}</b><span>{p.gravando ? `${p.gravando} gravando` : 'nenhuma gravação'}</span></div>
            <div className={cor(s.cpu, 70, 90)}><small>Processador</small><b>{s.cpu ?? '—'}%</b><span>{s.nucleos} núcleos · carga {String(s.carga_1m).replace('.', ',')}</span><i style={{ width: `${s.cpu || 0}%` }} /></div>
            <div className={cor(s.mem, 85, 92)}><small>Memória</small><b>{s.mem ?? '—'}%</b><span>de {Math.round(s.mem_total / 1073741824)} GB</span><i style={{ width: `${s.mem || 0}%` }} /></div>
            <div className={cor(s.rede_uso, 70, 90)}><small>Rede · saindo</small><b>{mbps(s.rede_tx)}</b><span>pico 5 min {mbps(s.pico_tx)}{s.rede_limite_mbps ? ` · link ${s.rede_limite_mbps} Mbps` : ''}</span>{s.rede_uso != null && <i style={{ width: `${Math.min(100, s.rede_uso)}%` }} />}</div>
            <div><small>Rede · chegando</small><b>{mbps(s.rede_rx)}</b><span>pico 5 min {mbps(s.pico_rx)}</span></div>
          </div>
          {admin && p.lista && (
            <>
              <div className="pres-sub">Quem está online</div>
              <div className="pres-lista">
                {!p.lista.length && <div className="muted">Ninguém.</div>}
                {p.lista.map((u) => (
                  <div key={u.usuario} className="pres-u">
                    <div><b>{u.nome || u.usuario}</b><small>{u.usuario}{u.perfil ? ` · ${u.perfil}` : ''} · {u.ips.join(', ')}</small></div>
                    <div className="pres-u-r"><span>{u.paginas.map((x) => TELAS[x] || x).join(', ') || '—'}</span><small>{haQuanto(u.desde)}{u.abas > 1 ? ` · ${u.abas} telas` : ''}</small></div>
                    {podeEncerrar && u.sids?.length > 0 && u.usuario !== meu && <button className="btn sm pres-enc" title="Encerra a sessão: a tela dele volta para o login" onClick={() => encerrar(u)}><Icon n="out" />Encerrar</button>}
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="pres-nota">Online = sistema aberto no navegador. Cada pessoa vendo vídeo ao vivo consome banda de saída do servidor; a câmera envia uma vez só.</div>
        </div>
      )}
      </div>
    </>
  );
}
