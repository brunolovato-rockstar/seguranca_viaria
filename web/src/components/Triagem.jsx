// Peças da mesa de triagem: barra da fila, prazo, descarte com motivo, botões de decisão e cronômetro.
// Regras: docs/TRIAGEM.md
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { bus, useApp } from '../App.jsx';
import { Icon, fmtTempo } from '../ui.jsx';

/** Prazo do registro: "faltam 9 dias" · "vencido há 2 dias", na cor do alerta. */
export function prazoDe(ocorrido, regras) {
  const P = regras?.prazo_dias ?? 25;
  const [a1, a2, a3] = regras?.alertas || [15, 20, 23];
  const idade = Math.floor((Date.now() - new Date(ocorrido).getTime()) / 86400000);
  const nivel = idade >= P ? 'vencido' : a3 && idade >= a3 ? 'a3' : a2 && idade >= a2 ? 'a2' : a1 && idade >= a1 ? 'a1' : 'ok';
  return { idade, restam: P - idade, nivel };
}
const COR = { ok: 'st-mute', a1: 'st-warn', a2: 'st-warn', a3: 'st-bad', vencido: 'st-bad' };
export function PrazoChip({ ocorrido, prazo }) {
  const { triagem } = useApp();
  const p = prazo || prazoDe(ocorrido, triagem?.regras);
  const txt = p.nivel === 'vencido' ? `vencido há ${-p.restam} ${-p.restam === 1 ? 'dia' : 'dias'}` : p.restam === 0 ? 'vence hoje' : `faltam ${p.restam} ${p.restam === 1 ? 'dia' : 'dias'}`;
  return <span className={`badge ${COR[p.nivel]} prazo-${p.nivel}`} title={`Infração de ${p.idade} ${p.idade === 1 ? 'dia' : 'dias'} · prazo de ${triagem?.regras?.prazo_dias ?? 25} dias até a notificação`}><Icon n="timer" />{txt}</span>;
}

/** Barra da fila: o que está esperando, quem está triando e os alertas de prazo. */
export function BarraFila({ compacta }) {
  const { triagem: b } = useApp();
  if (!b) return null;
  const ag = b.agentes;
  const al = b.alertas;
  const [a1, a2, a3] = b.regras.alertas;
  return (
    <div className={`tri-barra ${compacta ? 'compacta' : ''}`}>
      <div><small>Na fila</small><b>{b.fila}</b><span>{b.fila ? `mais antigo há ${fmtTempo(b.espera_s)}` : 'vazia'}</span></div>
      <div><small>Em análise</small><b>{b.analise + b.analise_passivo}</b><span>{b.analise} ao vivo · {b.analise_passivo} passivo</span></div>
      <div><small>Agentes ao vivo</small><b>{ag.online}</b><span>{ag.disponiveis} livres · {ag.em_analise} analisando · {ag.pausa} em pausa</span></div>
      <div><small>Passivo</small><b>{b.pendente}</b><span>{b.pendente ? 'sem agente na hora' : 'em dia'}</span></div>
      {b.regras.etapas >= 2 && <div><small>Aguardando revisão</small><b>{b.validado + b.revisao}</b><span>{b.revisao} em revisão agora</span></div>}
      <div className={al.vencidos || al.a3 ? 'bad' : al.a1 || al.a2 ? 'warn' : ''}>
        <small>Prazo ({b.regras.prazo_dias} dias)</small>
        <b>{al.vencidos ? `${al.vencidos} vencidos` : al.a3 ? `${al.a3} > ${a3} dias` : al.a2 ? `${al.a2} > ${a2} dias` : al.a1 ? `${al.a1} > ${a1} dias` : 'em dia'}</b>
        <span>{[a1 && `${al.a1} > ${a1}d`, a2 && `${al.a2} > ${a2}d`, a3 && `${al.a3} > ${a3}d`].filter(Boolean).join(' · ')}</span>
      </div>
    </div>
  );
}

/** Cronômetro a partir de "s" segundos já passados (vindos do servidor). */
export function Cronometro({ s, prefixo = '' }) {
  const [t0] = useState(() => Date.now() - (Number(s) || 0) * 1000);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  return <span className="tri-crono"><Icon n="timer" />{prefixo}{fmtTempo((Date.now() - t0) / 1000)}</span>;
}

