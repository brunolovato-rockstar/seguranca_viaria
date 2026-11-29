import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { AN_ICON, Head, Icon, ago, copiarTexto, groupOf } from '../ui.jsx';

const FINS = [
  { k: 'interior', n: 'Interior do veículo', ans: ['cinto', 'passageiro', 'celular', 'fumar', 'anpr'] },
  { k: 'moto', n: 'Motocicletas', ans: ['capacete', 'sobrecarga', 'anpr'] },
  { k: 'via', n: 'Panorâmica da via', ans: ['contramao', 'faixa', 'estacionamento', 'naomotor', 'congest', 'devagar', 'velocidade'] },
  { k: 'ocr', n: 'Leitura de placa', ans: ['anpr', 'velocidade'] },
  { k: 'custom', n: 'Personalizada', ans: null },
];
const finName = (k, acesso) => (acesso === 'itscam_sat' ? 'Análise de tráfego (SAT)' : FINS.find((f) => f.k === k)?.n || 'Personalizada');
const ESTADO = { online: 'st-ok', conectando: 'st-warn', erro: 'st-bad', 'aguardando envio': 'st-warn', 'sem envios recentes': 'st-warn' };
const NOVA = { nome: '', url_base: 'http://localhost:63519', usuario: 'admin', senha: '', acesso: 'http_api', modo_eventos: 'attachFileProc', canal: 1, faixas: 2, finalidade: 'custom', analiticos: [], rodovia: 'BR-376', km: '', pista: '', latitude: '', longitude: '', ativo: 1 };

