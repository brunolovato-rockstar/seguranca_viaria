// Trechos de velocidade média: cadastro (admin) e números para o monitoramento e o mapa.
import express from 'express';
import { q, one } from '../db.js';
import { exige } from '../auth.js';
import { carregarTrechos } from '../services/velocidadeMedia.js';

export const trechosRouter = express.Router();

const N = (v) => (v == null ? null : Number(v));
const p85 = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(0.85 * s.length) - 1)];
};
const media = (arr) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : null);
const parseGeo = (g) => { try { return typeof g === 'string' ? JSON.parse(g) : g; } catch { return null; } };

const quantil = (arr, f) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(f * s.length) - 1)]; };

/**
 * Tempo de percurso de referência, pelos pares das últimas 6 h:
 *  tipico = mediana; ref = P95 × 1,25 (quem passou em A há mais que isso quase certamente saiu da via).
 * Sem dados suficientes: tempo no limite da via e o tempo máximo do trecho.
 */
async function temposDoTrecho(t) {
  const tempos = (await q('SELECT tempo_s FROM trecho_pares WHERE trecho_id=? AND saida_em >= DATE_SUB(NOW(), INTERVAL 6 HOUR)', [t.id])).map((r) => Number(r.tempo_s));
  const noLimite = (t.distancia_m / (t.limite_kmh / 3.6));
  if (tempos.length < 5) return { tipico: Math.round(noLimite), ref: t.tempo_max_min * 60, base: tempos.length };
  return { tipico: Math.round(quantil(tempos, 0.5)), ref: Math.round(Math.min(t.tempo_max_min * 60, Math.max(60, quantil(tempos, 0.95) * 1.25))), base: tempos.length };
}

/** Passagens em A ainda sem par, dentro do tempo de referência: os veículos "a caminho" de B. */
async function aCaminho(t, refS, lista = false, velMin = 0) {
  const sql = `FROM passagens p WHERE p.camera_id=? AND p.ocorrido_em >= DATE_SUB(NOW(3), INTERVAL ? SECOND)
                 AND NOT EXISTS (SELECT 1 FROM trecho_pares x WHERE x.trecho_id=? AND x.entrada_id=p.id)`;
  if (!lista) return Number((await one(`SELECT COUNT(*) n ${sql}`, [t.cam_entrada_id, refS, t.id])).n);
  // velMin: só quem passou em A acima dessa velocidade (potenciais infratores da velocidade média)
  return q(`SELECT p.id, p.placa, p.ocorrido_em, p.tipo_veiculo, p.velocidade, p.faixa ${sql} ${velMin ? 'AND p.velocidade >= ?' : ''}
            ORDER BY p.ocorrido_em DESC LIMIT 1000`, [t.cam_entrada_id, refS, t.id, ...(velMin ? [velMin] : [])]);
}
const FAIXAS_VEL = [80, 90, 100, 110, 120];

trechosRouter.get('/:id/a-caminho', async (req, res, next) => {
  try {
    const t = await one('SELECT * FROM trechos WHERE id=?', [req.params.id]);
    if (!t) return res.status(404).json({ erro: 'Trecho não encontrado' });
    const tm = await temposDoTrecho(t);
    const agora = Date.now();
    const velMin = Math.max(0, Number(req.query.vel_min) || 0);
    const lista = await aCaminho(t, tm.ref, true, velMin);
    // quantos a caminho passaram em A acima de cada velocidade (para os botões do filtro)
    const c = await one(`SELECT COUNT(*) n, SUM(p.velocidade IS NOT NULL) com_vel, ${FAIXAS_VEL.map((v) => `SUM(p.velocidade >= ${v}) v${v}`).join(', ')}
                           FROM passagens p WHERE p.camera_id=? AND p.ocorrido_em >= DATE_SUB(NOW(3), INTERVAL ? SECOND)
                            AND NOT EXISTS (SELECT 1 FROM trecho_pares x WHERE x.trecho_id=? AND x.entrada_id=p.id)`, [t.cam_entrada_id, tm.ref, t.id]);
    res.json({
      tempo_tipico_s: tm.tipico, tempo_ref_s: tm.ref, vel_min: velMin,
      total: Number(c.n || 0), com_velocidade: Number(c.com_vel || 0),
      acima: Object.fromEntries(FAIXAS_VEL.map((v) => [v, Number(c[`v${v}`] || 0)])),
      veiculos: lista.map((p) => ({ id: p.id, placa: p.placa, tipo: p.tipo_veiculo, em: p.ocorrido_em, vel_a: p.velocidade == null ? null : Number(p.velocidade),
        faixa: p.faixa, decorrido_s: Math.round((agora - new Date(p.ocorrido_em)) / 1000) })),
    });
  } catch (e) { next(e); }
});

