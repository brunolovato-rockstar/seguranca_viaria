// Trechos de velocidade média: cadastro (admin) e números para o monitoramento e o mapa.
import express from 'express';
import { q, one } from '../db.js';
import { requireAdmin } from '../auth.js';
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
    res.json(ts.map((t) => {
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
        dentro: Number(passA.find((x) => x.trecho_id === t.id)?.n || 0),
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

trechosRouter.post('/', requireAdmin, async (req, res, next) => {
  try {
    const t = validar(req.body || {});
    if (typeof t === 'string') return res.status(400).json({ erro: t });
    const r = await q('INSERT INTO trechos SET ?', [t]);
    await carregarTrechos(true);
    res.json(await one('SELECT * FROM trechos WHERE id=?', [r.insertId]));
  } catch (e) { next(e); }
});

trechosRouter.put('/:id', requireAdmin, async (req, res, next) => {
  try {
    const t = validar(req.body || {});
    if (typeof t === 'string') return res.status(400).json({ erro: t });
    await q('UPDATE trechos SET ? WHERE id=?', [t, req.params.id]);
    await carregarTrechos(true);
    res.json(await one('SELECT * FROM trechos WHERE id=?', [req.params.id]));
  } catch (e) { next(e); }
});

trechosRouter.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    await q('DELETE FROM trechos WHERE id=?', [req.params.id]);
    await carregarTrechos(true);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
