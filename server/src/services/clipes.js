// Clipe de vídeo automático em cada infração.
// Para cada câmera com RTSP, o servidor mantém um "buffer" dos últimos minutos de vídeo em pedaços de ~2 s
// (ffmpeg lendo o RTSP que o go2rtc já recebe: nenhuma conexão nova com a câmera, sem reencodar).
// Quando chega uma infração, espera passar alguns segundos e junta os pedaços de antes e depois do momento
// num MP4 curto, ligado ao registro (eventos.clipe). O buffer fica em storage/tmp/ring e se apaga sozinho.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { config } from '../config.js';
import { q, one } from '../db.js';
import { registerStream, listStreams } from './go2rtc.js';
import { decrypt } from '../crypto.js';

// lidos a cada uso: podem mudar pela tela Configurações sem reiniciar
const PRE = () => config.clipesPreS;       // segundos antes da infração
const POS = () => config.clipesPosS;       // segundos depois
const BUFFER = () => Math.max(config.clipesBufferS, (config.clipesPreS + config.clipesPosS) * 3); // vídeo guardado no buffer
const SEG = 2;                       // duração alvo de cada pedaço (corta no próximo quadro-chave)

const aneis = new Map(); // camera_id -> { cam, proc, dir, desde, falhas, parar, erro }
const pad = (n) => String(n).padStart(2, '0');
let temFfmpeg = null;

function ffmpegOk() {
  if (temFfmpeg !== null) return Promise.resolve(temFfmpeg);
  return new Promise((ok) => {
    const p = spawn(config.ffmpegPath, ['-version'], { stdio: 'ignore' });
    p.on('error', () => ok((temFfmpeg = false)));
    p.on('exit', (c) => ok((temFfmpeg = c === 0)));
  });
}

const dirAnel = (cam) => path.join(config.storageDir, 'tmp', 'ring', cam.codigo.replace(/[^\w-]/g, '_'));

/** Pedaços do buffer, em ordem, com início (epoch s) e fim (início do seguinte).
 *  O nome do arquivo só tem o segundo; quando o servidor viu o arquivo nascer, usa o instante com milissegundos
 *  (sem isso a marca da infração no clipe pode errar em até 1 s). */
function pedacos(dir, ms) {
  let nomes = [];
  try { nomes = fs.readdirSync(dir).filter((n) => /^\d{10}\.ts$/.test(n)); } catch { return []; }
  const lista = nomes.map((n) => {
    const seg = Number(n.slice(0, 10));
    const exato = ms?.get(n);
    return { arq: path.join(dir, n), ini: exato != null && Math.abs(exato - seg) < 2 ? exato : seg };
  }).sort((a, b) => a.ini - b.ini);
  for (let i = 0; i < lista.length; i++) lista[i].fim = i + 1 < lista.length ? lista[i + 1].ini : null; // o último ainda está sendo gravado
  return lista;
}

function iniciarAnel(cam) {
  const a = aneis.get(cam.id) || { cam, falhas: 0 };
  a.cam = cam;
  a.dir = dirAnel(cam);
  a.parar = false;
  fs.mkdirSync(a.dir, { recursive: true });
  // anota o instante exato (ms) em que cada pedaço começa a ser gravado
  a.ms = a.ms || new Map();
  try { a.watch?.close(); } catch { /* já fechado */ }
  try {
    a.watch = fs.watch(a.dir, (tipo, nome) => {
      if (nome && /^\d{10}\.ts$/.test(nome) && !a.ms.has(nome)) a.ms.set(nome, Date.now() / 1000);
    });
    a.watch.on('error', () => {});
  } catch { a.watch = null; }
  const src = `${config.go2rtcRtsp.replace(/\/+$/, '')}/${encodeURIComponent(cam.codigo)}`;
  const args = ['-v', 'error', '-nostdin', '-rtsp_transport', 'tcp', '-i', src, '-map', '0:v:0', '-c', 'copy',
    '-f', 'segment', '-segment_time', String(SEG), '-reset_timestamps', '1', '-strftime', '1', path.join(a.dir, '%s.ts')];
  const p = spawn(config.ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => { err = (err + d).slice(-600); });
  p.on('error', (e) => { err = e.message; });
  p.on('exit', (code) => {
    if (a.proc !== p) return;
    a.proc = null;
    if (a.parar) return;
    a.falhas += 1;
    a.erro = err.trim().split('\n').pop() || `ffmpeg saiu com ${code}`;
    const espera = Math.min(60, 5 * a.falhas);
    if (a.falhas === 1 || a.falhas % 10 === 0) console.warn(`[${cam.codigo}] buffer de clipes parou (${a.erro}) · tentando de novo em ${espera}s`);
    a.timer = setTimeout(() => { if (!a.parar) iniciarAnel(a.cam); }, espera * 1000);
  });
  a.proc = p;
  a.desde = Date.now();
  aneis.set(cam.id, a);
  // depois de 30 s rodando, zera a contagem de falhas (a mensagem volta a aparecer se cair de novo)
  setTimeout(() => { if (a.proc === p) { if (a.falhas) console.log(`[${cam.codigo}] buffer de clipes voltou`); a.falhas = 0; a.erro = null; } }, 30000).unref();
  if (!a.logado) { console.log(`[${cam.codigo}] buffer de clipes ligado (${BUFFER()}s · clipe de ${PRE()}s antes a ${POS()}s depois da infração)`); a.logado = true; }
}

