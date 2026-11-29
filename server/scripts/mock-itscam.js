// ITSCAM simulada: envia capturas como a "Cliente REST API" da câmera Pumatronix.
// Uso (na pasta server):
//   node scripts/mock-itscam.js http://localhost:3001/itscam/<chave>
//   MOCK_ENTRADA=http://127.0.0.1:8099 MOCK_DIST_M=2000 node scripts/mock-itscam.js <url>
//      -> modo trecho: repete as placas da câmera simulada A depois do tempo de percurso (ponto B)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const url = process.argv[2];
if (!url) { console.log('Informe a URL: node scripts/mock-itscam.js http://localhost:3001/itscam/<chave>'); process.exit(1); }
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mock-assets');
const frames = fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).map((f) => fs.readFileSync(path.join(dir, f)));
const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const rnd = (a) => a[Math.floor(Math.random() * a.length)];
const placa = () => `${rnd(L)}${rnd(L)}${rnd(L)}${Math.floor(Math.random() * 10)}${rnd(L)}${Math.floor(Math.random() * 10)}${Math.floor(Math.random() * 10)}`;
let reg = 1000;

async function enviar(p) {
  const corpo = {
    cameraId: 'ITSCAM 450 - simulada', equipmentId: 'F8-D4-62-00-00-01', registerId: String(reg++),
    timestamp: new Date().toISOString(), latitude: '-25.5418', longitude: '-49.1842',
    recognitionList: [
      { imageIndex: 0, plateInfo: { plate: p, plateBoundingBox: [600, 520, 120, 36], plateProbability: Array(7).fill(0).map(() => 0.9 + Math.random() * 0.1) } },
      { imageIndex: 0, vehicleInfo: { vehicleBoundingBox: [420, 300, 520, 360], vehicleType: rnd(['car', 'car', 'suv', 'pickup', 'truck', 'motorcycle']), vehicleTypeProbability: 0.93,
        vehicleBrand: rnd(['fiat', 'volkswagen', 'chevrolet', 'toyota']), vehicleBrandProbability: 0.8, vehicleColor: rnd(['white', 'silver', 'black', 'red']), vehicleColorProbability: 0.7 } },
    ],
    imageList: [rnd(frames).toString('base64')],
  };
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    console.log(new Date().toLocaleTimeString(), p, r.status, await r.text());
  } catch (e) { console.log('falhou', e.message); }
}

if (process.env.MOCK_ENTRADA) {
  const dist = Number(process.env.MOCK_DIST_M || 2000);
  let desde = Date.now();
  setInterval(async () => {
    try {
      const novas = await (await fetch(`${process.env.MOCK_ENTRADA}/mock/passagens?desde=${desde}`)).json();
      for (const n of novas) {
        desde = Math.max(desde, n.ts);
        if (Math.random() < 0.12) continue;
        const kmh = 60 + Math.random() * 80;
        setTimeout(() => enviar(n.placa), (dist / (kmh / 3.6)) * 1000);
      }
    } catch { /* câmera A fora */ }
  }, 2000);
  console.log(`ITSCAM simulada (ponto B) repetindo as placas de ${process.env.MOCK_ENTRADA}, ${dist} m → ${url}`);
} else {
  setInterval(() => enviar(placa()), 4000);
  console.log(`ITSCAM simulada enviando uma placa a cada 4 s → ${url}`);
}
