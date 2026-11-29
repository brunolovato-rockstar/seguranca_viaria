// Câmera SAT simulada: envia veículos como a ITSCAM no modo SAT (Cliente REST API, corpo { id, cameraSerial, vehicles }).
// Uso (na pasta server):  node scripts/mock-sat.js http://localhost:3001/itscam/<chave> [faixas=2]
// Gera fluxo com pelotões (carros colados), caminhões mais lentos na direita e, de vez em quando, uma lentidão (fila).
const url = process.argv[2];
const faixas = Number(process.argv[3] || 2);
if (!url) { console.log('Informe a URL: node scripts/mock-sat.js http://localhost:3001/itscam/<chave> [faixas]'); process.exit(1); }
const rnd = (a, b) => a + Math.random() * (b - a);
const escolhe = (pesos) => { let r = Math.random() * pesos.reduce((a, p) => a + p[1], 0); for (const [v, p] of pesos) { if ((r -= p) <= 0) return v; } return pesos[0][0]; };
const COMP = { 1: [3.8, 4.6], 2: [1.9, 2.3], 3: [9, 19], 4: [12, 14], 5: [5, 5.6], 6: [4.4, 4.9], 7: [5, 6], 8: [7, 9] };
let id = 5000, lentidaoAte = 0;
const tz = (d) => { const o = -d.getTimezoneOffset(); const p = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0'); return new Date(d.getTime() + o * 60000).toISOString().replace('Z', `${o >= 0 ? '+' : '-'}${p(o / 60)}:${p(o % 60)}`); };

async function envia(v) {
  const corpo = { id: id++, cameraSerial: 'F8:D4:62:00:5A:7E', vehicles: [v] };
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    if (!r.ok) console.log('erro', r.status, await r.text());
  } catch (e) { console.log('falhou', e.message); }
}

function veiculo(faixa, base) {
  const lento = Date.now() < lentidaoAte;
  const classe = faixa === 1 ? escolhe([[1, 55], [3, 18], [4, 4], [5, 8], [6, 8], [2, 5], [7, 2]]) : escolhe([[1, 62], [3, 6], [4, 2], [5, 9], [6, 12], [2, 7], [7, 2]]);
  const pesado = [3, 4, 8].includes(classe);
  const vel = Math.max(8, (lento ? rnd(15, 35) : base + (pesado ? -12 : 0) + rnd(-14, 14)));
  const [c0, c1] = COMP[classe];
  return { lane: faixa, vehicleType: classe, speed: Math.round(vel), length: Math.round(rnd(c0, c1) * 10) / 10, vehicleTypeProbability: Math.round(rnd(0.75, 0.99) * 100) / 100, eventTime: tz(new Date()) };
}

for (let f = 1; f <= faixas; f++) {
  const loop = () => {
    // pelotão: às vezes 2–4 veículos colados (0,6–1,8 s); senão chegada aleatória
    const pel = Math.random() < 0.25 ? Math.floor(rnd(2, 5)) : 1;
    let atraso = 0;
    for (let i = 0; i < pel; i++) {
      setTimeout(() => envia(veiculo(f, f === 1 ? 72 : 84)), atraso);
      atraso += rnd(600, 1800);
    }
    setTimeout(loop, atraso + rnd(1500, 7000) * (f === 1 ? 1 : 1.3));
  };
  setTimeout(loop, rnd(0, 2000));
}
setInterval(() => { if (Math.random() < 0.15) { lentidaoAte = Date.now() + rnd(60000, 180000); console.log('lentidão simulada até', new Date(lentidaoAte).toLocaleTimeString()); } }, 120000);
console.log(`SAT simulado: ${faixas} faixas → ${url}`);
