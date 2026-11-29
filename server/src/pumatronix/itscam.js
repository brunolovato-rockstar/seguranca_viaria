// Receptor das câmeras Pumatronix ITSCAM (aba Equipamento > Servidores > Cliente REST API).
// A câmera faz POST para  http://<servidor>/itscam/<chave_envio>  com o corpo JSON padrão da câmera:
//   { cameraId, equipmentId, registerId, timestamp, latitude, longitude, recognitionList, imageList }
// recognitionList: [{ imageIndex, plateInfo:{plate, plateProbability[], plateBoundingBox[x,y,w,h]} } |
//                   { imageIndex, vehicleInfo:{vehicleType, vehicleBoundingBox, vehicleBrand, vehicleColor, ...} }]
// imageList: [ "<jpeg em base64>", ... ]   (uma por exposição; imageIndex aponta para ela)
import express from 'express';
import { q, one } from '../db.js';
import { ingest } from '../services/ingest.js';
import { tipoPt, corPt } from '../dahua/normalize.js';
import { marcarRecebido } from '../services/cameraManager.js';
import { ingestSat } from '../services/sat.js';

const amostraSat = new Map(); // guarda 1 envio SAT por minuto em Diagnóstico (para conferir os campos)

export const itscamRouter = express.Router();
itscamRouter.use(express.json({ limit: '60mb' }));

