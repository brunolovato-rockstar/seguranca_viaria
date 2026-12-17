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
  // Clipe de vídeo automático em cada infração (precisa de ffmpeg e go2rtc; só câmeras com URL RTSP)
  clipesAtivo: process.env.CLIPES !== '0',
  clipesPreS: Math.max(1, Number(process.env.CLIPES_ANTES_S || 5)),
  clipesPosS: Math.max(1, Number(process.env.CLIPES_DEPOIS_S || 5)),
  clipesBufferS: Math.max(60, Number(process.env.CLIPES_BUFFER_S || 180)),
  clipesRetencaoDias: Math.max(90, Number(process.env.CLIPES_RETENCAO_DIAS || 365)), // vídeo das não validadas: 1 ano (mínimo 3 meses)
  go2rtcRtsp: process.env.GO2RTC_RTSP || 'rtsp://127.0.0.1:8554',
  // Selo "online" do topo: aviso de servidor carregado e velocidade do link (0 = não mostrar o % de rede)
  // uma sessão por usuário: novo login é recusado enquanto a outra estiver em uso (Configurações → Acesso).
  // Desligada por padrão: liga com SESSAO_UNICA=1 ou pela tela.
  sessaoUnica: process.env.SESSAO_UNICA === '1',
  sessaoInativaMin: Math.min(240, Math.max(2, Number(process.env.SESSAO_INATIVA_MIN || 5))),
  // consulta do veículo pela placa (cadastro / Denatran) — também muda em Configurações → Consulta do veículo
  cadastroAtivo: process.env.CADASTRO_VEICULO_ATIVO === '1', // consulta do veículo pela placa (Denatran): desligada por padrão; liga em Configurações
  cadastroUrl: (process.env.CADASTRO_VEICULO_URL || '').trim(),
  cadastroCaminho: (process.env.CADASTRO_VEICULO_CAMINHO || '/api/v1/plates/{placa}').trim(),
  cadastroChave: process.env.CADASTRO_VEICULO_TOKEN || '',
  cadastroAuth: process.env.CADASTRO_VEICULO_AUTH || 'bearer',
  cadastroFonte: (process.env.CADASTRO_VEICULO_FONTE || 'Denatran').trim(),
  cadastroCacheH: Math.min(720, Math.max(0, Number(process.env.CADASTRO_VEICULO_CACHE_H ?? 24))),
  cadastroTimeoutS: Math.min(60, Math.max(2, Number(process.env.CADASTRO_VEICULO_TIMEOUT_S || 8))),
  presencaAlertaUsuarios: Math.max(1, Number(process.env.PRESENCA_ALERTA_USUARIOS || 15)),
  redeLimiteMbps: Math.max(0, Number(process.env.REDE_LIMITE_MBPS || 0)),
  mapboxToken: process.env.MAPBOX_TOKEN || '',
  // 0 = não grava leituras de placa (ANPR): nem registro, nem fotos, nem o texto bruto. Infrações continuam normais.
  salvarAnpr: process.env.SALVAR_ANPR !== '0',
  brutosRetencaoDias: Math.max(1, Number(process.env.BRUTOS_RETENCAO_DIAS || 7)), // texto bruto dos envios das câmeras (Diagnóstico)
  satRetencaoDias: Math.max(1, Number(process.env.SAT_RETENCAO_DIAS || 7)), // veículos SAT individuais (os agregados de 5 min ficam)
  mapboxStyle: process.env.MAPBOX_STYLE || '',
  // Triagem de infrações (docs/TRIAGEM.md). Todos ajustáveis em Triagem → Regras e motivos.
  triagemAtiva: process.env.TRIAGEM !== '0',                                      // 0 = validação direta pela tela Registros (como antes)
  triagemEtapas: Math.min(2, Math.max(1, Number(process.env.TRIAGEM_ETAPAS || 2))), // 2 = agente valida, revisor confere tudo
  triagemPrazoDias: Math.max(1, Number(process.env.TRIAGEM_PRAZO_DIAS || 25)),      // da infração à notificação
  triagemAlerta1Dias: Math.max(0, Number(process.env.TRIAGEM_ALERTA1_DIAS ?? 15)),  // 0 = sem alerta
  triagemAlerta2Dias: Math.max(0, Number(process.env.TRIAGEM_ALERTA2_DIAS ?? 20)),
  triagemAlerta3Dias: Math.max(0, Number(process.env.TRIAGEM_ALERTA3_DIAS ?? 23)),
  triagemLoteHora: Math.min(23, Math.max(0, Number(process.env.TRIAGEM_LOTE_HORA ?? 23))), // rotina da noite: fecha e libera os lotes
  triagemEnqObrigatorio: process.env.TRIAGEM_ENQ_OBRIGATORIO !== '0',      // validar/aprovar exige ao menos um enquadramento
  triagemPassagemS: Math.min(60, Math.max(0, Number(process.env.TRIAGEM_PASSAGEM_S ?? 5))), // mesma passagem: ± segundos na mesma câmera (0 = não procura)
  triagemTarjaPrf: process.env.TRIAGEM_TARJA_PRF !== '0', // a API da PRF entrega as fotos com as áreas ocultadas na triagem já borradas
  prfMidia: process.env.PRF_MIDIA === '1', // API da PRF: links de fotos e vídeo nos registros (padrão desligado: só os dados)
};