trechosRouter.get('/', async (req, res, next) => {
  try {
    const ts = await q(`SELECT t.*, ce.codigo ent_codigo, ce.nome ent_nome, ce.latitude ent_lat, ce.longitude ent_lng,
                               cs.codigo sai_codigo, cs.nome sai_nome, cs.latitude sai_lat, cs.longitude sai_lng
                          FROM trechos t JOIN cameras ce ON ce.id=t.cam_entrada_id JOIN cameras cs ON cs.id=t.cam_saida_id ORDER BY t.nome`);
    const pares = await q('SELECT trecho_id, vel_media, tempo_s, excesso, evento_id, saida_em FROM trecho_pares WHERE saida_em >= CURDATE()');
    const passA = await q(`SELECT t.id trecho_id, COUNT(*) n FROM trechos t JOIN passagens p ON p.camera_id=t.cam_entrada_id
                            WHERE p.ocorrido_em >= DATE_SUB(NOW(), INTERVAL t.tempo_max_min MINUTE)
                              AND NOT EXISTS (SELECT 1 FROM trecho_pares x WHERE x.trecho_id=t.id AND x.entrada_id=p.id) GROUP BY t.id`);
    const lidasA = await q(`SELECT t.id trecho_id, COUNT(*) n FROM trechos t JOIN passagens p ON p.camera_id=t.cam_entrada_id
                             WHERE p.ocorrido_em >= CURDATE() GROUP BY t.id`);
    const agora = Date.now();
    const extra = new Map();
    for (const t of ts) { const tm = await temposDoTrecho(t); extra.set(t.id, { ...tm, dentro: await aCaminho(t, tm.ref) }); }
    res.json(ts.map((t) => {
      const ex = extra.get(t.id);
      const ps = pares.filter((p) => p.trecho_id === t.id);
      const v = ps.map((p) => Number(p.vel_media));
      const rec = ps.filter((p) => agora - new Date(p.saida_em) < 15 * 60000);
      const lidas = Number(lidasA.find((x) => x.trecho_id === t.id)?.n || 0);
      return {
        ...t,
        geometria: parseGeo(t.geometria),
        ent_lat: N(t.ent_lat), ent_lng: N(t.ent_lng), sai_lat: N(t.sai_lat), sai_lng: N(t.sai_lng),
        hoje: {
          pares: ps.length,
          infracoes: ps.filter((p) => p.evento_id).length,
          excessos: ps.filter((p) => p.excesso).length,
          media: media(v),
          v85: p85(v),
          max: v.length ? Math.max(...v) : null,
          lidas_entrada: lidas,
          taxa_pareamento: lidas ? Math.round((ps.length / lidas) * 100) : null,
        },
        recente: { n: rec.length, media: media(rec.map((p) => Number(p.vel_media))), tempo_medio: media(rec.map((p) => Number(p.tempo_s))) },
        dentro: ex.dentro,                                                   // a caminho de B (dentro do tempo normal de percurso)
        aguardando: Number(passA.find((x) => x.trecho_id === t.id)?.n || 0), // todas as placas de A sem par, até o tempo máximo
        tempo_tipico_s: ex.tipico,
        tempo_ref_s: ex.ref,
        tempos_base: ex.base,
      };
    }));
  } catch (e) { next(e); }
});

trechosRouter.get('/:id/pares', async (req, res, next) => {
  try {
    const lim = Math.min(Number(req.query.limit) || 50, 500);
    const rows = await q(`SELECT x.*, pe.placa placa_entrada FROM trecho_pares x LEFT JOIN passagens pe ON pe.id=x.entrada_id
                           WHERE x.trecho_id=? ORDER BY x.saida_em DESC LIMIT ?`, [req.params.id, lim]);
    res.json(rows.map((r) => ({ ...r, vel_media: Number(r.vel_media), tempo_s: Number(r.tempo_s) })));
  } catch (e) { next(e); }
});