export default function Cameras() {
  const { user } = useApp();
  const [list, setList] = useState([]);
  const [status, setStatus] = useState({});
  const [ans, setAns] = useState([]);
  const [form, setForm] = useState(null);
  const load = () => Promise.all([api('/cameras'), api('/cameras/status')]).then(([l, s]) => { setList(l); setStatus(s); });
  useEffect(() => {
    load();
    api('/analiticos').then(setAns);
    const on = (e) => setStatus((s) => ({ ...s, [e.detail.camera_id]: e.detail.status }));
    bus.addEventListener('camera_status', on);
    return () => bus.removeEventListener('camera_status', on);
  }, []);
  const admin = user.perfil === 'admin';

  return (
    <>
      <Head crumb="Dispositivos" title="Câmeras">{admin && <button className="btn pri" onClick={() => setForm({ ...NOVA })}><Icon n="plus" />Adicionar câmera</button>}</Head>
      <div className="panel tablewrap">
        <table>
          <thead><tr><th>ID</th><th>Nome / finalidade</th><th>Endereço</th><th>Acesso</th><th>Equipamento</th><th>Analíticos</th><th>Eventos</th><th /></tr></thead>
          <tbody>
            {!list.length && <tr><td colSpan={8} className="empty">Nenhuma câmera.</td></tr>}
            {list.map((c) => {
              const s = status[c.id] || {};
              return (
                <tr key={c.id}>
                  <td className="mono">{c.codigo}</td>
                  <td>{c.nome}<br /><small className="muted">{finName(c.finalidade, c.acesso)}</small></td>
                  <td className="mono" style={{ fontSize: 12.5 }}>{c.acesso === 'itscam_rest' || c.acesso === 'itscam_sat'
                    ? <>recebe em /itscam/{(c.chave_envio || '').slice(0, 6)}…<br /><small className="muted">a câmera envia</small></>
                    : <>{c.url_base}<br /><small className="muted">{c.usuario}{c.tem_senha ? ' · senha salva' : ' · sem senha'}</small></>}</td>
                  <td><span className="badge st-mute">{c.acesso === 'itscam_sat' ? 'ITSCAM · SAT' : c.acesso === 'itscam_rest' ? 'ITSCAM · Cliente REST' : c.acesso === 'http_api' ? (c.modo_eventos === 'desligado' ? 'Servidor conecta · só ao vivo' : 'Servidor conecta') : c.acesso === 'itsapi_push' ? 'Câmera envia (push)' : 'SDK'}</span></td>
                  <td>{c.modelo || '—'}<br /><small className="muted mono">{c.serial || ''}</small></td>
                  <td style={{ whiteSpace: 'normal' }}>{c.acesso === 'itscam_sat' ? <span className="anb an-veic"><Icon n="traffic" />{c.faixas} faixa{c.faixas > 1 ? 's' : ''}{c.limite_kmh ? ` · limite ${c.limite_kmh}` : ''}</span> : <div className="chips">{c.analiticos.length ? c.analiticos.map((k) => { const a = ans.find((x) => x.chave === k); const g = groupOf(a?.grupo); return <span key={k} className="anb" style={{ color: g.c, background: g.bg }}><Icon n={AN_ICON[k]} />{a?.nome || k}</span>; }) : <small className="muted">Todos os recebidos</small>}</div>}</td>
                  <td><span className={`badge ${ESTADO[s.estado] || 'st-mute'}`}>{s.estado || '—'}</span><br /><small className="muted">{s.ultimoEvento ? `último ${ago(s.ultimoEvento)}` : s.erro || ''}</small></td>
                  <td>{admin && <button className="btn sm" onClick={() => setForm({ ...NOVA, ...c, senha: '', km: c.km ?? '', latitude: c.latitude ?? '', longitude: c.longitude ?? '' })}>Editar</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {form && <CameraForm init={form} ans={ans} onClose={() => setForm(null)} onSaved={() => { setForm(null); load(); }} />}
    </>
  );
}

function CameraForm({ init, ans, onClose, onSaved }) {
  const { toast } = useApp();
  const [c, setC] = useState(init);
  const [teste, setTeste] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setC({ ...c, [k]: e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value });
  const setFin = (k) => { const f = FINS.find((x) => x.k === k); setC({ ...c, finalidade: k, analiticos: f.ans ? [...f.ans] : c.analiticos }); };
  const toggleAn = (k) => {
    const list = c.analiticos.includes(k) ? c.analiticos.filter((x) => x !== k) : [...c.analiticos, k];
    const cur = [...list].sort().join();
    const m = FINS.find((f) => f.ans && [...f.ans].sort().join() === cur);
    setC({ ...c, analiticos: list, finalidade: m ? m.k : 'custom' });
  };

  const testar = async () => {
    setTeste({ estado: 'testando' });
    try {
      const r = await api('/cameras/testar', { method: 'POST', body: { id: c.id, url_base: c.url_base, usuario: c.usuario, senha: c.senha, canal: c.canal } });
      setTeste({ estado: 'ok', info: r.info });
    } catch (e) { setTeste({ estado: 'erro', erro: e.message }); }
  };
  const itscam = c.acesso === 'itscam_rest' || c.acesso === 'itscam_sat';
  const sat = c.acesso === 'itscam_sat';
  const salvar = async () => {
    if (!c.nome || (!itscam && !c.url_base)) { toast(itscam ? 'Informe o nome.' : 'Informe nome e URL.', 'bad'); return; }
    setBusy(true);
    try {
      const body = sat ? { ...c, finalidade: 'via', analiticos: [] } : itscam ? { ...c, finalidade: 'ocr', analiticos: c.analiticos.length ? c.analiticos : ['anpr'] } : c;
      const r = await api(c.id ? `/cameras/${c.id}` : '/cameras', { method: c.id ? 'PUT' : 'POST', body });
      if (itscam && (!c.id || c.nova_chave)) { // mostra a URL para configurar na câmera antes de fechar
        setC({ ...c, id: c.id || r.id, codigo: c.codigo || r.codigo, chave_envio: r.chave_envio, nova_chave: false });
        toast(c.id ? 'Nova chave gerada. Atualize a URL na câmera.' : 'Câmera cadastrada. Agora configure a ITSCAM com a URL abaixo.');
        return;
      }
      toast(c.id ? 'Câmera atualizada.' + (itscam ? '' : ' Reconectando eventos…') : 'Câmera cadastrada. Conectando…');
      onSaved();
    } catch (e) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  const remover = async () => {
    if (!window.confirm(`Remover ${c.codigo}? Os registros continuam no banco.`)) return;
    await api(`/cameras/${c.id}`, { method: 'DELETE' });
    onSaved();
  };

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mwrap sm"><div className="modal">
        <div className="panel-h">{c.id ? `Editar câmera · ${c.codigo}` : 'Adicionar câmera'}<span className="r"><button className="btn icon" onClick={onClose}>✕</button></span></div>
        <div className="form">
          <div className="f full"><label>Tipo de câmera</label>
            <div className="tipo-cam">
              <button type="button" className={!itscam ? 'on' : ''} disabled={!!c.id && itscam} onClick={() => setC({ ...c, acesso: itscam ? 'http_api' : c.acesso })}>
                <Icon n="camera" /><span><b>Câmera de infrações</b><small>Analíticos na própria câmera · o servidor conecta nela</small></span></button>
              <button type="button" className={c.acesso === 'itscam_rest' ? 'on' : ''} disabled={!!c.id && c.acesso !== 'itscam_rest'} onClick={() => setC({ ...c, acesso: 'itscam_rest', finalidade: 'ocr', analiticos: ['anpr'] })}>
                <Icon n="plate" /><span><b>Pumatronix ITSCAM · LPR</b><small>Leitura de placas · a câmera envia (Cliente REST API)</small></span></button>
              <button type="button" className={c.acesso === 'itscam_sat' ? 'on' : ''} disabled={!!c.id && c.acesso !== 'itscam_sat'} onClick={() => setC({ ...c, acesso: 'itscam_sat', finalidade: 'via', analiticos: [], limite_kmh: c.limite_kmh ?? 80, zona_m: c.zona_m ?? 4.5 })}>
                <Icon n="traffic" /><span><b>Pumatronix ITSCAM · SAT</b><small>Análise de tráfego · estatística por veículo, sem placa</small></span></button>
            </div>
          </div>
          <div className="f full"><label>Nome / local</label><input value={c.nome} onChange={set('nome')} placeholder="km 611 · Pista Norte" /></div>
          {sat && <>
            <div className="f"><label>Nº de faixas</label><input type="number" min="1" max="8" value={c.faixas} onChange={set('faixas')} /><span className="hint">faixa 1 = a mais à direita no sentido do tráfego</span></div>
            <div className="f"><label>Sentido</label><select value={c.pista || ''} onChange={set('pista')}><option value="">—</option><option value="N">Norte</option><option value="S">Sul</option><option value="L">Leste</option><option value="O">Oeste</option></select></div>
            <div className="f"><label>Limite da via no ponto (km/h)</label><input className="mono" type="number" value={c.limite_kmh ?? ''} onChange={set('limite_kmh')} placeholder="80" /><span className="hint">para o % acima do limite</span></div>
            <div className="f"><label>Zona de detecção (m)</label><input className="mono" type="number" step="0.1" value={c.zona_m ?? ''} onChange={set('zona_m')} placeholder="4.5" /><span className="hint">comprimento do laço virtual · usado na ocupação</span></div>
          </>}
          {itscam ? <ItscamConfig c={c} setC={setC} /> : (<>
          <div className="f full"><label>URL da câmera</label><input className="mono" value={c.url_base} onChange={set('url_base')} placeholder="http://localhost:63519" /><span className="hint">Para o túnel: http://localhost:63519 (porta 80 da câmera). Na rede: http://IP-da-câmera</span></div>
          <div className="f"><label>Usuário</label><input value={c.usuario} onChange={set('usuario')} autoComplete="off" name="cam-usuario" /></div>
          <div className="f"><label>Senha</label><input type="password" value={c.senha} onChange={set('senha')} placeholder={c.id ? '(mantém a atual)' : ''} autoComplete="new-password" name="cam-senha" data-lpignore="true" /></div>
          <div className="f"><label>Acesso aos eventos</label><select value={c.acesso} onChange={set('acesso')}><option value="http_api">O servidor conecta na câmera (API HTTP)</option><option value="itsapi_push">A câmera envia os eventos (push)</option><option value="sdk">SDK (fase futura)</option></select></div>
          <div className="f"><label>Modo do fluxo (API HTTP)</label><select value={c.modo_eventos} onChange={set('modo_eventos')} disabled={c.acesso !== 'http_api'}><option value="attachFileProc">Eventos com imagem (recomendado)</option><option value="eventManager">Eventos em texto + snapshot</option><option value="desligado">Desligado (só ao vivo)</option></select></div>
          <div className="f"><label>Canal</label><input type="number" min="1" value={c.canal} onChange={set('canal')} /></div>
          <div className="f"><label>Nº de faixas</label><input type="number" min="1" value={c.faixas} onChange={set('faixas')} /></div>
          <div className="f full"><label>URL RTSP (vídeo ao vivo)</label><input className="mono" value={c.rtsp_url || ''} onChange={set('rtsp_url')} placeholder="rtsp://localhost:63554/cam/realmonitor?channel=1&subtype=0" /><span className="hint">Sem usuário/senha (o servidor usa os desta câmera). Pelo túnel, aponte para a porta local que leva à 554 da câmera.</span></div>
          {c.acesso === 'itsapi_push' && <div className="f full"><label>ID do equipamento (push)</label><input className="mono" value={c.device_id || ''} onChange={set('device_id')} placeholder="preenchido sozinho no primeiro push" /></div>}
          <div className="testbox" style={{ background: teste?.estado === 'ok' ? 'var(--ok-bg)' : teste?.estado === 'erro' ? 'var(--bad-bg)' : 'var(--panel2)' }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <button className="btn" onClick={testar} disabled={teste?.estado === 'testando'}><Icon n="plug" />{teste?.estado === 'testando' ? 'Testando…' : 'Testar conexão'}</button>
              {teste?.estado === 'ok' && <span style={{ color: 'var(--ok)' }}><b>Conectou</b> · {teste.info.modelo} · série {teste.info.serial} · {teste.info.latencia_ms} ms</span>}
              {teste?.estado === 'erro' && <span style={{ color: 'var(--bad)' }}>{teste.erro}</span>}
              {!teste && <span className="muted">Lê modelo, série e firmware pela API da câmera.</span>}
            </div>
            {teste?.estado === 'ok' && <div className="muted mono" style={{ fontSize: 12, marginTop: 6 }}>Firmware {teste.info.firmware || '—'} · hora da câmera {teste.info.hora_camera || '—'}</div>}
          </div>
          </>)}
          {!itscam && <>
          <div className="sect">Finalidade e analíticos</div>
          <div className="f full"><label>Finalidade (enquadramento)</label><select value={c.finalidade} onChange={(e) => setFin(e.target.value)}>{FINS.map((f) => <option key={f.k} value={f.k}>{f.n}</option>)}</select></div>
          <div className="f full"><div className="angrid">{ans.filter((a) => a.execucao !== 'servidor').map((a) => (
            <label key={a.chave}><input type="checkbox" checked={c.analiticos.includes(a.chave)} onChange={() => toggleAn(a.chave)} /><span style={{ color: groupOf(a.grupo).c, display: 'flex' }}><Icon n={AN_ICON[a.chave]} style={{ width: 15, height: 15 }} /></span>{a.nome}</label>
          ))}</div></div>
          </>}
          <div className="sect">Localização{itscam && <span className="muted" style={{ fontWeight: 400 }}> · necessária para o mapa e a velocidade média</span>}</div>
          <div className="f"><label>Rodovia</label><input value={c.rodovia || ''} onChange={set('rodovia')} /></div>
          <div className="f"><label>km</label><input value={c.km} onChange={set('km')} placeholder="611,2" /></div>
          <div className="f"><label>Latitude</label><input className="mono" value={c.latitude} onChange={set('latitude')} placeholder="-25.80512" /></div>
          <div className="f"><label>Longitude</label><input className="mono" value={c.longitude} onChange={set('longitude')} placeholder="-49.10433" /></div>
          <label className="f full" style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><input type="checkbox" style={{ width: 16, height: 16 }} checked={!!c.ativo} onChange={set('ativo')} />Câmera ativa</label>
        </div>
        <div className="mf">{c.id && <button className="btn" style={{ marginRight: 'auto', color: 'var(--bad)' }} onClick={remover}>Remover</button>}<button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={busy} onClick={salvar}>Salvar</button></div>
      </div></div>
    </div>
  );
}

const CORPO_ITSCAM = `{
    "cameraId": "{{cameraId}}",
    "equipmentId": "{{equipmentId}}",
    "registerId": "{{registerId}}",
    "timestamp": "{{utcYear}}-{{utcMonth}}-{{utcDay}}T{{utcHours}}:{{utcMinutes}}:{{utcSeconds}}.{{utcMilliseconds}}Z",
    "latitude": "{{latitude}}",
    "longitude": "{{longitude}}",
    "recognitionList": {{recognitionList}},
    "imageList": {{imageList}}
}`;

/** Passo a passo para configurar a ITSCAM (Equipamento > Servidores > Cliente REST API). */
// Mesmo preset SAT do ITSCAMPRO + o bloco "sat" inteiro (traz headway/gap do LightTrack v2, quando houver)
const CORPO_SAT = `{
  "id": {{registerId}},
  "cameraSerial": "{{equipmentId}}",
  "vehicles": $jq({{recognitionList}} | map(select(.vehicleInfo.sat)) | unique_by(.vehicleInfo.sat) | map(.vehicleInfo as $v | {lane: (.lane | tonumber), vehicleType: ($v.vehicleType as $t | {unknown: 0, car: 1, motorcycle: 2, truck: 3, bus: 4, pickup: 5, suv: 6, van: 7, tow: 8} | .[$t] // ($t | tonumber) // 0), speed: $v.sat.speed_kmh, length: $v.sat.length_m, vehicleTypeProbability: $v.vehicleTypeProbability, eventTime: $v.sat.event_time, sat: $v.sat}) | sort_by(.eventTime))
}`;

function ItscamConfig({ c, setC }) {
  const sat = c.acesso === 'itscam_sat';
  const { toast } = useApp();
  const host = window.location.host;
  const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(window.location.hostname);
  const caminho = c.chave_envio ? `/itscam/${c.chave_envio}` : null;
  const copiar = (t) => copiarTexto(t).then((ok) => toast(ok ? 'Copiado.' : 'Não consegui copiar: selecione o texto e use Ctrl+C.', ok ? undefined : 'bad'));
  const Linha = ({ k, v, mono, copy }) => (
    <div className="itc-l"><span>{k}</span><b className={mono ? 'mono' : ''}>{v}</b>{copy && <button type="button" className="btn sm" onClick={() => copiar(copy)}>Copiar</button>}</div>
  );
  return (
    <div className="f full itc">
      <div className="itc-h"><Icon n="plate" /><div><b>Configuração na câmera</b><small>Interface da ITSCAM → Equipamento → Servidores → aba <b>Cliente REST API 1</b> (ou 2, se a 1 já estiver em uso)</small></div></div>
      {!caminho ? <p className="muted itc-p">Salve a câmera para gerar a URL de envio.</p> : (
        <>
          <Linha k="Habilitar Cliente REST API" v="Ligado" />
          <Linha k="Método HTTP" v="POST" />
          <Linha k="URL · esquema" v={window.location.protocol === 'https:' ? 'HTTPS' : 'HTTP'} />
          <Linha k="URL · host" v={host} mono copy={host} />
          <Linha k="URL · caminho" v={caminho} mono copy={caminho} />
          <Linha k="Query e Header" v="nenhum" />
          <Linha k="Variante / tipo do corpo" v="Singlepart · JSON" />
          <div className="itc-l alto"><span>Dados do corpo{sat && <><br /><small className="muted">preset SAT + "sat: $v.sat"</small></>}</span><pre className="itc-pre">{sat ? CORPO_SAT : CORPO_ITSCAM}</pre><button type="button" className="btn sm" onClick={() => copiar(sat ? CORPO_SAT : CORPO_ITSCAM)}>Copiar</button></div>
          {!sat && <Linha k="Qualidade / resolução do JPEG" v="85 % · Original (ou 1280 px para economizar rede)" />}
          <Linha k="Timeout · Retentativas" v="10 s · 2" />
          {sat ? <Linha k="Manter conexão ativa" v="Ligado (um veículo por requisição)" /> : <Linha k="Enviar capturas sem placa" v="Desligado" />}
          <Linha k="Persistência" v="Ligado (reenvia o que falhar se a rede cair)" />
          <div className="itc-foot">
            {local && <span className="itc-warn">Você está acessando o sistema por um endereço local. A câmera precisa do endereço público do servidor (ex.: o IP da AWS).</span>}
            <a href={caminho} target="_blank" rel="noreferrer">Testar a URL no navegador</a>
            {c.id && <button type="button" className="btn sm" onClick={() => setC({ ...c, nova_chave: true })} disabled={c.nova_chave}>{c.nova_chave ? 'Nova chave ao salvar' : 'Gerar nova chave'}</button>}
          </div>
          {sat
            ? <p className="muted itc-p">Use a aba <b>Cliente REST API 2</b> se a 1 já envia para o ITSCAMPRO: as duas recebem o mesmo dado. O corpo é o preset SAT com o bloco <span className="mono">sat</span> inteiro: se a câmera mandar headway e gap (LightTrack v2), o sistema usa os dela; senão calcula. Cada veículo aparece em Tráfego (SAT).</p>
            : <p className="muted itc-p">O corpo acima é o modelo padrão da câmera. A série (MAC) é preenchida sozinha no primeiro envio. Cada placa lida vira uma passagem (LPR) e entra na velocidade média.</p>}
        </>
      )}
    </div>
  );
}