/** Largura e altura de um JPEG (lê o marcador SOF), para converter as caixas em pixels. */
export function jpegSize(buf) {
  let i = 2;
  while (i < buf.length - 9) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

const b64 = (s) => {
  const t = String(s || '').replace(/^data:image\/\w+;base64,/, '');
  return t.length > 100 ? Buffer.from(t, 'base64') : null;
};
const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
const semUnknown = (v) => (v && !/^unknown$/i.test(v) ? v : null);
const cap = (v) => (v ? v[0].toUpperCase() + v.slice(1) : v);

/** caixa [x,y,w,h] em pixels → [x1,y1,x2,y2] na escala 0..8191 usada pela tela do registro */
function caixa(bb, dim) {
  if (!Array.isArray(bb) || bb.length < 4 || !dim || !(bb[2] > 0)) return null;
  const [x, y, w, h] = bb.map(Number);
  return [x / dim.w, y / dim.h, (x + w) / dim.w, (y + h) / dim.h].map((v) => Math.round(Math.min(Math.max(v, 0), 1) * 8191));
}
const dentro = (pb, vb) => Array.isArray(pb) && Array.isArray(vb) && vb[2] > 0
  && pb[0] + pb[2] / 2 >= vb[0] && pb[0] + pb[2] / 2 <= vb[0] + vb[2] && pb[1] + pb[3] / 2 >= vb[1] && pb[1] + pb[3] / 2 <= vb[1] + vb[3];

/** Corpo da ITSCAM → uma leitura por placa (cada uma com a foto da sua exposição). */
export function fromItscam(body) {
  const recs = Array.isArray(body.recognitionList) ? body.recognitionList : [];
  const imgs = (Array.isArray(body.imageList) ? body.imageList : []).map(b64);
  let quando = body.timestamp ? new Date(body.timestamp) : new Date();
  if (Number.isNaN(quando.getTime()) || Math.abs(quando - Date.now()) > 7 * 86400000) quando = new Date(); // relógio da câmera muito errado: usa a hora de chegada
  const placas = recs.filter((r) => r.plateInfo?.plate);
  // corpo sem recognitionList (modelo antigo, só com "plate"): usa os campos do primeiro veículo
  if (!placas.length && body.plate) placas.push({ imageIndex: 0, plateInfo: { plate: body.plate, plateProbability: body.plateProbability, plateBoundingBox: body.plateBoundingBox } });
  const leituras = placas.map((r, n) => {
    const idx = Number(r.imageIndex) || 0;
    const veics = recs.filter((v) => v.vehicleInfo && (Number(v.imageIndex) || 0) === idx);
    const v = (veics.find((x) => dentro(r.plateInfo.plateBoundingBox, x.vehicleInfo.vehicleBoundingBox)) || (veics.length === 1 ? veics[0] : null))?.vehicleInfo || {};
    const probs = (Array.isArray(r.plateInfo.plateProbability) ? r.plateInfo.plateProbability : String(r.plateInfo.plateProbability || '').split(',')).map(Number).filter((x) => !Number.isNaN(x));
    const img = imgs[idx] || imgs[0] || null;
    const dim = img ? jpegSize(img) : null;
    return {
      codigo: 'ITSCAM_LPR',
      ocorrido_em: quando,
      placa: String(r.plateInfo.plate).toUpperCase().replace(/[^A-Z0-9]/g, '') || null,
      placa_confianca: probs.length ? Math.round(Math.min(...probs) * 100) : null,
      tipo_veiculo: tipoPt(semUnknown(v.vehicleType)) || null,
      marca: cap(semUnknown(v.vehicleBrand)) || null,
      modelo: cap(semUnknown(v.vehicleModel)) || null,
      cor_veiculo: corPt(semUnknown(v.vehicleColor)) || null,
      velocidade: null,
      faixa: num(body.faixa ?? body.lane),
      sentido: body.sentido || null,
      bbox: caixa(v.vehicleBoundingBox, dim) || caixa(r.plateInfo.plateBoundingBox, dim),
      dados: { itscam: { registerId: body.registerId, cameraId: body.cameraId, equipmentId: body.equipmentId, leitura: n + 1, de: placas.length } },
      imagens: img ? [{ tipo: 'evento', buf: img }] : [],
    };
  });
  // a mesma placa lida em mais de uma exposição do mesmo envio: fica a leitura de maior confiança
  const porPlaca = new Map();
  for (const l of leituras) {
    if (!l.placa) continue;
    const ja = porPlaca.get(l.placa);
    if (!ja || (l.placa_confianca ?? 0) > (ja.placa_confianca ?? 0)) porPlaca.set(l.placa, l);
  }
  const unicas = [...porPlaca.values()];
  unicas.forEach((l, i) => { l.dados.itscam.leitura = i + 1; l.dados.itscam.de = unicas.length; l.dados.itscam.exposicoes = imgs.length; });
  return unicas;
}

itscamRouter.get('/:chave', async (req, res) => { // para o técnico testar a URL no navegador
  const cam = await one('SELECT codigo, nome FROM cameras WHERE chave_envio=?', [req.params.chave]);
  res.status(cam ? 200 : 404).json(cam ? { ok: true, camera: cam.codigo, nome: cam.nome, mensagem: 'Endereço correto. Configure a câmera para enviar POST para esta URL.' } : { ok: false, erro: 'Chave não encontrada' });
});

async function receber(req, res) {
  const cam = await one('SELECT * FROM cameras WHERE chave_envio=?', [req.params.chave]);
  const body = req.body || {};
  const resumo = JSON.stringify(body, (k, v) => (k === 'imageList' && Array.isArray(v) ? v.map((s) => `<jpeg base64 ${String(s).length} chars>`) : v));
  if (!cam) {
    await q("INSERT INTO eventos_brutos (origem, codigo, payload, erro) VALUES ('itscam', 'ITSCAM', ?, 'Chave de envio desconhecida')", [resumo.slice(0, 60000)]);
    return res.status(404).json({ ok: false, erro: 'Chave não encontrada' });
  }
  if (!cam.ativo) return res.json({ ok: true, ignorado: 'câmera desativada' });
  if (cam.acesso === 'itscam_sat') { // modo SAT: estatística por veículo, sem placa nem foto
    if (body.cameraSerial && !cam.serial) await q('UPDATE cameras SET serial=?, modelo=COALESCE(modelo, ?) WHERE id=?', [String(body.cameraSerial).slice(0, 80), 'ITSCAM SAT', cam.id]);
    const r = await ingestSat(cam, body);
    marcarRecebido(cam.id);
    if (Date.now() - (amostraSat.get(cam.id) || 0) > 60000) {
      amostraSat.set(cam.id, Date.now());
      await q("INSERT INTO eventos_brutos (camera_id, origem, codigo, payload, erro) VALUES (?, 'itscam', 'SAT', ?, ?)",
        [cam.id, resumo.slice(0, 60000), r.recebidos ? null : 'Envio sem veículos SAT (confira o corpo na câmera)']);
    }
    return res.json({ ok: true, veiculos: r.recebidos, novos: r.novos });
  }
  // série/modelo da câmera: preenche no primeiro envio
  if (body.equipmentId && !cam.serial) await q('UPDATE cameras SET serial=?, modelo=COALESCE(modelo, ?) WHERE id=?', [String(body.equipmentId).slice(0, 80), 'ITSCAM', cam.id]);
  const leituras = fromItscam(body);
  marcarRecebido(cam.id, leituras[0]?.imagens[0]?.buf || b64(body.imageList?.[0]));
  if (!leituras.length) {
    await q("INSERT INTO eventos_brutos (camera_id, origem, codigo, imagens, payload, erro) VALUES (?, 'itscam', 'ITSCAM', ?, ?, 'Captura sem placa')",
      [cam.id, Array.isArray(body.imageList) ? body.imageList.length : 0, resumo.slice(0, 60000)]);
    return res.json({ ok: true, placas: 0 });
  }
  for (const ev of leituras) await ingest({ camera: cam, origem: 'itscam', ev, imagens: ev.imagens, raw: resumo });
  res.json({ ok: true, placas: leituras.map((l) => l.placa) });
}
itscamRouter.post('/:chave', (req, res) => receber(req, res).catch((e) => { console.error('[ITSCAM]', e.message); res.status(500).json({ ok: false, erro: e.message }); }));
itscamRouter.put('/:chave', (req, res) => receber(req, res).catch((e) => { console.error('[ITSCAM]', e.message); res.status(500).json({ ok: false, erro: e.message }); }));

// upload que a câmera abandonou no meio (rede lenta / timeout curto): aviso curto, a Persistência da câmera reenvia
itscamRouter.use((err, req, res, next) => {
  if (err?.type === 'request.aborted' || err?.code === 'ECONNABORTED') {
    console.warn(`[ITSCAM] envio interrompido pela câmera (${Math.round((err.received || 0) / 1024)} de ${Math.round((err.expected || 0) / 1024)} KB) — rede lenta ou timeout curto na câmera`);
    return res.headersSent ? undefined : res.status(400).end();
  }
  if (err?.type === 'entity.too.large') return res.status(413).json({ ok: false, erro: 'Envio grande demais: reduza a resolução do JPEG na câmera' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ ok: false, erro: 'JSON inválido: confira os Dados do corpo na câmera' });
  next(err);
});
