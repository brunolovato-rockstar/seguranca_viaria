// Gravações de vídeo feitas pelo botão "Gravar vídeo" do Ao Vivo: assistir, baixar, descrever e (admin) excluir.
import { useEffect, useState } from 'react';
import { api, media } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { Head, Icon, fmtBytes, fmtDT, fmtDur } from '../ui.jsx';

const ST = { gravando: ['st-bad', 'Gravando'], concluida: ['st-ok', 'Concluída'], erro: ['st-warn', 'Falhou'] };

export default function Gravacoes() {
  const { user, toast } = useApp();
  const [cams, setCams] = useState([]);
  const [rows, setRows] = useState([]);
  const [info, setInfo] = useState({});
  const [f, setF] = useState({ camera: '', de: '', ate: '' });
  const [ver, setVer] = useState(null);
  const [now, setNow] = useState(Date.now());
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const carrega = () => {
    const qs = new URLSearchParams(Object.entries({ camera_id: f.camera, de: f.de, ate: f.ate }).filter(([, v]) => v));
    api(`/gravacoes?${qs}`).then((r) => { setRows(r.items); setInfo({ max: r.max_min, ret: r.retencao_dias }); }).catch((e) => toast(e.message, 'bad'));
  };
  useEffect(() => { api('/cameras').then((c) => setCams(c.filter((x) => x.rtsp_url))); }, []);
  useEffect(carrega, [f]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const on = () => carrega();
    bus.addEventListener('gravacao', on);
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => { bus.removeEventListener('gravacao', on); clearInterval(t); };
  }, [f]); // eslint-disable-line react-hooks/exhaustive-deps

  const parar = (g) => api(`/gravacoes/${g.id}/parar`, { method: 'POST' }).catch((e) => toast(e.message, 'bad'));
  const descrever = async (g) => {
    const d = window.prompt('Descrição da gravação (ex.: ocorrência, placa, motivo):', g.descricao || '');
    if (d === null) return;
    try { await api(`/gravacoes/${g.id}`, { method: 'PUT', body: { descricao: d } }); carrega(); } catch (e) { toast(e.message, 'bad'); }
  };
  const excluir = async (g) => {
    if (!window.confirm(`Excluir a gravação de ${g.camera_codigo} de ${fmtDT(g.inicio)}? O arquivo será apagado.`)) return;
    try { await api(`/gravacoes/${g.id}`, { method: 'DELETE' }); toast('Gravação excluída.'); carrega(); } catch (e) { toast(e.message, 'bad'); }
  };
  const nomeArquivo = (g) => (g.arquivo || '').split('/').pop();

  return (
    <>
      <Head crumb="Monitoramento" title="Gravações" />
      <div className="panel">
        <div className="filters">
          <div className="f"><label>Câmera</label><select value={f.camera} onChange={set('camera')}><option value="">Todas</option>{cams.map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nome}</option>)}</select></div>
          <div className="f"><label>De</label><input type="date" value={f.de} onChange={set('de')} /></div>
          <div className="f"><label>Até</label><input type="date" value={f.ate} onChange={set('ate')} /></div>
          <span className="muted grav-nota">Para gravar: Ao Vivo → <b>Gravar vídeo</b>. Limite de {info.max || '—'} min por gravação; ficam guardadas por {info.ret || '—'} dias.</span>
        </div>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Início</th><th>Câmera</th><th>Duração</th><th>Gravado por</th><th>Situação</th><th>Tamanho</th><th>Descrição</th><th /></tr></thead>
            <tbody>
              {!rows.length && <tr><td colSpan={8} className="empty">Nenhuma gravação{f.camera || f.de || f.ate ? ' com estes filtros' : ''}.</td></tr>}
              {rows.map((g) => {
                const dur = g.status === 'gravando' ? Math.max(0, Math.round((now - new Date(g.inicio)) / 1000)) : g.duracao_s;
                const [cls, txt] = ST[g.status] || ['st-mute', g.status];
                return (
                  <tr key={g.id}>
                    <td className="mono">{fmtDT(g.inicio)}</td>
                    <td><b>{g.camera_codigo}</b> <span className="muted">{g.camera_nome}</span></td>
                    <td className="mono">{fmtDur(dur)}</td>
                    <td className="mono">{g.usuario_txt || '—'}{g.parado_por && g.parado_por !== g.usuario_txt ? <span className="muted"> · parou: {g.parado_por}</span> : null}</td>
                    <td><span className={`badge ${cls}`}>{g.status === 'gravando' && <i className="rec-dot" />}{txt}</span>{g.erro && <div className="muted grav-erro">{g.erro}</div>}</td>
                    <td className="mono">{g.status === 'concluida' ? fmtBytes(g.tamanho) : '—'}</td>
                    <td className="grav-desc">{g.descricao || <span className="muted">—</span>}</td>
                    <td className="grav-acoes">
                      {g.status === 'gravando' && <button className="btn sm rec on" onClick={() => parar(g)}><Icon n="stop" />Parar</button>}
                      {g.url && <button className="btn sm" onClick={() => setVer(g)}><Icon n="live" />Assistir</button>}
                      {g.url && <a className="btn sm" href={media(g.url)} download={nomeArquivo(g)}><Icon n="download" />Baixar</a>}
                      <button className="btn sm icon" title="Descrição" onClick={() => descrever(g)}><Icon n="edit" /></button>
                      {user.perfil === 'admin' && g.status !== 'gravando' && <button className="btn sm icon" title="Excluir" onClick={() => excluir(g)}><Icon n="trash" /></button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {ver && (
        <div className="modal-bg" onClick={() => setVer(null)}>
          <div className="mwrap" onClick={(e) => e.stopPropagation()}>
            <div className="modal">
              <div className="grav-player">
                <video src={media(ver.url)} controls autoPlay playsInline />
              </div>
              <div className="mf">
                <span className="sp">{ver.camera_codigo} · {fmtDT(ver.inicio)} · {fmtDur(ver.duracao_s)} · gravado por {ver.usuario_txt || '—'}{ver.descricao ? ` · ${ver.descricao}` : ''}</span>
                <a className="btn" href={media(ver.url)} download={nomeArquivo(ver)}><Icon n="download" />Baixar MP4</a>
                <button className="btn" onClick={() => setVer(null)}>Fechar</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
