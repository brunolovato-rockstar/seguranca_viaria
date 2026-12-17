import './services/logbuf.js'; // primeiro: passa a guardar todo o log (tela Sistema + arquivo)
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { pool } from './db.js';
import { authRouter, requireAuth, exige } from './auth.js';
import { camerasRouter } from './routes/cameras.js';
import { eventosRouter } from './routes/eventos.js';
import { miscRouter } from './routes/misc.js';
import { dashboardRouter } from './routes/dashboard.js';
import { sistemaRouter } from './routes/sistema.js';
import { trechosRouter } from './routes/trechos.js';
import { satRouter } from './routes/sat.js';
import { sugestoesRouter } from './routes/sugestoes.js';
import { gravacoesRouter } from './routes/gravacoes.js';
import { prfRouter } from './routes/prf.js';
import { veiculosRouter } from './routes/veiculos.js';
import { integracaoRouter } from './routes/integracao.js';
import { triagemRouter } from './routes/triagem.js';
import { usuariosRouter } from './routes/usuarios.js';
import { backupRouter } from './routes/backup.js';
import { iniciarTriagem } from './services/triagem.js';
import { iniciarGravacoes } from './services/gravacao.js';
import { iniciarClipes } from './services/clipes.js';
import { carregarConfiguracoes } from './services/configuracoes.js';
import { iniciarTelemetria, medirRequisicoes } from './services/telemetria.js';
import { iniciarLimpezaSat } from './services/sat.js';
import { iniciarLimpeza } from './services/velocidadeMedia.js';
import { iniciarRetencao } from './services/retencao.js';
import { itsapiRouter } from './dahua/itsapi.js';
import { itscamRouter } from './pumatronix/itscam.js';
import { attachWs } from './ws.js';
import { go2rtcHttp } from './services/videoProxy.js';
import { startAll } from './services/cameraManager.js';
import { loadCatalog } from './services/ingest.js';

fs.mkdirSync(config.storageDir, { recursive: true });

const app = express();
app.set('trust proxy', true);

// ITSAPI (push da câmera) — fica fora do /api e sem JWT, como define o protocolo
app.use('/NotificationInfo', itsapiRouter);
// ITSCAM Pumatronix (Cliente REST API) — a chave na URL identifica a câmera
app.use('/itscam', itscamRouter);
// Player do vídeo ao vivo (go2rtc) pela mesma porta do site — cookie de vídeo, sem JWT no cabeçalho
app.use('/go2rtc', go2rtcHttp);

app.use(medirRequisicoes); // telemetria: quantas requisições da API e quanto tempo levam
// sugestões levam o print junto (imagem em base64): limite maior só aqui
app.use('/api/sugestoes', express.json({ limit: '4mb' }), requireAuth, sugestoesRouter);
app.use(express.json({ limit: '2mb' }));
app.get('/api/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, db: 'ok' }); } catch (e) { res.status(500).json({ ok: false, db: e.message }); }
});
app.use('/api/auth', authRouter);
app.use('/api/prf/v1', prfRouter); // API da PRF: token próprio (não usa login)
app.use('/api/integracao', requireAuth, integracaoRouter);
app.use('/api/cameras', requireAuth, camerasRouter);
app.use('/api/eventos', requireAuth, eventosRouter);
// telas protegidas pelo perfil de acesso (server/src/permissoes.js · docs/TRIAGEM.md, "Perfis e menu")
app.use('/api/dashboard', requireAuth, exige('dashboard'), dashboardRouter);
app.use('/api/sistema', requireAuth, sistemaRouter);
app.use('/api/trechos', requireAuth, exige(['velocidade_media', 'mapa']), trechosRouter);
app.use('/api/sat', requireAuth, exige(['trafego', 'mapa', 'ao_vivo']), satRouter);
app.use('/api/gravacoes', requireAuth, exige(['gravacoes', 'ao_vivo']), gravacoesRouter);
app.use('/api/veiculos', requireAuth, exige('veiculo'), veiculosRouter);
app.use('/api/triagem', requireAuth, triagemRouter);
app.use('/api/backup', requireAuth, backupRouter);
app.use('/api', requireAuth, usuariosRouter);
app.use('/api', requireAuth, miscRouter);
app.use('/media', requireAuth, express.static(config.storageDir, { maxAge: '7d' }));

// Em produção o build do React é servido pelo próprio Node
const webDist = path.resolve(config.root, '../web/dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get(/^\/(?!api|media|ws|go2rtc|NotificationInfo|itscam).*/, (req, res) => res.sendFile(path.join(webDist, 'index.html')));
}

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ erro: err.message });
});

// erro esquecido numa rota assíncrona não pode derrubar o servidor (e a captura junto)
process.on('unhandledRejection', (e) => console.error('[erro não tratado]', e?.message || e));
// conexão com a câmera caindo (túnel) não pode derrubar o servidor inteiro
process.on('uncaughtException', (e) => console.error('[erro inesperado]', e?.code || '', e?.message || e));

const server = http.createServer(app);
attachWs(server);

server.listen(config.port, async () => {
  console.log(`\n  POC Segurança Viária · API em http://localhost:${config.port}`);
  try {
    await pool.query('SELECT 1');
    await carregarConfiguracoes(); // ajustes da tela Configurações por cima do .env
    await loadCatalog(true);
    await startAll();
    iniciarLimpeza();
    iniciarLimpezaSat();
    iniciarRetencao();
    iniciarGravacoes();
    iniciarClipes();
    iniciarTelemetria();
    iniciarTriagem();
  } catch (e) {
    console.error('  Banco indisponível:', e.message, '\n  Rode "npm run db:init" e confira o .env');
  }
});
