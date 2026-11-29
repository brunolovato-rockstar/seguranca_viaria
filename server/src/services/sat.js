// SAT · análise de tráfego. A ITSCAM no modo SAT manda, por veículo: faixa, classe, velocidade, comprimento e o
// instante da passagem (Cliente REST API, corpo { id, cameraSerial, vehicles:[...] } — o mesmo do ITSCAMPRO).
// Headway e gap: usa os da câmera quando vierem (LightTrack v2 manda no veículo de trás); senão calcula aqui,
// comparando com o veículo anterior da mesma faixa.
import { config } from '../config.js';
import { q, one } from '../db.js';
import { broadcast } from '../ws.js';
import { getAnalitico, loadCatalog } from './ingest.js';
import { contarOcorrencia } from './laboratorio.js';

export const CLASSES = ['Não classificado', 'Carro', 'Moto', 'Caminhão', 'Ônibus', 'Pickup', 'SUV', 'Van', 'Reboque'];
const NOME_CLASSE = { unknown: 0, car: 1, motorcycle: 2, motor: 2, truck: 3, bus: 4, pickup: 5, suv: 6, van: 7, tow: 8 };
export const PESADO = new Set([3, 4, 8]);
/** As 4 categorias do Termo de Referência (DNIT/ANTT): Carro, Moto, Caminhão, Ônibus. */
export const CATEGORIA = (c) => (c === 2 ? 'moto' : c === 3 || c === 8 ? 'caminhao' : c === 4 ? 'onibus' : c === 0 ? 'nc' : 'carro');

const ZONA_PADRAO_M = 4.5; // zona de detecção (laço virtual) quando o cadastro não informa
const ultimo = new Map();  // `${camera}|${faixa}` → { t, comp, vel } do último veículo da faixa

const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
const classeDe = (v) => {
  if (typeof v === 'number' || /^\d+$/.test(String(v))) { const n = Number(v); return n >= 0 && n <= 8 ? n : 0; }
  return NOME_CLASSE[String(v || '').toLowerCase()] ?? 0;
};

/** Procura headway/gap em segundos e em metros no bloco "sat" da câmera, aceitando os nomes que vierem. */
function espacamentoDaCamera(v) {
  const out = {};
  const olhar = (o) => {
    if (!o || typeof o !== 'object') return;
    for (const [k, val] of Object.entries(o)) {
      if (val && typeof val === 'object') { olhar(val); continue; }
      const x = num(val);
      if (x == null) continue;
      const key = k.toLowerCase();
      const tipo = /headway/.test(key) ? 'headway' : /gap/.test(key) ? 'gap' : null;
      if (!tipo) continue;
      const metros = /(_m$|meter|metro|dist)/.test(key);
      const ms = /_ms$/.test(key);
      if (metros) out[`${tipo}_m`] ??= x;
      else out[`${tipo}_s`] ??= ms ? x / 1000 : x;
    }
  };
  olhar(v.sat);
  olhar({ headway: v.headway, gap: v.gap, headway_s: v.headway_s, gap_s: v.gap_s, headway_m: v.headway_m, gap_m: v.gap_m });
  return out;
}

/** Corpo da câmera → lista de veículos (formato do preset SAT, ou o corpo padrão com recognitionList). */
export function veiculosDoCorpo(body) {
  let vs = Array.isArray(body.vehicles) ? body.vehicles : null;
  if (!vs && Array.isArray(body.recognitionList)) {
    vs = body.recognitionList.filter((r) => r.vehicleInfo?.sat).map((r) => ({
      lane: r.lane ?? r.vehicleInfo.lane, vehicleType: r.vehicleInfo.vehicleType, speed: r.vehicleInfo.sat.speed_kmh,
      length: r.vehicleInfo.sat.length_m, vehicleTypeProbability: r.vehicleInfo.vehicleTypeProbability, eventTime: r.vehicleInfo.sat.event_time, sat: r.vehicleInfo.sat,
    }));
  }
  return (vs || []).map((v, idx) => {
    const t = v.eventTime ? new Date(v.eventTime) : null;
    return {
      idx, t: t && !Number.isNaN(t.getTime()) ? t : null,
      faixa: Math.max(1, Math.min(8, Number(v.lane) || 1)),
      classe: classeDe(v.vehicleType),
      vel: num(v.speed), comp: num(v.length), conf: num(v.vehicleTypeProbability),
      cam: espacamentoDaCamera(v),
    };
  }).filter((v) => v.t).sort((a, b) => a.t - b.t);
}

async function anteriorDaFaixa(camId, faixa) {
  const k = `${camId}|${faixa}`;
  if (ultimo.has(k)) return ultimo.get(k);
  const r = await one('SELECT ocorrido_em, comprimento, velocidade FROM sat_passagens WHERE camera_id=? AND faixa=? ORDER BY ocorrido_em DESC LIMIT 1', [camId, faixa]);
  const v = r ? { t: new Date(r.ocorrido_em), comp: num(r.comprimento), vel: num(r.velocidade) } : null;
  ultimo.set(k, v);
  return v;
}

const inicio5 = (t) => new Date(Math.floor(t.getTime() / 300000) * 300000);

