// Retenção do que só serve para diagnóstico: o texto bruto de cada envio das câmeras (eventos_brutos).
// O registro, as fotos e o histórico de cada evento não dependem dele e não são apagados aqui.
import { config } from '../config.js';
import { q } from '../db.js';

const LOTE = 5000; // apaga aos poucos para não travar a tabela enquanto as câmeras enviam

export async function limparBrutos() {
  let total = 0;
  for (let i = 0; i < 200; i++) {
    const r = await q('DELETE FROM eventos_brutos WHERE recebido_em < DATE_SUB(NOW(), INTERVAL ? DAY) LIMIT ?', [config.brutosRetencaoDias, LOTE]);
    total += r.affectedRows;
    if (r.affectedRows < LOTE) break;
  }
  if (total) console.log(`[retenção] ${total} envios brutos com mais de ${config.brutosRetencaoDias} dias apagados`);
}

export function iniciarRetencao() {
  const roda = () => limparBrutos().catch((e) => console.error('[retenção] brutos:', e.message));
  setTimeout(roda, 40000).unref();
  setInterval(roda, 3600000).unref();
}
