// Painel de Tráfego (SAT): fluxo, velocidade, ocupação, classificação, headway/gap e indicadores de segurança.
// Tudo sai dos agregados de 5 min (somas brutas); V85 e registros por veículo usam as passagens (retenção curta).
import express from 'express';
import { q, one } from '../db.js';
import { config } from '../config.js';
import { CLASSES, CATEGORIA, PESADO } from '../services/sat.js';

export const satRouter = express.Router();

const N = (v) => Number(v || 0);
const r1 = (v) => (v == null || Number.isNaN(v) ? null : Math.round(v * 10) / 10);
const quantil = (s, f) => (s.length ? s[Math.min(s.length - 1, Math.ceil(f * s.length) - 1)] : null);
/** Nível de serviço (HCM, rodovia multifaixa) pela densidade em veíc./km/faixa. */
const nivelServico = (d) => (d == null ? null : d <= 7 ? 'A' : d <= 11 ? 'B' : d <= 16 ? 'C' : d <= 22 ? 'D' : d <= 28 ? 'E' : 'F');
const distKm = (a, b) => {
  const R = 6371, r = (x) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

/** Situação agora (últimos 15 min) de cada câmera SAT: para o mapa e para o topo do painel. */
async function agora(cam) {
  const rows = await q(`SELECT faixa, SUM(n) n, SUM(n_vel) nv, SUM(soma_vel) sv, SUM(ocup_s) oc, SUM(n_hw) nh, SUM(n_hw2) h2
                          FROM sat_agregado WHERE camera_id=? AND inicio >= DATE_SUB(NOW(), INTERVAL 15 MINUTE) GROUP BY faixa`, [cam.id]);
  const faixas = cam.faixas || 1;
  const n = rows.reduce((t, r) => t + N(r.n), 0);
  const nv = rows.reduce((t, r) => t + N(r.nv), 0);
  const vel = nv ? rows.reduce((t, r) => t + N(r.sv), 0) / nv : null;
  const fluxo = n * 4; // veíc./h
  const dens = vel ? fluxo / faixas / vel : null;
  const nh = rows.reduce((t, r) => t + N(r.nh), 0);
  const ult = await one('SELECT MAX(ocorrido_em) t FROM sat_passagens WHERE camera_id=?', [cam.id]);
  return {
    n, fluxo_h: fluxo, vel: r1(vel), densidade: r1(dens), nivel: n ? nivelServico(dens) : null,
    ocupacao: r1((rows.reduce((t, r) => t + N(r.oc), 0) / (900 * faixas)) * 100),
    colados2: nh ? Math.round((rows.reduce((t, r) => t + N(r.h2), 0) / nh) * 100) : null,
    ultimo: ult?.t || null,
  };
}

satRouter.get('/cameras', async (req, res, next) => {
  try {
    const cams = await q("SELECT id, codigo, nome, faixas, limite_kmh, zona_m, rodovia, km, pista, latitude, longitude, ativo FROM cameras WHERE acesso='itscam_sat' ORDER BY codigo");
    for (const c of cams) c.agora = await agora(c);
    res.json({ retencao_dias: config.satRetencaoDias, cameras: cams });
  } catch (e) { next(e); }
});

/** Últimos veículos (registros SAT por veículo). */
satRouter.get('/veiculos', async (req, res, next) => {
  try {
    const lim = Math.min(Number(req.query.limit) || 60, 500);
    const rows = await q(`SELECT ocorrido_em t, faixa, classe, velocidade vel, comprimento comp, headway_s hw, gap_s gap, headway_m hwm, gap_m gapm, fonte_hw fonte
                            FROM sat_passagens WHERE camera_id=? ORDER BY ocorrido_em DESC LIMIT ?`, [req.query.camera, lim]);
    res.json(rows.map((r) => ({ ...r, vel: r1(N(r.vel)), comp: r.comp == null ? null : Number(r.comp), hw: r.hw == null ? null : Number(r.hw), gap: r.gap == null ? null : Number(r.gap),
      hwm: r.hwm == null ? null : Number(r.hwm), gapm: r.gapm == null ? null : Number(r.gapm) })));
  } catch (e) { next(e); }
});

satRouter.get('/painel', async (req, res, next) => {
  try {
    const cam = await one("SELECT * FROM cameras WHERE id=? AND acesso='itscam_sat'", [req.query.camera]);
    if (!cam) return res.status(404).json({ erro: 'Câmera SAT não encontrada' });
    const de = new Date(req.query.de || new Date(new Date().setHours(0, 0, 0, 0)));
    const ate = new Date(req.query.ate || Date.now());
    const horas = (ate - de) / 3600000;
    const passo = horas <= 26 ? 900 : horas <= 8 * 24 + 1 ? 3600 : 86400; // 15 min · 1 h · 1 dia
    const faixas = cam.faixas || 1;
    const fFaixa = req.query.faixa ? Number(req.query.faixa) : null;
    const w = ['camera_id=?', 'inicio >= ?', 'inicio < ?'];
    const p = [cam.id, de, ate];
    if (fFaixa) { w.push('faixa=?'); p.push(fFaixa); }
    const W = w.join(' AND ');
    const nFx = fFaixa ? 1 : faixas;

    // totais
    const t = await one(`SELECT SUM(n) n, SUM(n_vel) nv, SUM(soma_vel) sv, SUM(soma_vel2) sv2, MAX(max_vel) mx, SUM(n_acima) ac, SUM(n_hw) nh, SUM(soma_hw) sh,
                                SUM(n_hw1) h1, SUM(n_hw2) h2, SUM(n_hw3) h3, SUM(n_hw5) h5, SUM(ocup_s) oc, MIN(inicio) ini, MAX(inicio) fim FROM sat_agregado WHERE ${W}`, p);
    const n = N(t.n), nv = N(t.nv), nh = N(t.nh);
    const vel = nv ? N(t.sv) / nv : null;
    const desvio = nv ? Math.sqrt(Math.max(0, N(t.sv2) / nv - vel * vel)) : null;
    const obsS = t.ini ? Math.max(300, (Math.min(ate, Date.now()) - Math.max(de, new Date(t.ini))) / 1000) : 0;

    // V85 e distribuição de velocidade pelos veículos individuais (dentro da retenção)
    const vp = [cam.id, de, ate, ...(fFaixa ? [fFaixa] : [])];
    const vels = (await q(`SELECT velocidade v FROM sat_passagens WHERE camera_id=? AND ocorrido_em >= ? AND ocorrido_em < ? ${fFaixa ? 'AND faixa=?' : ''} AND velocidade IS NOT NULL ORDER BY velocidade LIMIT 300000`, vp)).map((r) => Number(r.v));
    const histVel = [];
    for (let b = 0; b < 160; b += 10) histVel.push({ de: b, n: vels.filter((v) => v >= b && (b === 150 ? true : v < b + 10)).length });

    // série no tempo, por categoria
    const serieRows = await q(`SELECT FLOOR(UNIX_TIMESTAMP(inicio)/${passo})*${passo} b, classe, SUM(n) n, SUM(n_vel) nv, SUM(soma_vel) sv, SUM(ocup_s) oc, SUM(n_hw) nh, SUM(n_hw2) h2, SUM(n_acima) ac
                                 FROM sat_agregado WHERE ${W} GROUP BY b, classe ORDER BY b`, p);
    const mapa = new Map();
    for (const r of serieRows) {
      const b = Number(r.b) * 1000;
      const s = mapa.get(b) || { t: b, n: 0, nv: 0, sv: 0, oc: 0, nh: 0, h2: 0, ac: 0, cat: { carro: 0, moto: 0, caminhao: 0, onibus: 0, nc: 0 } };
      s.n += N(r.n); s.nv += N(r.nv); s.sv += N(r.sv); s.oc += N(r.oc); s.nh += N(r.nh); s.h2 += N(r.h2); s.ac += N(r.ac);
      s.cat[CATEGORIA(Number(r.classe))] += N(r.n);
      mapa.set(b, s);
    }
    const serie = [...mapa.values()].map((s) => ({
      t: s.t, n: s.n, cat: s.cat, vel: s.nv ? r1(s.sv / s.nv) : null,
      ocupacao: r1((s.oc / (passo * nFx)) * 100), colados2: s.nh ? r1((s.h2 / s.nh) * 100) : null, acima: s.nv ? r1((s.ac / s.nv) * 100) : null,
    }));

    // por faixa e por classe
    const porFaixa = (await q(`SELECT faixa, SUM(n) n, SUM(n_vel) nv, SUM(soma_vel) sv, SUM(n_hw) nh, SUM(n_hw1) h1, SUM(n_hw2) h2, SUM(soma_hw) sh, SUM(ocup_s) oc, SUM(n_acima) ac,
                                      SUM(CASE WHEN classe IN (3,4,8) THEN n ELSE 0 END) pes
                                 FROM sat_agregado WHERE camera_id=? AND inicio >= ? AND inicio < ? GROUP BY faixa ORDER BY faixa`, [cam.id, de, ate]))
      .map((r) => ({ faixa: r.faixa, n: N(r.n), vel: N(r.nv) ? r1(N(r.sv) / N(r.nv)) : null, colados1: N(r.nh) ? r1((N(r.h1) / N(r.nh)) * 100) : null,
        colados2: N(r.nh) ? r1((N(r.h2) / N(r.nh)) * 100) : null, headway: N(r.nh) ? r1(N(r.sh) / N(r.nh)) : null, ocupacao: obsS ? r1((N(r.oc) / obsS) * 100) : null,
        acima: N(r.nv) ? r1((N(r.ac) / N(r.nv)) * 100) : null, pesados: N(r.pes) }));
    const porClasse = (await q(`SELECT classe, SUM(n) n, SUM(n_vel) nv, SUM(soma_vel) sv, SUM(n_hw) nh, SUM(n_hw2) h2 FROM sat_agregado WHERE ${W} GROUP BY classe ORDER BY n DESC`, p))
      .map((r) => ({ classe: r.classe, nome: CLASSES[r.classe], categoria: CATEGORIA(r.classe), n: N(r.n), vel: N(r.nv) ? r1(N(r.sv) / N(r.nv)) : null, colados2: N(r.nh) ? r1((N(r.h2) / N(r.nh)) * 100) : null }));
    const pesTotal = porFaixa.reduce((a, f) => a + f.pesados, 0);
    const pesEsq = faixas >= 2 ? (porFaixa.find((f) => f.faixa === faixas)?.pesados || 0) : 0;

    // headway: distribuição (somas acumuladas: <1, <2, <3, <5, resto)
    const hist = nh ? [
      { rot: '< 1 s', n: N(t.h1) }, { rot: '1–2 s', n: N(t.h2) - N(t.h1) }, { rot: '2–3 s', n: N(t.h3) - N(t.h2) },
      { rot: '3–5 s', n: N(t.h5) - N(t.h3) }, { rot: '≥ 5 s', n: nh - N(t.h5) },
    ] : [];

    // quedas bruscas de velocidade (fila / onda de choque): intervalos de 5 min com média < 60% das 3 anteriores
    const cinco = (await q(`SELECT inicio, SUM(n) n, SUM(n_vel) nv, SUM(soma_vel) sv FROM sat_agregado WHERE ${W} GROUP BY inicio ORDER BY inicio LIMIT 5000`, p))
      .map((r) => ({ t: new Date(r.inicio).getTime(), n: N(r.n), vel: N(r.nv) ? N(r.sv) / N(r.nv) : null }));
    const quedas = [];
    for (let i = 3; i < cinco.length; i++) {
      const base = cinco.slice(i - 3, i).filter((x) => x.vel != null && x.n >= 3);
      const c = cinco[i];
      if (base.length < 2 || c.vel == null || c.n < 3) continue;
      const ref = base.reduce((a, x) => a + x.vel, 0) / base.length;
      if (c.vel < ref * 0.6 && ref - c.vel >= 15) quedas.push({ t: c.t, de: r1(ref), para: r1(c.vel), n: c.n });
    }

    // fluxo × velocidade (por faixa, a cada 5 min) e calor hora × dia da semana
    const fv = (await q(`SELECT faixa, SUM(n) n, SUM(n_vel) nv, SUM(soma_vel) sv FROM sat_agregado WHERE camera_id=? AND inicio >= ? AND inicio < ? GROUP BY inicio, faixa LIMIT 4000`, [cam.id, de, ate]))
      .filter((r) => N(r.nv)).map((r) => ({ faixa: r.faixa, fluxo: N(r.n) * 12, vel: r1(N(r.sv) / N(r.nv)) }));
    const calor = horas > 30 ? (await q(`SELECT DAYOFWEEK(inicio) d, HOUR(inicio) h, SUM(n) n, SUM(n_vel) nv, SUM(soma_vel) sv FROM sat_agregado WHERE ${W} GROUP BY d, h`, p))
      .map((r) => ({ d: r.d, h: r.h, n: N(r.n), vel: N(r.nv) ? r1(N(r.sv) / N(r.nv)) : null })) : [];

    // nível de serviço por hora do dia, acumulado do período: cada intervalo de 15 min com veículos vira um nível (A–F)
    const q15 = await q(`SELECT FLOOR(UNIX_TIMESTAMP(inicio)/900) b, HOUR(MIN(inicio)) h, DATE(MIN(inicio)) d, SUM(n) n, SUM(n_vel) nv, SUM(soma_vel) sv
                           FROM sat_agregado WHERE ${W} GROUP BY b`, p);
    const ph = Array.from({ length: 24 }, (_, h) => ({ h, niveis: { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 }, intervalos: 0, n: 0, nv: 0, sv: 0, dens: 0, piorDens: 0, dias: new Set() }));
    for (const r of q15) {
      const nn = N(r.n), nvv = N(r.nv);
      if (!nvv) continue;
      const v = N(r.sv) / nvv;
      if (!v) continue;
      const dens = (nn * 4) / nFx / v;
      const H = ph[Number(r.h)];
      H.niveis[nivelServico(dens)] += 1; H.intervalos += 1; H.n += nn; H.nv += nvv; H.sv += N(r.sv); H.dens += dens;
      H.piorDens = Math.max(H.piorDens, dens); H.dias.add(String(r.d));
    }
    const nivelHora = ph.map((H) => {
      const dm = H.intervalos ? H.dens / H.intervalos : null;
      return {
        h: H.h, intervalos: H.intervalos, dias: H.dias.size, niveis: H.niveis,
        veic_h: H.intervalos ? Math.round(H.n / (H.intervalos / 4)) : null, // média de veículos por hora (todas as faixas filtradas)
        vel: H.nv ? r1(H.sv / H.nv) : null, densidade: r1(dm), nivel: dm == null ? null : nivelServico(dm),
        pior_nivel: H.intervalos ? nivelServico(H.piorDens) : null,
      };
    });
    const comDado = nivelHora.filter((x) => x.intervalos);
    const piorHora = comDado.length ? comDado.reduce((a, b) => (b.densidade > a.densidade ? b : a)).h : null;
    const melhorHora = comDado.length ? comDado.reduce((a, b) => (b.densidade < a.densidade ? b : a)).h : null;

    // infrações por mil veículos: infrações das câmeras a até 3 km desta, no mesmo período
    let infr = null;
    if (cam.latitude != null && n) {
      const outras = (await q("SELECT id, latitude, longitude FROM cameras WHERE acesso <> 'itscam_sat' AND latitude IS NOT NULL"))
        .filter((c) => distKm({ lat: Number(cam.latitude), lng: Number(cam.longitude) }, { lat: Number(c.latitude), lng: Number(c.longitude) }) <= 3);
      if (outras.length) {
        // só o tempo em que o SAT tinha dados (senão infrações de antes da câmera SAT entram na conta)
        const desde = new Date(Math.max(de.getTime(), new Date(t.ini).getTime()));
        const r = await one(`SELECT COUNT(*) n FROM eventos e JOIN analiticos a ON a.chave=e.chave WHERE a.infracao=1 AND e.camera_id IN (?) AND e.ocorrido_em >= ? AND e.ocorrido_em < ?`, [outras.map((c) => c.id), desde, ate]);
        infr = { n: N(r.n), por_mil: r1((N(r.n) / n) * 1000), cameras: outras.length };
      }
    }

    const ag = await agora(cam);
    res.json({
      camera: { id: cam.id, codigo: cam.codigo, nome: cam.nome, faixas, limite_kmh: cam.limite_kmh, zona_m: cam.zona_m != null ? Number(cam.zona_m) : null },
      periodo: { de, ate, passo }, retencao_dias: config.satRetencaoDias, agora: ag,
      kpis: {
        n, vel: r1(vel), v85: quantil(vels, 0.85), desvio: r1(desvio), max: t.mx != null ? Number(t.mx) : null,
        acima: nv && cam.limite_kmh ? r1((N(t.ac) / nv) * 100) : null,
        ocupacao: obsS ? r1((N(t.oc) / (obsS * nFx)) * 100) : null,
        headway: nh ? r1(N(t.sh) / nh) : null, colados1: nh ? r1((N(t.h1) / nh) * 100) : null, colados2: nh ? r1((N(t.h2) / nh) * 100) : null,
        pesados_esquerda: pesTotal ? r1((pesEsq / pesTotal) * 100) : null, pesados: pesTotal, quedas: quedas.length, infracoes: infr,
        vels_amostra: vels.length,
      },
      serie, porFaixa, porClasse, hist, histVel, quedas: quedas.slice(-30).reverse(), fluxoVel: fv, calor,
      nivelHora: { horas: nivelHora, pior: piorHora, melhor: melhorHora },
    });
  } catch (e) { next(e); }
});
