// Espaço em disco do servidor para a barra lateral: total/livre do disco onde fica o storage
// e quanto disso é do sistema (gravações, fotos dos registros, banco, logs).
import fs from 'node:fs';
import path from 'node:path';
import { q } from '../db.js';
import { config } from '../config.js';

const TTL_PASTAS = 10 * 60 * 1000; // percorrer as fotos é caro: recalcula no máximo a cada 10 min
let pastas = { em: 0, valor: null, rodando: null };

async function tamanhoPasta(dir, pular = new Set()) {
  let total = 0;
  const pilha = [dir];
  while (pilha.length) {
    const d = pilha.pop();
    let itens;
    try { itens = await fs.promises.readdir(d, { withFileTypes: true }); } catch { continue; }
    for (const e of itens) {
      const p = path.join(d, e.name);
      if (d === dir && pular.has(e.name)) continue;
      if (e.isDirectory()) pilha.push(p);
      else if (e.isFile()) { try { total += (await fs.promises.stat(p)).size; } catch { /* sumiu */ } }
    }
  }
  return total;
}

function medirPastas() {
  if (pastas.rodando) return pastas.rodando;
  pastas.rodando = (async () => {
    const [imagens, logs] = await Promise.all([
      tamanhoPasta(config.storageDir, new Set(['gravacoes', 'clipes', 'logs', 'tmp'])),
      tamanhoPasta(path.join(config.storageDir, 'logs')),
    ]);
    pastas = { em: Date.now(), valor: { imagens, logs }, rodando: null };
    return pastas.valor;
  })().catch((e) => { pastas.rodando = null; throw e; });
  return pastas.rodando;
}

export async function usoDisco() {
  const f = await fs.promises.statfs(config.storageDir);
  const total = f.blocks * f.bsize;
  const livre = f.bavail * f.bsize;
  const usado = total - livre; // conta a reserva do root como usada, para barra e texto baterem
  // pastas: devolve o último valor na hora e atualiza em segundo plano quando venceu
  if (!pastas.valor) await medirPastas().catch(() => null);
  else if (Date.now() - pastas.em > TTL_PASTAS) medirPastas().catch(() => null);
  const [[g], [b], [cl]] = await Promise.all([
    q(`SELECT COALESCE(SUM(tamanho),0) n FROM gravacoes WHERE status='concluida'`),
    q(`SELECT COALESCE(SUM(data_length+index_length),0) n FROM information_schema.tables WHERE table_schema=DATABASE()`),
    q('SELECT COALESCE(SUM(clipe_bytes),0) n FROM eventos WHERE clipe IS NOT NULL').catch(() => [{ n: 0 }]),
  ]);
  return {
    total, livre, usado,
    sistema: { gravacoes: Number(g.n), clipes: Number(cl.n), imagens: pastas.valor?.imagens ?? null, banco: Number(b.n), logs: pastas.valor?.logs ?? null },
    min_livre: config.gravacaoMinLivreGB * 1024 ** 3,
    medido_em: pastas.em || null,
  };
}
