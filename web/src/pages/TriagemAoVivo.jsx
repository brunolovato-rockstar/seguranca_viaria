// Triagem ao vivo (1ª etapa): o agente fica Disponível e recebe uma infração por vez, a mais antiga da fila.
// A próxima só chega quando ele decide a atual. Sem tempo limite. Também dá para triar pelo Vídeo Ao Vivo
// (a infração abre num pop-up por cima das câmeras). Regras: docs/TRIAGEM.md
import { useRef, useState } from 'react';
import { useApp } from '../App.jsx';
import { Head, Icon, fmtTempo } from '../ui.jsx';
import EventModal from '../components/EventModal.jsx';
import { AcoesTriagem, BarraFila, BarraMini, Cronometro, DescarteDialog, acoesAgente, useAgenteAoVivo, useAlturaTela } from '../components/Triagem.jsx';

export const STATUS_AGENTE = {
  disponivel: ['st-ok', 'Disponível'], em_analise: ['st-acc', 'Em análise'], pausa: ['st-warn', 'Em pausa'], offline: ['st-mute', 'Fora da distribuição'],
};

export default function TriagemAoVivo() {
  const { triagem } = useApp();
  const { eu, ocupado, sessao, modo, decidir } = useAgenteAoVivo(true);
  const [descartar, setDescartar] = useState(false);
  const caixa = useRef(null);
  const alto = useAlturaTela(caixa, !!eu?.atual);
  const st = STATUS_AGENTE[eu?.status] || STATUS_AGENTE.offline;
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
      {eu?.atual ? <div className="tri-topo sem-borda"><BarraMini />{total > 0 && <span className="muted">· nesta sessão: <b>{total}</b> triados</span>}</div> : <BarraFila />}
      {!eu?.atual && total > 0 && <div className="tri-sessao">Nesta sessão: <b>{total}</b> triados · {sessao.validados} validados · {sessao.descartados} descartados · {sessao.devolvidos} devolvidos</div>}
      {eu?.atual ? (
        <div className="tri-reg tri-alto" ref={caixa} style={alto}>
          <EventModal id={eu.atual} embutido cheia onClose={() => {}} acoes={(
            <AcoesTriagem ocupado={ocupado || descartar}
              titulo={<>Sua vez: decida este registro <Cronometro key={eu.atual} s={eu.atual_s} prefixo="em análise há " /></>}
              sub={etapas >= 2 ? 'Validar assina com o seu usuário e manda para a revisão (2ª etapa).' : 'Validar assina com o seu usuário e o registro entra no lote do dia.'}
              acoes={acoesAgente({ decidir, setDescartar })} />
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
          <small className="muted">Prefere acompanhar as câmeras? No <b>Vídeo Ao Vivo</b> você também fica disponível, e a infração abre num pop-up por cima do vídeo. Sem nenhum agente ativo, as infrações novas vão para o Passivo. Fechar a tela tira você da distribuição.</small>
        </div>
      )}
      {descartar && eu?.atual && <DescarteDialog onClose={() => setDescartar(false)} onOk={async (d) => { await decidir('descartar', d, true); setDescartar(false); }} />}
    </>
  );
}
