// Diagnóstico → Vídeo das infrações: o caminho do vídeo até o clipe de cada infração, câmera por câmera.
// câmera (RTSP) → go2rtc → buffer de pedaços (ffmpeg, storage/tmp/ring) → clipe da infração (storage/clipes)
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, media } from '../api.js';
import { useApp } from '../App.jsx';
import { Icon, fmtDT, fmtT } from '../ui.jsx';

const num = (v, d = 1) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: d }));
const CODEC = { h264: 'H.264', hevc: 'H.265', h265: 'H.265', mjpeg: 'MJPEG' };

/** Uma etapa do caminho: verde, amarela ou vermelha, com o porquê. */
function Etapa({ n, titulo, nivel, valor, children }) {
  return (
    <div className={`dc-et ${nivel}`}>
      <div className="dc-et-h"><span className="dc-n">{n}</span><b>{titulo}</b><span className={`dc-luz ${nivel}`} /></div>
      <div className="dc-val">{valor}</div>
      <div className="dc-det">{children}</div>
    </div>
  );
}

function Camera({ c, geral, taxa, onTeste, onReiniciar, teste, ocupado }) {
  const b = c.buffer;
  const v = c.video;
  // 1) câmera e go2rtc
  const g = c.go2rtc;
  const n1 = !c.rtsp ? 'bad' : !geral.go2rtc_ok || !g ? 'bad' : taxa == null ? 'warn' : taxa > 0.05 ? 'ok' : 'bad';
  // 2) buffer
  const parado = !b || !b.rodando;
  const atrasado = b && b.ultimo_ha_s != null && b.ultimo_ha_s > 10;
  const n2 = !geral.ativo || parado ? 'bad' : !b.pedacos || atrasado ? 'bad' : b.pedaco_medio_s > 4.5 ? 'warn' : 'ok';
  // 3) vídeo
  const hevc = v && /hevc|265/i.test(v.codec || '');
  const n3 = !v ? (parado ? 'bad' : 'warn') : hevc ? 'warn' : 'ok';
  return (
    <section className="panel dc-cam">
      <div className="panel-h">{c.codigo}<span className="muted" style={{ fontWeight: 400, marginLeft: 8 }}>{c.nome}</span>
        <span className="r">
          <button className="btn sm" disabled={ocupado || parado} onClick={onTeste} title="Junta os últimos 10 s do buffer num vídeo, para ver se está chegando e tocando"><Icon n="play" />Gerar vídeo de teste</button>
          <button className="btn sm" disabled={ocupado || !c.rtsp || !geral.ativo} onClick={onReiniciar} title="Para e liga de novo o buffer desta câmera e refaz o stream no go2rtc com a URL RTSP atual"><Icon n="reopen" />Reiniciar buffer</button>
        </span>
      </div>
      <div className="dc-caminho">
        <Etapa n={1} titulo="Câmera → go2rtc" nivel={n1}
          valor={!c.rtsp ? 'Sem URL RTSP' : !geral.go2rtc_ok ? 'go2rtc fora do ar' : !g ? 'Stream não registrado' : taxa == null ? 'medindo…' : `${num(taxa, 2)} Mbps`}>
          {c.rtsp && <span className="mono-s" title={c.rtsp}>{c.rtsp}</span>}
          {g && <span>{g.bytes_recv != null ? `${num(g.bytes_recv / 1048576, 0)} MB recebidos` : 'go2rtc não informa bytes'} · {g.consumidores} leitor(es)</span>}
          {taxa != null && taxa <= 0.05 && <span className="bad-t">Nada chegando da câmera: confira a URL RTSP, usuário/senha e o túnel.</span>}
        </Etapa>
        <span className="dc-seta"><Icon n="chevR" /></span>
        <Etapa n={2} titulo="Buffer (pedaços de ~2 s)" nivel={n2}
          valor={!geral.ativo ? 'Clipes desligados' : !b ? 'Não iniciado' : !b.rodando ? 'Parado' : atrasado ? `Parou há ${b.ultimo_ha_s} s` : `${b.buffer_s} s guardados`}>
          {b && <span>{b.pedacos} pedaço(s) · último há {b.ultimo_ha_s ?? '—'} s{b.ultimo_kb != null && ` · ${num(b.ultimo_kb, 0)} KB`}</span>}
          {b?.pedaco_medio_s != null && <span className={b.pedaco_medio_s > 4.5 ? 'warn-t' : ''}>Pedaço médio {num(b.pedaco_medio_s)} s{b.pedaco_medio_s > 4.5 && ' · quadro-chave (I-frame) muito espaçado na câmera: use 1 s'}</span>}
          {b?.erro && <span className="bad-t">ffmpeg: {b.erro}{b.falhas ? ` (${b.falhas} falha(s))` : ''}</span>}
          {b?.desde && <span className="muted">ligado às {fmtT(b.desde)}</span>}
        </Etapa>
        <span className="dc-seta"><Icon n="chevR" /></span>
        <Etapa n={3} titulo="Vídeo que chega" nivel={n3}
          valor={v ? `${CODEC[v.codec] || v.codec || '?'} · ${v.largura}×${v.altura}` : '—'}>
          {v && <span>{num(v.fps)} quadros/s · pedaço de {num(v.duracao_s)} s</span>}
          {hevc && <span className="warn-t">H.265 grava, mas nem todo navegador toca: prefira H.264 no stream da câmera.</span>}
          {c.atraso_s != null && <span className="muted">Atraso aprendido do vídeo: {num(c.atraso_s)} s</span>}
        </Etapa>
      </div>
      {teste && (
        <div className="dc-teste">
          {teste.erro ? <div className="dc-erro"><Icon n="alert" />{teste.erro}</div> : (
            <>
              <video src={media(teste.url)} controls autoPlay muted />
              <div className="dc-teste-i">
                <b>Vídeo de teste pronto</b>
                <span>{num(teste.segundos)} s · {teste.pedacos} pedaço(s) · {num(teste.kb, 0)} KB · juntado em {teste.ms} ms</span>
                <span>De {fmtT(teste.de)} a {fmtT(teste.ate)}</span>
                {teste.video && <span>{CODEC[teste.video.codec] || teste.video.codec} · {teste.video.largura}×{teste.video.altura} · {num(teste.video.fps)} qps</span>}
                <span className="muted">Se aparecer preto ou não tocar, o problema está no stream da câmera (codec, I-frame ou sinal).</span>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

export default function DiagClipes() {
  const { toast } = useApp();
  const [d, setD] = useState(null);
  const [erro, setErro] = useState(null);
  const [taxas, setTaxas] = useState({});
  const [testes, setTestes] = useState({});
  const [ocupado, setOcupado] = useState(null);
  const ant = useRef({}); // bytes e instante da leitura anterior, para a taxa em Mbps

  const ler = useCallback(() => api('/sistema/clipes').then((r) => {
    const agora = Date.now();
    const nt = {};
    for (const c of r.cameras) {
      const b = c.go2rtc?.bytes_recv;
      const a = ant.current[c.id];
      if (b != null && a && agora > a.t && b >= a.b) nt[c.id] = ((b - a.b) * 8) / ((agora - a.t) / 1000) / 1e6;
      if (b != null) ant.current[c.id] = { b, t: agora };
    }
    setTaxas((x) => ({ ...x, ...nt }));
    setD(r); setErro(null);
  }).catch((e) => setErro(e.message)), []);
  useEffect(() => { ler(); const t = setInterval(ler, 5000); return () => clearInterval(t); }, [ler]);

  const teste = async (c) => {
    setOcupado(c.id);
    try { const r = await api(`/sistema/clipes/${c.id}/teste`, { method: 'POST' }); setTestes((x) => ({ ...x, [c.id]: r })); }
    catch (e) { setTestes((x) => ({ ...x, [c.id]: { erro: e.message } })); }
    setOcupado(null);
  };
  const reiniciar = async (c) => {
    setOcupado(c.id);
    try { await api(`/sistema/clipes/${c.id}/reiniciar`, { method: 'POST' }); toast(`${c.codigo}: buffer reiniciado. Os pedaços voltam em alguns segundos.`); setTimeout(ler, 3000); }
    catch (e) { toast(e.message, 'bad'); }
    setOcupado(null);
  };

  if (erro && !d) return <div className="panel"><div className="empty">Não foi possível ler a situação dos clipes: {erro}</div></div>;
  if (!d) return <div className="panel"><div className="empty">Carregando…</div></div>;
  const g = d.geral;
  const cams = d.cameras.filter((c) => c.ativo && (c.rtsp || c.buffer));
  const semRtsp = d.cameras.filter((c) => c.ativo && !c.rtsp);
  return (
    <>
      <div className="sys-grid">
        <div className="panel sys-card"><small>Clipes de infração</small><b className={g.ativo ? 'ok' : 'bad'}>{g.ativo ? 'Ligados' : 'Desligados'}</b>
          <span>{g.pre_s} s antes e {g.pos_s} s depois · buffer de {g.buffer_s} s</span><span className="muted">Liga e desliga em Sistema → Configurações</span></div>
        <div className="panel sys-card"><small>ffmpeg</small><b className={g.ffmpeg ? 'ok' : 'bad'}>{g.ffmpeg ? 'Instalado' : 'Não encontrado'}</b>
          <span className="mono-s">{g.ffmpeg_path}</span>{!g.ffmpeg && <span className="bad-t">sudo apt install -y ffmpeg</span>}</div>
        <div className="panel sys-card"><small>go2rtc</small><b className={g.go2rtc_ok ? 'ok' : 'bad'}>{g.go2rtc_ok ? 'Respondendo' : 'Fora do ar'}</b>
          <span className="mono-s">{g.go2rtc_url}</span>{g.go2rtc_erro && <span className="bad-t">{g.go2rtc_erro}</span>}</div>
        <div className="panel sys-card"><small>Últimas 24 h</small>
          <b className={d.resumo.sem_resposta ? 'bad' : d.resumo.sem_clipe > d.resumo.gravados ? 'warn' : 'ok'}>{d.resumo.gravados} com vídeo</b>
          <span>{d.resumo.sem_clipe} sem vídeo (com motivo){d.resumo.sem_resposta ? ` · ${d.resumo.sem_resposta} sem resposta` : ''}</span>
          {!g.espaco_ok && <span className="bad-t">Pouco espaço em disco: clipes não são gravados</span>}</div>
      </div>

      {d.sem_resposta.length > 0 && (
        <div className="panel dc-alerta"><Icon n="alert" /><div><b>{d.sem_resposta.length} infração(ões) sem nenhuma resposta do vídeo desde que o servidor ligou ({fmtDT(g.servidor_desde)})</b>
          <p>Nem clipe nem "sem clipe" no histórico: o agendamento falhou sem registrar. Veja no log do servidor as linhas com <code>[clipe #</code>. Registros: {d.sem_resposta.map((x) => `#${x.evento_id}`).join(', ')}</p></div></div>
      )}

      {cams.map((c) => <Camera key={c.id} c={c} geral={g} taxa={taxas[c.id] ?? null} teste={testes[c.id]} ocupado={ocupado === c.id}
        onTeste={() => teste(c)} onReiniciar={() => reiniciar(c)} />)}
      {semRtsp.length > 0 && <p className="cfg-nota">Sem URL RTSP (não gravam vídeo de infração): {semRtsp.map((c) => c.codigo).join(', ')}.</p>}

      <div className="dc-2col">
        <section className="panel">
          <div className="panel-h">Últimos resultados</div>
          <div className="tablewrap"><table className="dc-tab">
            <thead><tr><th>Registro</th><th>Câmera</th><th>Infração</th><th>Quando</th><th>Resultado</th></tr></thead>
            <tbody>
              {d.ultimos.map((u, i) => (
                <tr key={i}>
                  <td className="mono">#{u.evento_id}</td><td>{u.camera || '—'}</td><td>{u.analitico || u.chave}</td><td>{fmtDT(u.criado_em)}</td>
                  <td><span className={`badge ${u.acao === 'Clipe de vídeo gravado' ? 'st-ok' : 'st-bad'}`}>{u.acao === 'Clipe de vídeo gravado' ? 'com vídeo' : 'sem vídeo'}</span>
                    <div className="dc-motivo">{u.detalhe}</div></td>
                </tr>
              ))}
              {!d.ultimos.length && <tr><td colSpan={5} className="empty">Nenhum clipe tentado ainda.</td></tr>}
            </tbody>
          </table></div>
        </section>
        <section className="panel dc-ajuda">
          <div className="panel-h">Como ler</div>
          <ol>
            <li><b>Câmera → go2rtc</b>: em Mbps, o vídeo que chega da câmera. Zero = URL, senha ou túnel.</li>
            <li><b>Buffer</b>: o ffmpeg corta o vídeo em pedaços de ~2 s. "Parou há N s" = o vídeo travou no caminho.</li>
            <li><b>Pedaço médio</b> bem acima de 2 s = I-frame espaçado na câmera; o clipe fica impreciso.</li>
            <li><b>Gerar vídeo de teste</b> junta os últimos 10 s: se tocar aqui, o clipe da infração também sai.</li>
            <li><b>Sem vídeo</b> traz o motivo; <b>sem resposta</b> é falha no servidor: veja o log em "Sistema e log".</li>
          </ol>
          {d.resumo.motivos.length > 0 && (<><div className="dc-sub">Motivos de "sem vídeo" (24 h)</div>
            <ul className="dc-mot">{d.resumo.motivos.map((m, i) => <li key={i}><b>{m.n}×</b> {m.motivo}</li>)}</ul></>)}
        </section>
      </div>
    </>
  );
}
