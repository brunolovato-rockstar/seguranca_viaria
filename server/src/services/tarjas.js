// Áreas ocultadas nas fotos (motorista, passageiros): a tela só desenha o borrão por cima; o arquivo original
// nunca muda. Para a API da PRF (com a regra "Enviar à PRF as fotos com as áreas ocultadas" ligada) a foto sai
// borrada, gerada uma vez pelo ffmpeg e guardada em storage/cache/tarjas. Regras: docs/TRIAGEM.md
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { config } from '../config.js';

/** Confere e arredonda as áreas: [{x,y,w,h}] de 0 a 1 (fração da largura/altura da foto). */
export function limparTarjas(lista) {
  if (!Array.isArray(lista)) return null;
  const n = (v) => Math.round(Math.min(1, Math.max(0, Number(v))) * 10000) / 10000;
  const out = [];
  for (const r of lista.slice(0, 30)) {
    const t = { x: n(r?.x), y: n(r?.y), w: n(r?.w), h: n(r?.h) };
    if (![t.x, t.y, t.w, t.h].every(Number.isFinite)) continue;
    t.w = Math.min(t.w, 1 - t.x); t.h = Math.min(t.h, 1 - t.y);
    if (t.w >= 0.005 && t.h >= 0.005) out.push(t);
  }
  return out;
}

/** Caminho de uma cópia da foto com as áreas borradas (gera na primeira vez). */
export function fotoComTarjas(original, imagemId, tarjas) {
  const hash = crypto.createHash('sha1').update(JSON.stringify(tarjas)).digest('hex').slice(0, 12);
  const destino = path.join(config.storageDir, 'cache', 'tarjas', `${imagemId}-${hash}.jpg`);
  if (fs.existsSync(destino)) return Promise.resolve(destino);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  const N = tarjas.length;
  // [base][r0][r1]... → cada recorte é borrado forte e colado de volta por cima, na mesma posição
  let g = `[0:v]split=${N + 1}[base]${tarjas.map((_, i) => `[r${i}]`).join('')};`;
  tarjas.forEach((t, i) => {
    g += `[r${i}]crop=w=iw*${t.w}:h=ih*${t.h}:x=iw*${t.x}:y=ih*${t.y},boxblur=luma_radius=min(w\\,h)/5:luma_power=4[b${i}];`;
  });
  tarjas.forEach((t, i) => { g += `[${i ? `o${i - 1}` : 'base'}][b${i}]overlay=x=main_w*${t.x}:y=main_h*${t.y}[o${i}];`; });
  g = g.replace(/;$/, '');
  const tmp = `${destino}.${process.pid}.tmp.jpg`;
  return new Promise((ok, falha) => {
    const p = spawn(config.ffmpegPath, ['-v', 'error', '-y', '-i', original, '-filter_complex', g, '-map', `[o${N - 1}]`, '-frames:v', '1', '-q:v', '3', tmp], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const t = setTimeout(() => p.kill('SIGKILL'), 20000);
    p.stderr.on('data', (d) => { err = (err + d).slice(-400); });
    p.on('error', (e) => { clearTimeout(t); falha(e); });
    p.on('exit', (c) => {
      clearTimeout(t);
      if (c === 0 && fs.existsSync(tmp)) { fs.renameSync(tmp, destino); ok(destino); } else { fs.rmSync(tmp, { force: true }); falha(new Error(err.trim() || `ffmpeg ${c}`)); }
    });
  });
}