function pararAnel(id) {
  const a = aneis.get(id);
  if (!a) return;
  a.parar = true;
  clearTimeout(a.timer);
  a.proc?.kill('SIGTERM');
  try { a.watch?.close(); } catch { /* já fechado */ }
  aneis.delete(id);
  fs.rmSync(a.dir, { recursive: true, force: true });
  console.log(`[${a.cam.codigo}] buffer de clipes desligado`);
}

/** Liga o buffer nas câmeras ativas com RTSP e desliga nas que saíram. */
async function conciliar() {
  if (!config.clipesAtivo || !rodandoCiclo) { for (const id of [...aneis.keys()]) pararAnel(id); return; }
  const cams = await q("SELECT id, codigo, usuario, senha_enc, rtsp_url FROM cameras WHERE ativo=1 AND rtsp_url IS NOT NULL AND rtsp_url <> ''");
  const vivos = new Set();
  for (const c of cams) {
    vivos.add(c.id);
    const cam = { ...c, senha: c.senha_enc ? safe(() => decrypt(c.senha_enc)) : '' };
    const a = aneis.get(c.id);
    const mudou = a && a.cam.rtsp_url !== c.rtsp_url;
    if (a && !mudou) continue;
    if (mudou) pararAnel(c.id);
    try { await registerStream(cam, { replace: !!mudou }); } catch (e) {
      if (!aneis.has(c.id)) console.warn(`[${c.codigo}] buffer de clipes: go2rtc indisponível (${e.message})`);
      continue;
    }
    iniciarAnel(cam);
  }
  for (const id of [...aneis.keys()]) if (!vivos.has(id)) pararAnel(id);
}
const safe = (fn) => { try { return fn(); } catch { return ''; } };

/** Apaga do buffer o que já passou da janela. */
function podar() {
  const limite = Date.now() / 1000 - BUFFER();
  for (const a of aneis.values()) {
    const lista = pedacos(a.dir, a.ms);
    for (const s of lista) {
      if (s.fim != null && s.fim < limite) { fs.rmSync(s.arq, { force: true }); a.ms?.delete(path.basename(s.arq)); }
    }
  }
}

/** ffmpeg/ffprobe travado (arquivo ainda sendo escrito, rede) não pode segurar a fila dos clipes para sempre. */
function limite(p, ms, nome) {
  const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* já saiu */ } console.warn(`[clipe] ${nome} passou de ${ms / 1000} s: interrompido`); }, ms);
  p.on('exit', () => clearTimeout(t));
  p.on('error', () => clearTimeout(t));
}

function juntar(lista, destino) {
  const txt = `${destino}.txt`;
  fs.writeFileSync(txt, lista.map((s) => `file '${s.arq.replace(/'/g, "'\\''")}'`).join('\n'));
  return new Promise((ok, falha) => {
    const p = spawn(config.ffmpegPath, ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', txt, '-c', 'copy', '-movflags', '+faststart', destino],
      { stdio: ['ignore', 'ignore', 'pipe'] });
    limite(p, 60000, 'juntar o clipe');
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', falha);
    p.on('exit', (c) => { fs.rmSync(txt, { force: true }); c === 0 ? ok() : falha(new Error(err.trim().split('\n').pop() || `ffmpeg saiu com ${c}`)); });
  });
}

function espacoOk() {
  try { const d = fs.statfsSync(config.storageDir); return (d.bavail * d.bsize) / 1073741824 >= config.gravacaoMinLivreGB; } catch { return true; }
}

const ffprobePath = () => config.ffmpegPath.replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1');

