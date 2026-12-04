// Triagem ao vivo (1ª etapa): o agente fica Disponível e recebe uma infração por vez, a mais antiga da fila.
// A próxima só chega quando ele decide a atual. Sem tempo limite. Regras: docs/TRIAGEM.md
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { Head, Icon, fmtTempo } from '../ui.jsx';
import EventModal from '../components/EventModal.jsx';
import { AcoesTriagem, BarraFila, Cronometro, DescarteDialog } from '../components/Triagem.jsx';

const STATUS = {
  disponivel: ['st-ok', 'Disponível'], em_analise: ['st-acc', 'Em análise'], pausa: ['st-warn', 'Em pausa'], offline: ['st-mute', 'Fora da distribuição'],
};

export default function TriagemAoVivo() {
  const { toast, triagem } = useApp();
  const [eu, setEu] = useState(null);       // { modo, status, atual, atual_s, modo_s }
  const [ocupado, setOcupado] = useState(false);
  const [descartar, setDescartar] = useState(false);
  const [sessao, setSessao] = useState({ validados: 0, descartados: 0, devolvidos: 0 });
  const modoRef = useRef(null);

  const ler = useCallback(() => api('/triagem/minha').then((r) => { setEu(r); modoRef.current = r.modo; }).catch((e) => toast(e.message, 'bad')), [toast]);
  useEffect(() => { ler(); }, [ler]);
  useEffect(() => {
    const chegou = () => ler(); // o servidor entregou um registro a este agente
    const reconectou = () => { // servidor reiniciou ou a rede caiu: avisa de novo que está disponível/pausa
      if (modoRef.current) setTimeout(() => api('/triagem/agente', { method: 'POST', body: { modo: modoRef.current } }).then(setEu).catch(() => {}), 500);
      else ler();
    };
    bus.addEventListener('triagem_atribuido', chegou);
    bus.addEventListener('hello', reconectou);
    return () => { bus.removeEventListener('triagem_atribuido', chegou); bus.removeEventListener('hello', reconectou); };
  }, [ler]);

  const modo = async (m) => {
    try { const r = await api('/triagem/agente', { method: 'POST', body: { modo: m } }); setEu(r); modoRef.current = r.modo; } catch (e) { toast(e.message, 'bad'); }
  };
  const decidir = async (acao, extra = {}, lancar = false) => {
    if (!eu?.atual) return;
    setOcupado(true);
    try {
      const id = eu.atual;
      const r = await api(`/triagem/${id}/decidir`, { method: 'POST', body: { acao, ...extra } });
      setEu(r);
      const k = { validar: 'validados', descartar: 'descartados', devolver: 'devolvidos' }[acao];
      setSessao((s) => ({ ...s, [k]: s[k] + 1 }));
      toast(acao === 'validar' ? `#${id} validado${triagem?.regras?.etapas >= 2 ? ': segue para a revisão' : ' e aprovado'}.` : acao === 'descartar' ? `#${id} descartado.` : `#${id} devolvido: vai para outro agente.`);
    } catch (e) {
      setOcupado(false);
      if (lancar) throw e; // o pop-up de descarte mostra o erro
      toast(e.message, 'bad'); ler();
    }
    setOcupado(false);
  };

  const st = STATUS[eu?.status] || STATUS.offline;
  const etapas = triagem?.regras?.etapas ?? 2;
  const total = sessao.validados + sessao.descartados + sessao.devolvidos;
  return (
    <>
      <Head crumb="Triagem" title="Triagem ao vivo">
        {eu?.status && <span className={`badge ${st[0]} tri-st`}><i />{st[1]}{eu.status !== 'offline' && eu.modo_s != null && eu.status !== 'em_analise' ? ` há ${fmtTempo(eu.modo_s)}` : ''}</span>}
        <div className="segtabs">
          <button className={eu?.modo === 'disponivel' ? 'on' : ''} onClick={() => modo('disponivel')}><Icon n="check" />Disponível</button>
          <button className={eu?.modo === 'pausa' ? 'on warn' : ''} onClick={() => modo('pausa')}><Icon n="pause" />Pausa</button>
        </div>
      </Head>
      <BarraFila />
      {total > 0 && <div className="tri-sessao">Nesta sessão: <b>{total}</b> triados · {sessao.validados} validados · {sessao.descartados} descartados · {sessao.devolvidos} devolvidos</div>}
      {eu?.atual ? (
        <div className="tri-reg">
          <EventModal id={eu.atual} embutido onClose={() => {}} acoes={(
            <AcoesTriagem ocupado={ocupado || descartar}
              titulo={<>Sua vez: decida este registro <Cronometro key={eu.atual} s={eu.atual_s} prefixo="em análise há " /></>}
              sub={etapas >= 2 ? 'Validar assina com o seu usuário e manda para a revisão (2ª etapa).' : 'Validar assina com o seu usuário e o registro entra no lote do dia.'}
              acoes={[
                { k: 'V', rotulo: 'Validar', icone: 'check', cls: 'pri', fn: () => decidir('validar') },
                { k: 'D', rotulo: 'Descartar', icone: 'x', cls: 'danger', fn: () => setDescartar(true) },
                { k: 'N', rotulo: 'Devolver', icone: 'undo', fn: () => decidir('devolver'), title: 'Não consegue decidir? Volta para a fila e vai para outro agente.' },
              ]} />
          )} />
        </div>
      ) : (
        <div className="panel tri-vazio">
          {eu?.modo === 'disponivel' && eu?.status !== 'offline' ? (
            <><span className="tri-pulso" /><b>Aguardando a próxima infração</b>
              <p>{triagem?.fila ? `${triagem.fila} na fila: chega assim que for a sua vez.` : 'A fila está vazia. Quando uma câmera registrar uma infração, ela abre aqui sozinha.'}</p></>
          ) : eu?.modo === 'pausa' ? (
            <><Icon n="pause" /><b>Você está em pausa</b><p>Não recebe novas infrações. Clique em <b>Disponível</b> para voltar.</p></>
          ) : (
            <><Icon n="inbox" /><b>Clique em Disponível para começar</b>
              <p>Você recebe uma infração por vez, a mais antiga da fila. A próxima só chega quando você decidir a atual: validar, descartar com motivo ou devolver.</p>
              <button className="btn pri lg" onClick={() => modo('disponivel')}><Icon n="check" />Ficar disponível</button></>
          )}
          <small className="muted">Sem nenhum agente ativo, as infrações novas vão para o Passivo. Fechar esta tela tira você da distribuição.</small>
        </div>
      )}
      {descartar && eu?.atual && <DescarteDialog onClose={() => setDescartar(false)} onOk={async (d) => { await decidir('descartar', d, true); setDescartar(false); }} />}
    </>
  );
}
