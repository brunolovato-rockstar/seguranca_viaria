// Acesso à API do Node. O token fica no navegador (localStorage ou sessionStorage).
const KEY = 'sv_token';

export function getToken() {
  return localStorage.getItem(KEY) || sessionStorage.getItem(KEY);
}
export function setToken(t, manter) {
  localStorage.removeItem(KEY);
  sessionStorage.removeItem(KEY);
  if (t) (manter ? localStorage : sessionStorage).setItem(KEY, t);
}

export async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(getToken() ? { Authorization: 'Bearer ' + getToken() } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
  if (r.status === 401 && path !== '/auth/login') {
    // sessão encerrada (administrador, outro login, saída): a tela de login mostra o motivo
    if (data?.codigo === 'sessao_encerrada') sessionStorage.setItem('sv_saida', data.erro);
    setToken(null);
    window.dispatchEvent(new Event('sv-logout'));
  }
  if (r.status === 403 && data?.codigo === 'trocar_senha') window.dispatchEvent(new Event('sv-trocar-senha'));
  if (!r.ok) throw Object.assign(new Error(data?.erro || `Erro ${r.status}`), { status: r.status, dados: data });
  return data;
}

/** Baixa um arquivo da API (com o token no cabeçalho) e devolve o nome salvo. */
export async function baixar(path) {
  const r = await fetch('/api' + path, { headers: getToken() ? { Authorization: 'Bearer ' + getToken() } : {} });
  if (!r.ok) { const j = await r.json().catch(() => null); throw new Error(j?.erro || `Erro ${r.status}`); }
  const nome = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '')?.[1] || 'arquivo';
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return nome;
}

/** URL de mídia com token (para <img>, que não manda cabeçalho). */
export const media = (url) => (url ? `${url}${url.includes('?') ? '&' : '?'}token=${getToken()}` : '');

/** WebSocket com reconexão. Chama onMsg({type,...}). */
// Tela atual do usuário, enviada pelo WebSocket para a lista de "quem está online"
let wsAtual = null;
let ultimaPagina = null;
export function wsPagina(path) {
  ultimaPagina = path;
  if (wsAtual?.readyState === 1) wsAtual.send(JSON.stringify({ type: 'pagina', path }));
}

export function connectWs(onMsg) {
  let ws;
  let stop = false;
  let timer;
  const open = () => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws?token=${getToken()}`);
    ws.onopen = () => { wsAtual = ws; if (ultimaPagina) ws.send(JSON.stringify({ type: 'pagina', path: ultimaPagina })); };
    ws.onmessage = (m) => { try { onMsg(JSON.parse(m.data)); } catch { /* ignora */ } };
    ws.onclose = () => { if (!stop) timer = setTimeout(open, 3000); };
  };
  open();
  return () => { stop = true; clearTimeout(timer); ws?.close(); };
}