/** Duração real (s) de um pedaço do buffer: o tempo de vídeo que ele tem de fato. */
function duracao(arq) {
  return new Promise((ok) => {
    const p = spawn(ffprobePath(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', arq], { stdio: ['ignore', 'pipe', 'ignore'] });
    limite(p, 10000, 'ffprobe');
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', () => ok(null));
    p.on('exit', () => { const v = Number(out.trim()); ok(Number.isFinite(v) && v > 0 ? v : null); });
  });
}

/** Decodifica para cinza em baixa resolução (W×H). Devolve um Buffer com os quadros em sequência. */
const MW = 112, MH = 64, MFPS = 10;
function cinza(args) {
  return new Promise((ok, falha) => {
    // prioridade mínima: o vídeo ao vivo e o buffer vêm antes da busca da foto
    const cmd = [config.ffmpegPath, '-v', 'error', ...args, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'];
    const p = process.platform === 'win32' ? spawn(cmd[0], cmd.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn('nice', ['-n', '19', ...cmd], { stdio: ['ignore', 'pipe', 'pipe'] });
    limite(p, 45000, 'busca da foto no vídeo');
    const partes = [];
    let err = '';
    p.stdout.on('data', (d) => partes.push(d));
    p.stderr.on('data', (d) => { err = (err + d).slice(-400); });
    p.on('error', falha);
    p.on('exit', (c) => (c === 0 ? ok(Buffer.concat(partes)) : falha(new Error(err.trim() || `ffmpeg ${c}`))));
  });
}

/**
 * Procura no vídeo o quadro igual à foto da infração (a mesma câmera grava as duas).
 * Compara só o que muda na cena (os veículos): tira o fundo médio do vídeo das duas imagens.
 * Devolve { t, nota } — t em segundos na linha do tempo dos pedaços juntados — ou null se não achar com segurança.
 */
export async function acharFoto(pedacosLista, imgAbs) {
  const lista = `${imgAbs}.${process.pid}.${Date.now()}.txt`;
  fs.writeFileSync(lista, pedacosLista.map((s) => `file '${s.arq.replace(/'/g, "'\\''")}'`).join('\n'));
  let frames;
  try {
    frames = await cinza(['-threads', '1', '-f', 'concat', '-safe', '0', '-i', lista, '-an', '-vf', `fps=${MFPS},scale=${MW}:${MH}:flags=area`]);
  } finally { fs.rmSync(lista, { force: true }); }
  const N = MW * MH, n = Math.floor(frames.length / N);
  if (n < 5) return null;
  // a foto pode ser o quadro inteiro ou uma composição (zoom em cima, cena geral embaixo): testa as três
  const variantes = [];
  for (const crop of [null, 'crop=iw:ih/2:0:ih/2', 'crop=iw:ih/2:0:0']) {
    try {
      const vf = `${crop ? `${crop},` : ''}scale=${MW}:${MH}:flags=area`;
      const b = await cinza(['-i', imgAbs, '-frames:v', '1', '-vf', vf]);
      if (b.length >= N) variantes.push(b.subarray(0, N));
    } catch { /* imagem que o ffmpeg não lê */ }
  }
  if (!variantes.length) return null;
  // fundo = média dos quadros
  const fundo = new Float32Array(N);
  for (let f = 0; f < n; f++) for (let i = 0; i < N; i++) fundo[i] += frames[f * N + i];
  for (let i = 0; i < N; i++) fundo[i] /= n;
  const vetor = (get) => {
    const v = new Float32Array(N); let m = 0;
    for (let i = 0; i < N; i++) { v[i] = get(i) - fundo[i]; m += v[i]; }
    m /= N; let q2 = 0;
    for (let i = 0; i < N; i++) { v[i] -= m; q2 += v[i] * v[i]; }
    const nrm = Math.sqrt(q2) || 1;
    for (let i = 0; i < N; i++) v[i] /= nrm;
    return v;
  };
  const qs = [];
  for (let f = 0; f < n; f++) qs.push(vetor((i) => frames[f * N + i]));
  let melhor = null;
  for (const img of variantes) {
    const ref = vetor((i) => img[i]);
    const notas = qs.map((v) => { let s = 0; for (let i = 0; i < N; i++) s += v[i] * ref[i]; return s; });
    let k = 0; for (let f = 1; f < n; f++) if (notas[f] > notas[k]) k = f;
    // segundo melhor longe do pico (mais de 1 s): mede se o pico é único
    let seg = -1; for (let f = 0; f < n; f++) if (Math.abs(f - k) > MFPS && notas[f] > seg) seg = notas[f];
    const cand = { t: k / MFPS, nota: notas[k], margem: notas[k] - seg };
    if (!melhor || cand.nota > melhor.nota) melhor = cand;
  }
  return melhor && melhor.nota >= 0.45 && melhor.margem >= 0.08 ? melhor : null;
}

/**
 * Agenda o clipe de uma infração. ev: { id, camera_id, ocorrido_em }.
 * O vídeo chega ao servidor com atraso (câmera → túnel → go2rtc). O ponto exato é achado comparando a foto
 * da infração com os quadros do vídeo; o atraso medido fica guardado na câmera (clipe_ajuste_s) e centra os próximos.
 */
// Busca da foto: uma por vez, e só com o servidor folgado (decodificar 4K pesa num servidor de 2 núcleos)
let filaBusca = Promise.resolve();
function naFila(fn) { const p = filaBusca.then(fn, fn); filaBusca = p.catch(() => {}); return p; }
const cpuFolgada = () => os.loadavg()[0] < os.cpus().length * 0.9;

/** Sem clipe: fica no histórico do registro (a triagem mostra "sem vídeo" em vez de esperar). */
async function semVideo(id, motivo) {
  await q("INSERT INTO evento_log (evento_id, usuario_txt, acao, detalhe) VALUES (?, 'sistema', 'Sem clipe de vídeo', ?)", [id, motivo]).catch(() => {});
  const { broadcast } = await import('../ws.js');
  broadcast('clipe', { evento_id: id, clipe_url: null, erro: motivo });
}

export async function agendarClipe(ev) {
  if (!config.clipesAtivo || !ev?.id || !ev.camera_id) return;
  const a = aneis.get(ev.camera_id);
  if (!a) {
    const c = await one('SELECT codigo, rtsp_url FROM cameras WHERE id=?', [ev.camera_id]).catch(() => null);
    await semVideo(ev.id, c && !c.rtsp_url ? `A câmera ${c.codigo} não tem URL RTSP cadastrada: não grava vídeo`
      : 'A câmera não tem vídeo (RTSP) gravando no buffer neste momento');
    return;
  }
  const agora = Date.now();
  const pre = PRE(), pos = POS();
  const aj = Number((await one('SELECT clipe_ajuste_s FROM cameras WHERE id=?', [ev.camera_id]).catch(() => null))?.clipe_ajuste_s || 0);
  // folga para procurar a foto: larga até aprender o atraso da câmera, curta depois
  // (declarada antes de "janela": usada ali; declarar depois quebrava todo clipe com erro de inicialização)
  const FOLGA = aj ? 3 : 8;
  let t = new Date(ev.ocorrido_em).getTime();
  let ref = 'câmera';
  // O evento pode chegar bem depois da infração (fila/reenvio da câmera, túnel): enquanto o buffer ainda tiver
  // o vídeo daquele momento, vale o horário da câmera. Só usa a chegada se o horário for impossível
  // (no futuro) ou mais antigo que o buffer (relógio da câmera errado ou evento muito atrasado).
  const janela = (BUFFER() - pos - FOLGA - SEG * 2) * 1000;
  if (!Number.isFinite(t) || t > agora + 5000 || agora - t > janela) {
    ref = Number.isFinite(t) && t <= agora + 5000 ? `servidor (o evento chegou ${Math.round((agora - t) / 1000)} s depois: fora do buffer)` : 'servidor (horário da câmera no futuro)';
    t = agora - 1500 - aj * 1000;
  } else if (agora - t > 10000) ref = `câmera (o evento chegou ${Math.round((agora - t) / 1000)} s depois)`;
  const tS = t / 1000;
  const centro = tS + aj;                // onde o vídeo daquele instante deve estar no buffer (horário do servidor)
  const de = centro - pre - FOLGA, ate = centro + pos + FOLGA;
  let tentativas = 0;
  // se em 3 min nada foi registrado (algo travou no meio), o registro fica sabendo em vez de "gerando" para sempre
  setTimeout(async () => {
    const r = await one("SELECT COUNT(*) n FROM evento_log WHERE evento_id=? AND acao IN ('Clipe de vídeo gravado','Sem clipe de vídeo')", [ev.id]).catch(() => null);
    if (r && !Number(r.n)) await semVideo(ev.id, 'O clipe demorou demais para ficar pronto (processamento travado no servidor)');
  }, 180000).unref?.();
  const fazer = async () => {
    tentativas += 1;
    const lista = pedacos(a.dir, a.ms);
    let usar = lista.filter((s) => s.ini < ate && (s.fim ?? Infinity) > de);
    const ultimo = usar[usar.length - 1];
    if (!usar.length || ultimo.fim == null || ultimo.fim < ate) { // o pedaço do fim ainda está sendo gravado
      if (tentativas < 12) { setTimeout(fazer, 1500); return; }
      if (ultimo?.fim == null) usar = usar.slice(0, -1);
      if (!usar.length) {
        console.warn(`[clipe #${ev.id}] sem vídeo no buffer para ${new Date(t).toLocaleTimeString('pt-BR')}`);
        await semVideo(ev.id, `O vídeo da câmera não chegou ao servidor no horário da infração (${new Date(t).toLocaleTimeString('pt-BR')}): sinal parado ou travado`);
        return;
      }
    }
    if (!espacoOk()) { console.warn(`[clipe #${ev.id}] pouco espaço em disco: clipe não gravado`); await semVideo(ev.id, 'Pouco espaço em disco no servidor'); return; }
    const d = new Date(t);
    const rel = `clipes/${d.getFullYear()}-${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${a.cam.codigo}_ev${ev.id}.mp4`;
    const abs = path.join(config.storageDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    try {
      // linha do tempo do vídeo de verdade: soma das durações (um buraco de rede não ocupa tempo no arquivo)
      let c = 0;
      for (const s of usar) {
        s.dur = (await duracao(s.arq)) ?? Math.max(0.1, (s.fim ?? s.ini + SEG) - s.ini);
        s.c = c; c += s.dur;
        s.buraco = Math.max(0, ((s.fim ?? s.ini + s.dur) - s.ini) - s.dur); // tempo real que não chegou em vídeo
      }
      // 1) acha a foto no vídeo; 2) se não achar, usa o horário (com o atraso já aprendido)
      let b = null, como = 'pelo horário';
      const img = await one(`SELECT caminho FROM evento_imagens WHERE evento_id=?
                               ORDER BY FIELD(tipo,'evento','composta') DESC, id LIMIT 1`, [ev.id]).catch(() => null);
      let achou = null;
      let pulou = false;
      if (img) {
        // só a parte do vídeo perto do horário esperado (menos quadros para decodificar)
        const perto = usar.filter((s) => s.ini < centro + pos + FOLGA && (s.ini + s.dur + s.buraco) > centro - pre - FOLGA);
        if (!perto.length) { /* nada perto do horário */ } else if (!cpuFolgada()) pulou = true;
        else {
          achou = await naFila(() => acharFoto(perto, path.join(config.storageDir, img.caminho)))
            .catch((e) => { console.warn(`[clipe #${ev.id}] busca da foto: ${e.message}`); return null; });
          if (achou) achou.t += perto[0].c; // linha do tempo de "usar"
        }
      }
      if (achou) { b = achou.t; como = `pela foto (semelhança ${Math.round(achou.nota * 100)}%)`; }
      else if (pulou) como = 'pelo horário (servidor ocupado: busca da foto pulada)';
      else {
        const k = usar.find((s) => centro >= s.ini && centro < s.ini + s.dur + s.buraco) || usar[Math.floor(usar.length / 2)];
        b = k.c + Math.min(k.dur, Math.max(0, centro - k.ini));
      }
      const fin = usar.filter((s) => s.c < b + pos && s.c + s.dur > b - pre);
      const off = Math.max(0, Math.round((b - fin[0].c) * 10) / 10);
      const dur = fin.reduce((x, s) => x + s.dur, 0);
      await juntar(fin, abs);
      const bytes = fs.statSync(abs).size;
      // aprende o atraso do vídeo desta câmera (média móvel) para centrar os próximos clipes
      let ajNovo = aj;
      if (achou && ref.startsWith('câmera')) {
        const k = usar.find((s) => b >= s.c && b < s.c + s.dur) || fin[0];
        const L = k.ini + (b - k.c) - tS;
        if (Math.abs(L) < 60) {
          ajNovo = Math.round((aj ? aj * 0.6 + L * 0.4 : L) * 10) / 10;
          if (ajNovo !== aj) await q('UPDATE cameras SET clipe_ajuste_s=? WHERE id=?', [Math.max(-20, Math.min(60, ajNovo)), ev.camera_id]);
        }
      }
      const saltos = fin.filter((s, i) => i < fin.length - 1 && s.buraco > 0.8)
        .map((s) => `${s.buraco.toFixed(1).replace('.', ',')} s aos ${(s.c - fin[0].c + s.dur).toFixed(1).replace('.', ',')} s`);
      const fmt = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
      await q('UPDATE eventos SET clipe=?, clipe_offset_s=?, clipe_bytes=? WHERE id=?', [rel, off, bytes, ev.id]);
      await q("INSERT INTO evento_log (evento_id, usuario_txt, acao, detalhe) VALUES (?, 'sistema', 'Clipe de vídeo gravado', ?)",
        [ev.id, `${Math.round(dur)} s · infração aos ${fmt(off)} s do clipe, ${como} · horário de referência: ${ref}`
          + ` · atraso do vídeo ${fmt(achou ? ajNovo : aj)} s`
          + (saltos.length ? ` · vídeo com falha de sinal: ${saltos.join(', ')}` : '')]);
      const { broadcast } = await import('../ws.js');
      broadcast('clipe', { evento_id: ev.id, clipe_url: `/media/${rel}`, clipe_offset_s: off });
    } catch (e) {
      fs.rmSync(abs, { force: true });
      console.warn(`[clipe #${ev.id}] falhou: ${e.message}`);
      await semVideo(ev.id, `Não foi possível gerar o clipe: ${String(e.message).slice(0, 200)}`);
    }
  };
  setTimeout(fazer, Math.max(500, (ate + SEG + 1) * 1000 - agora));
}

/** Apaga clipes vencidos. Os de infrações validadas ficam (são prova); descartados e não validados saem. */
async function limparClipes() {
  const rows = await q(`SELECT id, clipe FROM eventos WHERE clipe IS NOT NULL AND status_validacao <> 'validado'
                          AND recebido_em < DATE_SUB(NOW(), INTERVAL ? DAY) LIMIT 5000`, [config.clipesRetencaoDias]);
  for (const r of rows) {
    fs.rmSync(path.join(config.storageDir, r.clipe), { force: true });
    await q('UPDATE eventos SET clipe=NULL, clipe_offset_s=NULL, clipe_bytes=NULL WHERE id=?', [r.id]);
  }
  if (rows.length) console.log(`[clipes] ${rows.length} clipe(s) com mais de ${config.clipesRetencaoDias} dias apagado(s) (validados ficam)`);
}

export function estadoClipes() {
  return [...aneis.values()].map((a) => {
    const lista = pedacos(a.dir, a.ms);
    return { camera_id: a.cam.id, codigo: a.cam.codigo, rodando: !!a.proc, erro: a.erro || null, buffer_s: lista.length ? Math.round(Date.now() / 1000 - lista[0].ini) : 0 };
  });
}

let rodandoCiclo = false;

/** Liga/desliga na hora, quando a configuração muda pela tela. */
export async function aplicarClipes() {
  if (config.clipesAtivo && !rodandoCiclo) return iniciarClipes();
  await conciliar().catch((e) => console.warn(`[clipes] ${e.message}`));
  if (!config.clipesAtivo) console.log('[clipes] desligado pela tela Configurações');
  return undefined;
}

export async function iniciarClipes() {
  if (!(await ffmpegOk())) { console.warn('[clipes] ffmpeg não encontrado: clipes de infração desligados (sudo apt install -y ffmpeg)'); return; }
  if (rodandoCiclo) return;
  rodandoCiclo = true;
  fs.rmSync(path.join(config.storageDir, 'tmp', 'ring'), { recursive: true, force: true }); // buffer antigo não serve mais
  if (!config.clipesAtivo) console.log('[clipes] desligado (ligue em Sistema → Configurações)');
  const ciclo = () => conciliar().catch((e) => console.warn(`[clipes] ${e.message}`));
  ciclo();
  setInterval(ciclo, 60000).unref();
  setInterval(podar, 15000).unref();
  limparClipes().catch(() => {});
  setInterval(() => limparClipes().catch(() => {}), 6 * 3600 * 1000).unref();
  // ao sair, encerra os ffmpeg do buffer (no Linux o systemd já derruba o grupo todo; aqui é para o modo dev)
  process.on('exit', () => { for (const a of aneis.values()) { a.parar = true; a.proc?.kill('SIGTERM'); } });
}


// ---------------------------------------------------------------- diagnóstico (Sistema → Diagnóstico → Vídeo das infrações)
/** Codec, tamanho e quadros por segundo de um pedaço do buffer (ffprobe). */
function sonda(arq) {
  return new Promise((ok) => {
    const p = spawn(ffprobePath(), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height,avg_frame_rate,r_frame_rate',
      '-show_entries', 'format=duration', '-of', 'json', arq], { stdio: ['ignore', 'pipe', 'ignore'] });
    limite(p, 8000, 'ffprobe (diagnóstico)');
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', () => ok(null));
    p.on('exit', () => {
      try {
        const j = JSON.parse(out); const v = j.streams?.[0] || {};
        const fr = (x) => { const [a, b] = String(x || '').split('/').map(Number); return a && b ? Math.round((a / b) * 10) / 10 : null; };
        ok({ codec: v.codec_name || null, largura: v.width || null, altura: v.height || null, fps: fr(v.avg_frame_rate) || fr(v.r_frame_rate), duracao_s: j.format?.duration ? Math.round(Number(j.format.duration) * 10) / 10 : null });
      } catch { ok(null); }
    });
  });
}
/** Soma os bytes recebidos pelo go2rtc da câmera (o formato do JSON muda entre versões: procura bytes_recv). */
function bytesRecebidos(st) {
  let total = 0, achou = false;
  const andar = (o) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(andar); return; }
    for (const [k, v] of Object.entries(o)) {
      if (k === 'bytes_recv' && typeof v === 'number') { total += v; achou = true; } else if (typeof v === 'object') andar(v);
    }
  };
  andar(st?.producers);
  return achou ? total : null;
}
const ACOES = "('Clipe de vídeo gravado','Sem clipe de vídeo')";

export async function diagnosticoClipes() {
  const geral = { ativo: !!config.clipesAtivo, ciclo: rodandoCiclo, ffmpeg: await ffmpegOk(), ffmpeg_path: config.ffmpegPath,
    pre_s: PRE(), pos_s: POS(), buffer_s: BUFFER(), retencao_dias: config.clipesRetencaoDias, go2rtc_url: config.go2rtcUrl, espaco_ok: espacoOk() };
  let streams = null;
  try { streams = await listStreams(); geral.go2rtc_ok = true; } catch (e) { geral.go2rtc_ok = false; geral.go2rtc_erro = e.message; }
  const agora = Date.now() / 1000;
  const cams = await q('SELECT id, codigo, nome, ativo, rtsp_url, clipe_ajuste_s FROM cameras ORDER BY codigo');
  const cameras = [];
  for (const c of cams) {
    const a = aneis.get(c.id);
    const lista = a ? pedacos(a.dir, a.ms) : [];
    const completos = lista.filter((s) => s.fim != null);
    const ult = lista[lista.length - 1];
    const ultC = completos[completos.length - 1];
    const durs = completos.slice(-10).map((s) => s.fim - s.ini);
    const st = streams?.[c.codigo];
    let bytesUlt = null;
    try { if (ultC) bytesUlt = fs.statSync(ultC.arq).size; } catch { /* podado */ }
    cameras.push({
      id: c.id, codigo: c.codigo, nome: c.nome, ativo: !!c.ativo,
      rtsp: c.rtsp_url ? c.rtsp_url.replace(/\/\/[^@/]*@/, '//***@') : null,
      atraso_s: c.clipe_ajuste_s == null ? null : Number(c.clipe_ajuste_s),
      buffer: a ? {
        rodando: !!a.proc, erro: a.erro || null, falhas: a.falhas || 0, desde: a.desde ? new Date(a.desde) : null,
        pedacos: lista.length, buffer_s: lista.length ? Math.round(agora - lista[0].ini) : 0,
        ultimo_ha_s: ult ? Math.round(agora - ult.ini) : null,
        pedaco_medio_s: durs.length ? Math.round((durs.reduce((x, y) => x + y, 0) / durs.length) * 10) / 10 : null,
        ultimo_kb: bytesUlt == null ? null : Math.round(bytesUlt / 1024),
      } : null,
      go2rtc: st ? { bytes_recv: bytesRecebidos(st), produtores: (st.producers || []).length, consumidores: (st.consumers || []).length } : null,
      video: ultC ? await sonda(ultC.arq) : null,
    });
  }
  const ultimos = await q(`SELECT l.evento_id, l.criado_em, l.acao, l.detalhe, e.ocorrido_em, e.chave, an.nome analitico, c.codigo camera
      FROM evento_log l JOIN eventos e ON e.id=l.evento_id LEFT JOIN analiticos an ON an.chave=e.chave LEFT JOIN cameras c ON c.id=e.camera_id
      WHERE l.acao IN ${ACOES} ORDER BY l.id DESC LIMIT 30`);
  // infrações de câmera com vídeo que nunca tiveram resposta (nem clipe nem "sem clipe"): o agendamento falhou calado.
  // Só desde que o servidor ligou: o que ficou para trás de uma versão anterior não é problema da que está rodando.
  const ligadoEm = new Date(Date.now() - process.uptime() * 1000);
  geral.servidor_desde = ligadoEm;
  const semResposta = await q(`SELECT e.id evento_id, e.ocorrido_em, e.recebido_em, an.nome analitico, c.codigo camera
      FROM eventos e JOIN analiticos an ON an.chave=e.chave AND an.infracao=1 JOIN cameras c ON c.id=e.camera_id AND c.rtsp_url IS NOT NULL AND c.rtsp_url<>''
      WHERE e.recebido_em > NOW() - INTERVAL 24 HOUR AND e.recebido_em > NOW() - INTERVAL ? SECOND AND e.recebido_em < NOW() - INTERVAL 4 MINUTE AND e.clipe IS NULL
        AND NOT EXISTS (SELECT 1 FROM evento_log l WHERE l.evento_id=e.id AND l.acao IN ${ACOES})
      ORDER BY e.id DESC LIMIT 20`, [Math.ceil(process.uptime())]);
  const [res] = await q(`SELECT SUM(l.acao='Clipe de vídeo gravado') gravados, SUM(l.acao='Sem clipe de vídeo') sem_clipe
      FROM evento_log l WHERE l.acao IN ${ACOES} AND l.criado_em > NOW() - INTERVAL 24 HOUR`);
  const motivos = await q(`SELECT l.detalhe motivo, COUNT(*) n FROM evento_log l WHERE l.acao='Sem clipe de vídeo' AND l.criado_em > NOW() - INTERVAL 24 HOUR
      GROUP BY l.detalhe ORDER BY n DESC LIMIT 8`);
  return { geral, cameras, ultimos, sem_resposta: semResposta,
    resumo: { gravados: Number(res?.gravados || 0), sem_clipe: Number(res?.sem_clipe || 0), sem_resposta: semResposta.length, motivos: motivos.map((m) => ({ ...m, n: Number(m.n) })) } };
}

/** Junta os últimos segundos do buffer num MP4 de teste: mostra se o vídeo está chegando e tocando. */
export async function clipeTeste(cameraId, segundos = 10) {
  const a = aneis.get(Number(cameraId));
  if (!a) throw Object.assign(new Error('O buffer desta câmera não está ligado (veja se os clipes estão ligados e se a câmera tem URL RTSP).'), { status: 409 });
  const completos = pedacos(a.dir, a.ms).filter((s) => s.fim != null);
  if (!completos.length) throw Object.assign(new Error('O buffer está ligado mas ainda não tem nenhum pedaço de vídeo completo: o vídeo não está chegando do go2rtc.'), { status: 409 });
  const usar = [];
  let tot = 0;
  for (let i = completos.length - 1; i >= 0 && tot < segundos; i--) { usar.unshift(completos[i]); tot += completos[i].fim - completos[i].ini; }
  const dir = path.join(config.storageDir, 'clipes', 'teste');
  fs.mkdirSync(dir, { recursive: true });
  // guarda só os 5 testes mais novos
  try {
    const velhos = fs.readdirSync(dir).filter((n) => n.endsWith('.mp4')).sort().reverse().slice(4);
    for (const n of velhos) fs.rmSync(path.join(dir, n), { force: true });
  } catch { /* pasta nova */ }
  const nome = `${a.cam.codigo.replace(/[^\w-]/g, '_')}_${Date.now()}.mp4`;
  const abs = path.join(dir, nome);
  const t0 = Date.now();
  await juntar(usar, abs);
  return { url: `/media/clipes/teste/${nome}`, pedacos: usar.length, segundos: Math.round(tot * 10) / 10, kb: Math.round(fs.statSync(abs).size / 1024),
    ms: Date.now() - t0, video: await sonda(abs), de: new Date(usar[0].ini * 1000), ate: new Date((usar[usar.length - 1].fim) * 1000) };
}

/** Para e liga de novo o buffer de uma câmera (e refaz o stream no go2rtc com a URL RTSP atual). */
export async function reiniciarBuffer(cameraId) {
  const id = Number(cameraId);
  pararAnel(id);
  const c = await one("SELECT id, codigo, usuario, senha_enc, rtsp_url FROM cameras WHERE id=? AND ativo=1 AND rtsp_url IS NOT NULL AND rtsp_url <> ''", [id]);
  if (!c) throw Object.assign(new Error('Câmera inativa ou sem URL RTSP.'), { status: 409 });
  if (!config.clipesAtivo) throw Object.assign(new Error('Os clipes estão desligados em Sistema → Configurações.'), { status: 409 });
  const cam = { ...c, senha: c.senha_enc ? safe(() => decrypt(c.senha_enc)) : '' };
  await registerStream(cam, { replace: true });
  iniciarAnel(cam);
  console.log(`[${c.codigo}] buffer de clipes reiniciado pelo Diagnóstico`);
  return { ok: true };
}
