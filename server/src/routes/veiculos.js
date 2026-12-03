// Histórico de um veículo pela placa: todas as passagens e infrações, por câmera, por hora e linha do tempo.
import express from 'express';
import { q, one } from '../db.js';
import { EVENT_SELECT, attachImages } from '../services/ingest.js';

export const veiculosRouter = express.Router();

const limpa = (p) => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
const N = (v) => Number(v || 0);
const moda = (lista) => {
  const c = new Map();
  for (const v of lista) if (v) c.set(v, (c.get(v) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
};
const envolve = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { console.error('[veículos]', e); res.status(500).json({ erro: e.message }); }
};

/** Busca de placas (parcial): para o campo de busca sugerir enquanto digita. */
veiculosRouter.get('/', envolve(async (req, res) => {
  const t = limpa(req.query.q);
  if (t.length < 3) return res.json({ itens: [] });
  const itens = await q(`SELECT placa, COUNT(*) n, SUM(a.infracao=1) infracoes, MAX(e.ocorrido_em) ultima
                           FROM eventos e LEFT JOIN analiticos a ON a.chave=e.chave
                          WHERE e.placa LIKE ? GROUP BY placa ORDER BY (placa = ?) DESC, ultima DESC LIMIT 12`, [`%${t}%`, t]);
  res.json({ itens: itens.map((r) => ({ placa: r.placa, n: N(r.n), infracoes: N(r.infracoes), ultima: r.ultima })) });
}));

veiculosRouter.get('/:placa', envolve(async (req, res) => {
  const placa = limpa(req.params.placa);
  if (placa.length < 7) return res.status(400).json({ erro: 'Informe a placa completa (ex.: ABC1D23).' });

  // registros (infrações e leituras LPR salvas) desta placa
  const evs = await q(`${EVENT_SELECT} WHERE e.placa = ? ORDER BY e.ocorrido_em DESC, e.id DESC LIMIT 1000`, [placa]);
  await attachImages(evs);
  // passagens que não viraram registro (LPR não salvo): vêm da base da velocidade média, que guarda por pouco tempo
  const pass = await q(`SELECT p.id, p.camera_id, p.ocorrido_em, p.faixa, p.velocidade, p.tipo_veiculo, p.cor_veiculo, p.marca,
                               c.codigo AS camera_codigo, c.nome AS camera_nome, c.rodovia AS camera_rodovia, c.km AS camera_km
                          FROM passagens p JOIN cameras c ON c.id=p.camera_id
                         WHERE p.placa = ? AND p.evento_id IS NULL ORDER BY p.ocorrido_em DESC LIMIT 1000`, [placa]).catch(() => []);
  // placas que o agente corrigiu PARA esta (a câmera tinha lido outra coisa)
  const corrigidas = await one('SELECT COUNT(*) n FROM eventos WHERE placa = ? AND placa_ocr IS NOT NULL', [placa]);

  if (!evs.length && !pass.length) {
    const parecidas = await q(`SELECT placa, COUNT(*) n FROM eventos WHERE placa LIKE ? OR placa LIKE ? OR placa LIKE ?
                                GROUP BY placa ORDER BY n DESC LIMIT 8`, [`${placa.slice(0, 4)}%`, `%${placa.slice(3)}`, `${placa.slice(0, 3)}_${placa.slice(4)}`]);
    return res.json({ placa, encontrado: false, parecidas });
  }

  const itens = [
    ...evs.map((e) => ({ ...e, tipo_item: 'registro' })),
    ...pass.map((p) => ({ ...p, id: `p${p.id}`, tipo_item: 'passagem', chave: null, imagens: [] })),
  ].sort((a, b) => new Date(b.ocorrido_em) - new Date(a.ocorrido_em));

  const infr = evs.filter((e) => e.analitico_infracao === 1 || e.analitico_infracao === true || N(e.analitico_infracao) === 1);
  const porCam = new Map();
  for (const it of itens) {
    const c = porCam.get(it.camera_id) || { camera_id: it.camera_id, codigo: it.camera_codigo, nome: it.camera_nome, n: 0, infracoes: 0, ultima: null };
    c.n += 1;
    if (it.tipo_item === 'registro' && N(it.analitico_infracao) === 1) c.infracoes += 1;
    if (!c.ultima || new Date(it.ocorrido_em) > new Date(c.ultima)) c.ultima = it.ocorrido_em;
    porCam.set(it.camera_id, c);
  }
  const ids = [...porCam.keys()].filter(Boolean);
  if (ids.length) {
    const cams = await q(`SELECT id, latitude, longitude, rodovia, km FROM cameras WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
    for (const c of cams) Object.assign(porCam.get(c.id), { latitude: c.latitude == null ? null : Number(c.latitude), longitude: c.longitude == null ? null : Number(c.longitude), rodovia: c.rodovia, km: c.km == null ? null : Number(c.km) });
  }
  const porHora = Array.from({ length: 24 }, () => ({ n: 0, infracoes: 0 }));
  for (const it of itens) {
    const h = new Date(it.ocorrido_em).getHours();
    porHora[h].n += 1;
    if (it.tipo_item === 'registro' && N(it.analitico_infracao) === 1) porHora[h].infracoes += 1;
  }
  const porAn = new Map();
  for (const e of infr) {
    const a = porAn.get(e.chave) || { chave: e.chave, nome: e.analitico_nome, grupo: e.analitico_grupo, n: 0 };
    a.n += 1; porAn.set(e.chave, a);
  }
  const vels = itens.map((i) => i.velocidade).filter((v) => v != null).map(Number);

  res.json({
    placa, encontrado: true,
    identidade: {
      tipo: moda(itens.map((i) => i.tipo_veiculo)), marca: moda(itens.map((i) => i.marca)),
      modelo: moda(evs.map((i) => i.modelo)), cor: moda(itens.map((i) => i.cor_veiculo)),
      foto: evs.find((e) => e.imagens?.length)?.imagens.find((i) => i.tipo === 'evento' || i.tipo === 'composta')?.url || evs.find((e) => e.imagens?.length)?.imagens[0]?.url || null,
    },
    resumo: {
      total: itens.length, registros: evs.length, passagens_sem_registro: pass.length, infracoes: infr.length,
      validadas: infr.filter((e) => e.status_validacao === 'validado').length,
      aguardando: infr.filter((e) => e.status_validacao === 'aguardando').length,
      primeira: itens[itens.length - 1].ocorrido_em, ultima: itens[0].ocorrido_em,
      cameras: porCam.size, vel_media: vels.length ? Math.round(vels.reduce((a, b) => a + b, 0) / vels.length) : null,
      vel_max: vels.length ? Math.max(...vels) : null, placas_corrigidas: N(corrigidas?.n), limitado: evs.length >= 1000,
    },
    porCamera: [...porCam.values()].sort((a, b) => b.n - a.n),
    porHora, porAnalitico: [...porAn.values()].sort((a, b) => b.n - a.n),
    itens,
  });
}));
