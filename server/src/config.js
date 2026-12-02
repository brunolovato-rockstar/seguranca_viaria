import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  root,
  port: Number(process.env.PORT || 3001),
  jwtSecret: process.env.JWT_SECRET || 'dev-secret',
  cryptoKey: process.env.CRYPTO_KEY || 'dev-crypto-key-dev-crypto-key-123',
  storageDir: path.resolve(root, process.env.STORAGE_DIR || './storage'),
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'seguranca_viaria',
  },
  cameraEvents: process.env.CAMERA_EVENTS || '[All]',
  snapshotMinIntervalMs: Number(process.env.SNAPSHOT_MIN_INTERVAL_MS || 300),
  go2rtcUrl: process.env.GO2RTC_URL || 'http://127.0.0.1:1984',
  // mse = só WebSocket pela porta do site (funciona atrás de firewall); webrtc,mse = tenta WebRTC (precisa da porta UDP/TCP 8555 aberta)
  go2rtcModo: process.env.GO2RTC_MODO || 'mse',
  // Gravação sob demanda (Ao Vivo → Gravar): limite por gravação, retenção e ffmpeg (opcional, só para finalizar o MP4)
  gravacaoMaxMin: Math.max(1, Number(process.env.GRAVACAO_MAX_MIN || 60)),
  gravacaoRetencaoDias: Math.max(1, Number(process.env.GRAVACAO_RETENCAO_DIAS || 30)),
  gravacaoMinLivreGB: Math.max(0, Number(process.env.GRAVACAO_MIN_LIVRE_GB || 2)),
  ffmpegPath: process.env.FFMPEG_PATH || 'ffmpeg',
  mapboxToken: process.env.MAPBOX_TOKEN || '',
  // 0 = não grava leituras de placa (ANPR): nem registro, nem fotos, nem o texto bruto. Infrações continuam normais.
  salvarAnpr: process.env.SALVAR_ANPR !== '0',
  satRetencaoDias: Math.max(1, Number(process.env.SAT_RETENCAO_DIAS || 7)), // veículos SAT individuais (os agregados de 5 min ficam)
  mapboxStyle: process.env.MAPBOX_STYLE || '',
};