/** Grava um envio da câmera SAT. Devolve quantos veículos eram novos (reenvios não contam duas vezes). */
export async function ingestSat(cam, body) {
  await loadCatalog();
  const vs = veiculosDoCorpo(body);
  const lote = num(body.id ?? body.registerId);
  const zona = num(cam.zona_m) ?? ZONA_PADRAO_M;
  const novos = [];
  for (const v of vs) {
    // espaçamento: o da câmera quando vier; senão o calculado com o veículo anterior da mesma faixa
    let hw = v.cam.headway_s ?? null, gap = v.cam.gap_s ?? null, hwm = v.cam.headway_m ?? null, gapm = v.cam.gap_m ?? null;
    let fonte = hw != null || gap != null ? 'camera' : null;
    const ant = await anteriorDaFaixa(cam.id, v.faixa);
    if (hw == null && ant && v.t > ant.t && v.t - ant.t < 300000) {
      hw = (v.t - ant.t) / 1000;
      if (ant.comp && ant.vel > 0) gap = Math.max(0, hw - ant.comp / (ant.vel / 3.6));
      fonte = 'servidor';
    }
    if (hw != null && hwm == null && v.vel > 0) hwm = hw * (v.vel / 3.6);
    if (gap != null && gapm == null && v.vel > 0) gapm = gap * (v.vel / 3.6);
    if (!ant || v.t > ant.t) ultimo.set(`${cam.id}|${v.faixa}`, { t: v.t, comp: v.comp, vel: v.vel });

    const r = await q(`INSERT IGNORE INTO sat_passagens (camera_id, ocorrido_em, faixa, classe, velocidade, comprimento, confianca, headway_s, gap_s, headway_m, gap_m, fonte_hw, lote_id, idx)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [cam.id, v.t, v.faixa, v.classe, v.vel, v.comp, v.conf, hw, gap, hwm, gapm, fonte, lote, v.idx]);
    if (!r.affectedRows) continue; // reenvio do mesmo lote: já contado

    const ocup = v.vel > 0 && v.comp != null ? Math.min(300, (v.comp + zona) / (v.vel / 3.6)) : 0;
    const acima = cam.limite_kmh && v.vel != null && v.vel > cam.limite_kmh ? 1 : 0;
    const temVel = v.vel != null ? 1 : 0;
    const h = hw != null ? 1 : 0;
    await q(`INSERT INTO sat_agregado (camera_id, inicio, faixa, classe, n, n_vel, soma_vel, soma_vel2, max_vel, n_acima, n_hw, soma_hw, n_hw1, n_hw2, n_hw3, n_hw5, ocup_s, soma_comp)
             VALUES (?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE n=n+1, n_vel=n_vel+VALUES(n_vel), soma_vel=soma_vel+VALUES(soma_vel), soma_vel2=soma_vel2+VALUES(soma_vel2),
               max_vel=GREATEST(COALESCE(max_vel,0), COALESCE(VALUES(max_vel),0)), n_acima=n_acima+VALUES(n_acima), n_hw=n_hw+VALUES(n_hw), soma_hw=soma_hw+VALUES(soma_hw),
               n_hw1=n_hw1+VALUES(n_hw1), n_hw2=n_hw2+VALUES(n_hw2), n_hw3=n_hw3+VALUES(n_hw3), n_hw5=n_hw5+VALUES(n_hw5), ocup_s=ocup_s+VALUES(ocup_s), soma_comp=soma_comp+VALUES(soma_comp)`,
      [cam.id, inicio5(v.t), v.faixa, v.classe, temVel, v.vel || 0, (v.vel || 0) ** 2, v.vel, acima, h, hw || 0,
        h && hw < 1 ? 1 : 0, h && hw < 2 ? 1 : 0, h && hw < 3 ? 1 : 0, h && hw < 5 ? 1 : 0, ocup, v.comp || 0]);

    // analíticos em laboratório calculados sobre o SAT (só contam quando Habilitado = Sim)
    const dist = getAnalitico('distancia_seg');
    if (dist?.ativo && hw != null && hw < 1 && v.vel >= 60) contarOcorrencia('distancia_seg');
    const fx = getAnalitico('faixa_direita');
    if (fx?.ativo && PESADO.has(v.classe) && (cam.faixas || 1) >= 2 && v.faixa === cam.faixas) contarOcorrencia('faixa_direita');

    novos.push({ t: v.t, faixa: v.faixa, classe: v.classe, vel: v.vel, comp: v.comp, hw, gap, hwm, gapm, fonte });
  }
  if (novos.length) broadcast('sat', { camera_id: cam.id, veiculos: novos.slice(-20) });
  return { recebidos: vs.length, novos: novos.length };
}

/** Apaga os veículos individuais mais antigos que a retenção (os agregados de 5 min continuam). */
export async function limparSat() {
  for (let i = 0; i < 50; i++) {
    const r = await q('DELETE FROM sat_passagens WHERE ocorrido_em < DATE_SUB(NOW(), INTERVAL ? DAY) LIMIT 20000', [config.satRetencaoDias]);
    if (r.affectedRows < 20000) break;
  }
  await q('DELETE FROM sat_agregado WHERE inicio < DATE_SUB(NOW(), INTERVAL 400 DAY)');
}
export function iniciarLimpezaSat() {
  const roda = () => limparSat().catch((e) => console.error('[SAT] limpeza:', e.message));
  setTimeout(roda, 30000);
  setInterval(roda, 3600000).unref();
}