/** Escolha do motivo de descarte (e observação). onOk({ motivo_id, obs }). */
export function DescarteDialog({ titulo = 'Descartar registro', qtd, onOk, onClose }) {
  const [motivos, setMotivos] = useState(null);
  const [sel, setSel] = useState(null);
  const [obs, setObs] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const caixa = useRef(null);
  useEffect(() => { api('/triagem/motivos').then(setMotivos).catch((e) => setErro(e.message)); }, []);
  const m = motivos?.find((x) => x.id === sel);
  const ok = async () => {
    if (!sel) { setErro('Escolha um motivo.'); return; }
    if (m?.exige_texto && !obs.trim()) { setErro(`"${m.nome}" exige uma observação.`); caixa.current?.focus(); return; }
    setEnviando(true);
    try { await onOk({ motivo_id: sel, obs: obs.trim() || null }); } catch (e) { setErro(e.message); setEnviando(false); }
  };
  useEffect(() => {
    const k = (e) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); return; }
      if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); ok(); }
      const n = Number(e.key);
      if (motivos && e.target.tagName !== 'TEXTAREA' && n >= 1 && n <= Math.min(9, motivos.length)) { setSel(motivos[n - 1].id); setErro(''); }
      if (e.target.tagName !== 'TEXTAREA') e.stopImmediatePropagation(); // o registro por trás não recebe as teclas (V, Z, setas…)
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  });
  return (
    <div className="modal-bg tri-dlg-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mwrap sm"><div className="modal">
        <div className="panel-h"><Icon n="x" />{titulo}{qtd > 1 && <span className="badge st-bad">{qtd} registros</span>}</div>
        <div className="tri-motivos">
          {!motivos ? <div className="muted">Carregando motivos…</div> : motivos.map((x, i) => (
            <label key={x.id} className={sel === x.id ? 'on' : ''}>
              <input type="radio" name="motivo" checked={sel === x.id} onChange={() => { setSel(x.id); setErro(''); }} />
              <kbd>{i + 1}</kbd><span>{x.nome}</span>
              {x.erro_analitico && <em title="Conta na taxa de acerto do analítico">erro do analítico</em>}
            </label>
          ))}
          <textarea ref={caixa} rows={2} placeholder={m?.exige_texto ? 'Observação (obrigatória para este motivo)' : 'Observação (opcional)'} value={obs} onChange={(e) => { setObs(e.target.value); setErro(''); }} maxLength={300} />
          {erro && <div className="pl-err">{erro}</div>}
        </div>
        <div className="mf"><span className="sp">Teclas 1–9 escolhem o motivo · Enter confirma</span>
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn pri danger" disabled={enviando} onClick={ok}><Icon n="x" />Descartar</button></div>
      </div></div>
    </div>
  );
}

/**
 * Botões de decisão sobre o registro aberto + atalhos de teclado.
 * acoes: [{ k: 'V', rotulo, icone, cls, fn }] — a tecla funciona fora de campos de texto e sem outro pop-up aberto.
 */