// detalhe de um veículo pareado (mesmo sem infração): as duas passagens e as fotos que ainda existirem
trechosRouter.get('/pares/:id', async (req, res, next) => {
  try {
    const par = await one(`SELECT x.*, t.nome trecho_nome, t.rodovia, t.distancia_m, t.limite_kmh, t.tolerancia_kmh, t.tempo_max_min,
                                  t.cam_entrada_id, t.cam_saida_id
                             FROM trecho_pares x JOIN trechos t ON t.id=x.trecho_id WHERE x.id=?`, [req.params.id]);
    if (!par) return res.status(404).json({ erro: 'Par não encontrado' });
    const maxMin = Math.max(30, ...(await q('SELECT tempo_max_min FROM trechos WHERE ativo=1')).map((r) => r.tempo_max_min)) + 15;
    const passagem = async (id, camId) => {
      const p = await one(`SELECT p.*, c.codigo camera_codigo, c.nome camera_nome FROM passagens p JOIN cameras c ON c.id=p.camera_id WHERE p.id=?`, [id]);
      const cam = p ? null : await one('SELECT codigo camera_codigo, nome camera_nome FROM cameras WHERE id=?', [camId]);
      if (!p) return { apagada: true, ...cam };
      let imagens = [];
      if (p.evento_id) imagens = (await q('SELECT caminho FROM evento_imagens WHERE evento_id=? ORDER BY id', [p.evento_id])).map((i) => '/media/' + i.caminho);
      else {
        const f = typeof p.fotos_tmp === 'string' ? JSON.parse(p.fotos_tmp) : p.fotos_tmp;
        imagens = (f || []).map((i) => '/media/' + i.caminho);
      }
      return {
        id: p.id, placa: p.placa, em: p.ocorrido_em, faixa: p.faixa, tipo_veiculo: p.tipo_veiculo, marca: p.marca, cor_veiculo: p.cor_veiculo,
        confianca: p.placa_confianca, camera_codigo: p.camera_codigo, camera_nome: p.camera_nome, evento_id: p.evento_id, imagens,
        foto_ate: !p.evento_id && imagens.length ? new Date(new Date(p.ocorrido_em).getTime() + maxMin * 60000) : null,
      };
    };
    res.json({
      ...par, vel_media: Number(par.vel_media), tempo_s: Number(par.tempo_s),
      entrada: await passagem(par.entrada_id, par.cam_entrada_id),
      saida: await passagem(par.saida_id, par.cam_saida_id),
    });
  } catch (e) { next(e); }
});

// velocidade por faixa de 5 min (últimas 2 h) para o gráfico do cartão
trechosRouter.get('/:id/serie', async (req, res, next) => {
  try {
    const rows = await q(`SELECT FLOOR(UNIX_TIMESTAMP(saida_em)/300)*300 b, COUNT(*) n, AVG(vel_media) media, SUM(excesso) exc
                            FROM trecho_pares WHERE trecho_id=? AND saida_em >= DATE_SUB(NOW(), INTERVAL 2 HOUR) GROUP BY b ORDER BY b`, [req.params.id]);
    res.json(rows.map((r) => ({ t: Number(r.b) * 1000, n: Number(r.n), media: Math.round(Number(r.media) * 10) / 10, exc: Number(r.exc) })));
  } catch (e) { next(e); }
});

function validar(b) {
  const t = {
    nome: String(b.nome || '').trim(),
    rodovia: String(b.rodovia || '').trim() || null,
    cam_entrada_id: Number(b.cam_entrada_id),
    cam_saida_id: Number(b.cam_saida_id),
    distancia_m: Math.round(Number(b.distancia_m)),
    limite_kmh: Math.round(Number(b.limite_kmh)),
    tolerancia_kmh: Math.round(Number(b.tolerancia_kmh ?? 7)),
    tempo_max_min: Math.round(Number(b.tempo_max_min ?? 30)),
    geometria: Array.isArray(b.geometria) && b.geometria.length > 1 ? JSON.stringify(b.geometria) : null,
    ativo: b.ativo === false || b.ativo === 0 ? 0 : 1,
  };
  if (!t.nome) return 'Informe o nome do trecho.';
  if (!t.cam_entrada_id || !t.cam_saida_id) return 'Escolha a câmera de entrada e a de saída.';
  if (t.cam_entrada_id === t.cam_saida_id) return 'Entrada e saída precisam ser câmeras diferentes.';
  if (!(t.distancia_m >= 100)) return 'Distância inválida (mínimo 100 m).';
  if (!(t.limite_kmh >= 10 && t.limite_kmh <= 200)) return 'Limite inválido.';
  if (!(t.tolerancia_kmh >= 0 && t.tolerancia_kmh <= 50)) return 'Tolerância inválida.';
  if (!(t.tempo_max_min >= 1 && t.tempo_max_min <= 720)) return 'Tempo máximo inválido.';
  return t;
}

trechosRouter.post('/', exige('velocidade_media', 'agir'), async (req, res, next) => {
  try {
    const t = validar(req.body || {});
    if (typeof t === 'string') return res.status(400).json({ erro: t });
    const r = await q('INSERT INTO trechos SET ?', [t]);
    await carregarTrechos(true);
    res.json(await one('SELECT * FROM trechos WHERE id=?', [r.insertId]));
  } catch (e) { next(e); }
});

trechosRouter.put('/:id', exige('velocidade_media', 'agir'), async (req, res, next) => {
  try {
    const t = validar(req.body || {});
    if (typeof t === 'string') return res.status(400).json({ erro: t });
    await q('UPDATE trechos SET ? WHERE id=?', [t, req.params.id]);
    await carregarTrechos(true);
    res.json(await one('SELECT * FROM trechos WHERE id=?', [req.params.id]));
  } catch (e) { next(e); }
});

trechosRouter.delete('/:id', exige('velocidade_media', 'agir'), async (req, res, next) => {
  try {
    await q('DELETE FROM trechos WHERE id=?', [req.params.id]);
    await carregarTrechos(true);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