export function AcoesTriagem({ titulo, sub, acoes, ocupado, extra }) {
  useEffect(() => {
    const k = (e) => {
      if (ocupado || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input,select,textarea') || document.querySelector('.tri-dlg-bg, .zv')) return;
      const a = acoes.find((x) => x.k && x.k.toLowerCase() === e.key.toLowerCase() && !x.disabled);
      if (a) { e.preventDefault(); a.fn(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [acoes, ocupado]);
  return (
    <div className="vband tri-acoes">
      <div><b>{titulo}</b>{sub && <small>{sub}</small>}</div>
      {extra}
      {acoes.map((a) => (
        <button key={a.rotulo} className={`btn lg ${a.cls || ''}`} disabled={ocupado || a.disabled} onClick={a.fn} title={a.title}>
          <Icon n={a.icone} />{a.rotulo}{a.k && <kbd>{a.k}</kbd>}
        </button>
      ))}
    </div>
  );
}

/**
 * Agente da triagem ao vivo (tela Triagem ao vivo e Vídeo Ao Vivo): modo Disponível/Pausa, o registro que o servidor
 * entregou a ele e as decisões. ativo = o perfil pode triar e a triagem está ligada (senão o hook não chama a API).
 */
export function useAgenteAoVivo(ativo = true) {
  const { toast, triagem } = useApp();
  const [eu, setEu] = useState(null); // { modo, status, atual, atual_s, modo_s }
  const [ocupado, setOcupado] = useState(false);
  const [sessao, setSessao] = useState({ validados: 0, descartados: 0, devolvidos: 0 });
  const modoRef = useRef(null);

  const ler = useCallback(() => {
    if (!ativo) return Promise.resolve();
    return api('/triagem/minha').then((r) => { setEu(r); modoRef.current = r.modo; }).catch((e) => toast(e.message, 'bad'));
  }, [toast, ativo]);
  useEffect(() => { ler(); }, [ler]);
  useEffect(() => {
    if (!ativo) return undefined;
    const chegou = () => ler(); // o servidor entregou um registro a este agente
    const reconectou = () => { // servidor reiniciou ou a rede caiu: avisa de novo que está disponível/pausa
      if (modoRef.current) setTimeout(() => api('/triagem/agente', { method: 'POST', body: { modo: modoRef.current } }).then(setEu).catch(() => {}), 500);
      else ler();
    };
    bus.addEventListener('triagem_atribuido', chegou);
    bus.addEventListener('hello', reconectou);
    return () => { bus.removeEventListener('triagem_atribuido', chegou); bus.removeEventListener('hello', reconectou); };
  }, [ler, ativo]);

  const modo = async (m) => {
    try { const r = await api('/triagem/agente', { method: 'POST', body: { modo: m } }); setEu(r); modoRef.current = r.modo; } catch (e) { toast(e.message, 'bad'); }
  };
  /** lancar = devolve o erro para quem chamou (o pop-up de descarte mostra o erro nele mesmo) */
  const decidir = async (acao, extra = {}, lancar = false) => {
    if (!eu?.atual) return;
    setOcupado(true);
    const id = eu.atual;
    try {
      const r = await api(`/triagem/${id}/decidir`, { method: 'POST', body: { acao, ...extra } });
      setEu(r);
      const k = { validar: 'validados', descartar: 'descartados', devolver: 'devolvidos' }[acao];
      setSessao((x) => ({ ...x, [k]: x[k] + 1 }));
      toast(acao === 'validar' ? `#${id} validado${(triagem?.regras?.etapas ?? 2) >= 2 ? ': segue para a revisão' : ' e aprovado'}.` : acao === 'descartar' ? `#${id} descartado.` : `#${id} devolvido: vai para outro agente.`);
    } catch (e) {
      setOcupado(false);
      if (lancar) throw e;
      toast(e.message, 'bad'); ler();
      return;
    }
    setOcupado(false);
  };
  return { eu, ocupado, sessao, modo, decidir, ler };
}

/** Botões de decisão da 1ª etapa (Validar, Descartar, Devolver) sobre o registro que está com o agente. */
export function acoesAgente({ decidir, setDescartar }) {
  return [
    { k: 'V', rotulo: 'Validar', icone: 'check', cls: 'pri', fn: () => decidir('validar') },
    { k: 'D', rotulo: 'Descartar', icone: 'x', cls: 'danger', fn: () => setDescartar(true) },
    { k: 'N', rotulo: 'Devolver', icone: 'undo', fn: () => decidir('devolver'), title: 'Não consegue decidir? Volta para a fila e vai para outro agente.' },
  ];
}

/**
 * Registro em "tela cheia" sem rolagem: mede o espaço que sobra até o fim da janela e devolve o estilo
 * (altura do bloco e --tri-img-h, a altura máxima das fotos e do vídeo).
 */
export function useAlturaTela(ref, ativo) {
  const [h, setH] = useState(null);
  useEffect(() => {
    if (!ativo) { setH(null); return undefined; }
    const medir = () => { const el = ref.current; if (el) setH(Math.max(420, window.innerHeight - el.getBoundingClientRect().top - 14)); };
    medir();
    const t = setTimeout(medir, 300); // depois que a barra e os filtros terminam de montar
    window.addEventListener('resize', medir);
    return () => { clearTimeout(t); window.removeEventListener('resize', medir); };
  }, [ativo, ref]);
  return h ? { height: h, '--tri-img-h': `${h - 130}px` } : undefined;
}

// ---------- conferência do veículo: o que a câmera detectou × o cadastro (Renavam) ----------
// nomes da câmera (Dahua e outras, em inglês, com ou sem espaço) → português; a chave é só letras minúsculas
const TIPO_PT = { car: 'Passeio', passengercar: 'Passeio', smallpassengercar: 'Passeio', midpassengercar: 'Passeio', sedan: 'Passeio', hatchback: 'Passeio',
  mpv: 'Passeio (minivan)', suv: 'SUV', largepassengercar: 'Ônibus / micro-ônibus', bus: 'Ônibus', minibus: 'Micro-ônibus', pickup: 'Caminhonete', pickuptruck: 'Caminhonete',
  van: 'Van', minivan: 'Van', lighttruck: 'Caminhão leve', smalltruck: 'Caminhão leve', midtruck: 'Caminhão', truck: 'Caminhão', largetruck: 'Caminhão pesado',
  heavytruck: 'Caminhão pesado', oiltanktruck: 'Caminhão-tanque', tankcar: 'Caminhão-tanque', motorcycle: 'Motocicleta', motorbike: 'Motocicleta', nonmotor: 'Não motorizado' };
const COR_PT = { white: 'Branca', black: 'Preta', silver: 'Prata', gray: 'Cinza', grey: 'Cinza', red: 'Vermelha', blue: 'Azul', green: 'Verde', yellow: 'Amarela',
  brown: 'Marrom', orange: 'Laranja', purple: 'Roxa', pink: 'Rosa', gold: 'Dourada', beige: 'Bege' };
const pt = (m, v) => (v ? m[String(v).toLowerCase().replace(/[^a-z]/g, '')] || m[String(v).trim().toLowerCase()] || v : null);
const sem = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// grupo do tipo: o cadastro usa as espécies/tipos do Denatran (AUTOMOVEL, CAMIONETA, CAMINHONETE, UTILITARIO, MOTOCICLETA…),
// a câmera usa os seus (Passeio, SUV, Caminhonete…). Só é divergência quando o grupo é outro (ex.: moto × carro).
const GRUPO_TIPO = [
  ['moto', /moto|ciclomotor|triciclo|quadriciclo/],
  ['onibus', /onibus|microonibus|micro-onibus/],
  ['caminhao', /caminhao(?! ?ete)|trator|chassi|tanque/],
  ['reboque', /reboque|semi-?reboque/],
  ['leve', /passeio|automovel|sedan|hatch|suv|camioneta|caminhonete|pickup|pick-up|utilitario|van|minivan|misto|jipe|perua|station/],
];
const grupoTipo = (v) => { const t = sem(v).replace(/\s+/g, ' '); return GRUPO_TIPO.find(([, rx]) => rx.test(t))?.[0] || null; };
// marcas com outro nome no cadastro (GM, VW, M.BENZ…); o cadastro também traz "I/" (importado) e "MARCA/MODELO"
const MARCA_ALIAS = { chevrolet: ['gm', 'chev'], volkswagen: ['vw', 'volks'], 'mercedes-benz': ['mb', 'mbenz', 'mercedes', 'm.benz'], mercedes: ['mb', 'mbenz', 'm.benz'],
  'land rover': ['lr', 'landrover'], citroen: ['citroen'], hyundai: ['hyundai', 'hyunday'], caoa: ['caoa'], 'great wall': ['gwm'], byd: ['byd'] };
function marcaBate(cam, cad) {
  const a = sem(cam).trim(); const b = ` ${sem(cad).replace(/^i\s*\//, '').replace(/[/.\-_]/g, ' ')} `;
  const nomes = [a, ...(MARCA_ALIAS[a] || []), a.split(' ')[0]].filter((n) => n.length >= 2);
  return nomes.some((n) => b.includes(` ${n.replace(/[.\-]/g, ' ').trim()} `) || b.includes(` ${n.replace(/[.\-\s]/g, '')}`));
}
// cor: Branca/Branco, Prata ≈ Cinza (a câmera confunde de noite); "Fantasia" e "Não identificada" não comparam
const COR_GRUPO = (v) => {
  const t = sem(v).trim();
  if (!t || /fantasia|nao ident|indefin/.test(t)) return null;
  if (/^(prat|cinz)/.test(t)) return 'prata/cinza';
  return t.slice(0, 4);
};
/** Bate? true / false / null (sem dado para comparar). */
function bate(campo, det, cad) {
  if (!det || !cad) return null;
  if (campo === 'cor') { const a = COR_GRUPO(det), b = COR_GRUPO(cad); return a && b ? a === b : null; }
  if (campo === 'marca') return marcaBate(String(det).split(' ')[0], cad) || marcaBate(det, cad);
  if (campo === 'tipo') { const a = grupoTipo(det), b = grupoTipo(cad); return a && b ? a === b : null; }
  return null;
}
const ALERTA_SITUACAO = /roubo|furto|restri|clonad|bloque|apreens|baixad|sinistr|alerta/i;
// restrições que pedem atenção (roubo, judicial, bloqueio…); alienação/arrendamento são só informativas (veículo financiado)
const RESTR_GRAVE = /roubo|furto|judicial|renajud|bloque|apreens|administrativ|clonad|sinistr|baixa|alerta|policial/i;

/** Placa + tabela "Câmera × Cadastro": na triagem o veículo da foto tem que ser o da placa. Corrigir a placa consulta de novo. */
export function ConferenciaVeiculo({ ev, vm }) {
  const { triagem } = useApp();
  // consulta da placa (Denatran) desligada em Configurações: mostra só o que a câmera viu, sem consultar
  const consultaLigada = triagem?.regras?.cadastro !== false;
  const [cad, setCad] = useState(null);
  useEffect(() => {
    setCad(null);
    if (!ev?.placa || !consultaLigada) return undefined;
    let vivo = true;
    api(`/triagem/veiculo/${encodeURIComponent(ev.placa)}`).then((r) => vivo && setCad(r)).catch((e) => vivo && setCad({ disponivel: false, motivo: e.message }));
    return () => { vivo = false; };
  }, [ev?.placa, consultaLigada]);
  const semCadastro = !consultaLigada || cad?.desligado;
  const naoEncontrado = cad?.disponivel && cad.encontrado === false;
  const c = cad?.disponivel && cad.encontrado !== false ? cad : null;
  const linhas = [
    ['Tipo', pt(TIPO_PT, ev.tipo_veiculo), c?.tipo, 'tipo'],
    ['Marca / modelo', [ev.marca, ev.modelo].filter(Boolean).join(' ') || null, c?.marca_modelo, 'marca'],
    ['Cor', pt(COR_PT, ev.cor_veiculo), c?.cor, 'cor'],
  ];
  const vel = vm ? `${Number(vm.velocidade).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km/h (média)` : ev.velocidade != null ? `${ev.velocidade} km/h` : null;
  const div = c ? linhas.filter(([, d, k, campo]) => bate(campo, d, k) === false).map(([n]) => n.split(' ')[0].toLowerCase()) : [];
  const graves = c?.restricoes?.filter((r) => RESTR_GRAVE.test(sem(r))) || [];
  const alertaSit = c && ((c.situacao && ALERTA_SITUACAO.test(sem(c.situacao)) && !/^\s*(sem|nenhuma)\b/i.test(c.situacao)) || graves.length > 0);
  const quando = cad?.consultado_em ? new Date(cad.consultado_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '') : null;
  return (
    <div className="tri-veic">
      <table>
        <thead><tr><th /><th>Câmera</th>{!semCadastro && <><th>{naoEncontrado ? <span className="tri-nf">Cadastro: não encontrado</span> : <>Cadastro{c?.fonte ? ` (${c.fonte})` : ''}</>}</th><th /></>}</tr></thead>
        <tbody>
          {linhas.map(([nome, d, k, campo]) => {
            const ok = c ? bate(campo, d, k) : null;
            return (
              <tr key={nome} className={ok === false ? 'diverge' : ''}>
                <th>{nome}</th><td>{d || <span className="muted">—</span>}</td>
                {!semCadastro && <><td>{c ? (k || <span className="muted">—</span>) : <span className="muted">—</span>}{campo === 'tipo' && c?.sub_segmento && <small className="tri-sub">{c.sub_segmento}</small>}</td>
                <td>{ok === true ? <Icon n="check" className="i ok" /> : ok === false ? <Icon n="x" className="i bad" /> : null}</td></>}
              </tr>
            );
          })}
          {c && (c.ano || c.ano_modelo || c.municipio) && <tr><th>Ano · local</th><td className="muted">—</td><td>{[[c.ano, c.ano_modelo].filter(Boolean).join('/'), [c.municipio, c.uf].filter(Boolean).join('/')].filter(Boolean).join(' · ')}</td><td /></tr>}
          {c && (c.situacao || c.restricoes?.length > 0) && (
            <tr className={alertaSit ? 'diverge' : ''}><th>Situação</th><td className="muted">—</td>
              <td>{c.situacao || '—'}{c.restricoes?.length > 0 && <div className="tri-restr">{c.restricoes.map((r) => <span key={r} className={RESTR_GRAVE.test(sem(r)) ? 'grave' : ''}>{r}</span>)}</div>}</td><td>{alertaSit ? <Icon n="alert" className="i bad" /> : null}</td></tr>
          )}
          {vel && <tr><th>Velocidade</th><td>{vel}</td>{!semCadastro && <><td /><td /></>}</tr>}
        </tbody>
      </table>
      {semCadastro ? null
        : !ev.placa ? <div className="tri-veic-nota">Placa não lida: informe a placa para conferir o veículo.</div>
        : !cad ? <div className="tri-veic-nota">Consultando o cadastro de {ev.placa}…</div>
          : naoEncontrado ? <div className="tri-veic-nota bad"><Icon n="x" /><span><b>{ev.placa} não encontrada na base {cad.fonte}.</b> Confira se o OCR leu certo: se errou, corrija a placa (consulta de novo); se a placa é essa mesmo, decida pela imagem.</span></div>
            : !c ? <div className="tri-veic-nota"><Icon n="info" /><span>{cad.motivo || 'Cadastro indisponível'}. Confira o veículo pela imagem.</span></div>
              : div.length ? <div className="tri-veic-nota bad"><Icon n="x" /><span><b>Divergência com o cadastro: {div.join(', ')}.</b> O que a câmera viu não é o que a base tem para {ev.placa}. Confira a placa: corrija se o OCR errou, ou descarte com "Leitura de placa" ou "Veículo não confere com o cadastro".</span></div>
                : alertaSit ? <div className="tri-veic-nota bad"><Icon n="alert" /><span><b>Atenção à situação do veículo no cadastro.</b> O veículo confere, mas a base aponta {graves.length ? `restrição: ${graves.join(', ').toLowerCase()}` : `situação "${c.situacao}"`}.</span></div>
                  : <div className="tri-veic-nota ok"><Icon n="check" /><span>Veículo confere com o cadastro da placa.</span></div>}
      {quando && (c || naoEncontrado) && <small className="tri-veic-qd">Consulta {cad.fonte} · {quando}{cad.do_cache ? ' (guardada)' : ''}</small>}
    </div>
  );
}

/** Barra da fila em uma linha (tela cheia). */
export function BarraMini() {
  const { triagem: b } = useApp();
  if (!b) return null;
  const al = b.alertas;
  return (
    <span className="tri-mini">
      <span>Fila <b>{b.fila}</b></span><span>Em análise <b>{b.analise + b.analise_passivo}</b></span>
      <span>Agentes <b>{b.agentes.online}</b></span><span>Passivo <b>{b.pendente}</b></span>
      {b.regras.etapas >= 2 && <span>Revisão <b>{b.validado + b.revisao}</b></span>}
      <span className={al.vencidos || al.a3 ? 'bad' : al.a1 || al.a2 ? 'warn' : ''}>Prazo <b>{al.vencidos ? `${al.vencidos} vencidos` : al.a3 ? `${al.a3} > ${b.regras.alertas[2]}d` : al.a1 ? `${al.a1} > ${b.regras.alertas[0]}d` : 'em dia'}</b></span>
    </span>
  );
}
