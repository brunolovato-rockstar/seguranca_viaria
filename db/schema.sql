-- =====================================================================
-- POC Segurança Viária · modelo de dados inicial (MySQL 8 / MariaDB 10.6+)
-- Executado por: server> npm run db:init   (cria o banco se não existir)
-- =====================================================================

-- ---------- Usuários e acesso ----------
-- Perfis de acesso: o que cada perfil vê no menu e o que pode fazer (docs/TRIAGEM.md, "Perfis e menu")
CREATE TABLE IF NOT EXISTS perfis (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nome          VARCHAR(60)  NOT NULL UNIQUE,
  descricao     VARCHAR(200) NULL,
  admin         TINYINT(1)   NOT NULL DEFAULT 0,  -- 1 = tudo (inclusive editar perfis)
  permissoes    JSON         NULL,                -- {"registros":"ver","triagem_aovivo":"agir",...}
  sistema       TINYINT(1)   NOT NULL DEFAULT 0,  -- 1 = veio com o sistema (pode editar, não pode excluir)
  criado_em     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS usuarios (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  usuario          VARCHAR(60)  NOT NULL UNIQUE,
  nome             VARCHAR(120) NOT NULL,
  email            VARCHAR(160) NULL,
  senha_hash       VARCHAR(100) NOT NULL,
  perfil           ENUM('admin','operador') NOT NULL DEFAULT 'operador', -- legado: vale o perfil_id
  perfil_id        INT UNSIGNED NULL,
  ativo            TINYINT(1)   NOT NULL DEFAULT 1,
  tentativas_falha INT          NOT NULL DEFAULT 0,
  bloqueado_ate    DATETIME     NULL,
  ultimo_acesso    DATETIME     NULL,
  trocar_senha     TINYINT(1)   NOT NULL DEFAULT 0, -- no próximo login, só entra depois de trocar a senha
  senha_trocada_em DATETIME     NULL,
  criado_em        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS log_acesso (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  usuario_id  INT UNSIGNED NULL,
  usuario_txt VARCHAR(60)  NOT NULL,
  resultado   ENUM('sucesso','falha','bloqueio','logout','senha') NOT NULL,
  detalhe     VARCHAR(200) NULL,
  ip          VARCHAR(64)  NULL,
  user_agent  VARCHAR(300) NULL,
  criado_em   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX ix_log_acesso_data (criado_em),
  CONSTRAINT fk_log_acesso_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- Analíticos (catálogo) ----------
CREATE TABLE IF NOT EXISTS analiticos (
  chave     VARCHAR(30)  PRIMARY KEY,           -- ex.: cinto, celular, capacete
  nome      VARCHAR(80)  NOT NULL,
  grupo     ENUM('cond','moto','circ','traf') NOT NULL,
  descricao VARCHAR(200) NULL,
  infracao  TINYINT(1)   NOT NULL DEFAULT 1,    -- 0 = só informativo (ANPR, congestionamento)
  destaque  TINYINT(1)   NOT NULL DEFAULT 0,
  ativo     TINYINT(1)   NOT NULL DEFAULT 1,
  laboratorio TINYINT(1) NOT NULL DEFAULT 0,    -- 1 = ainda em desenvolvimento: aparece só em Analíticos, não grava
  execucao  ENUM('camera','servidor') NOT NULL DEFAULT 'camera',  -- onde a IA roda
  gatilho   VARCHAR(300) NULL                   -- (servidor) quais fotos analisar: {"chaves":[...]} e/ou {"veiculos":[...]}
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Código que a câmera envia  ->  analítico do sistema (editável, sem mexer no código)
CREATE TABLE IF NOT EXISTS analitico_codigos (
  codigo VARCHAR(80) PRIMARY KEY,               -- ex.: TrafficWithoutSafeBelt
  chave  VARCHAR(30) NOT NULL,
  CONSTRAINT fk_cod_analitico FOREIGN KEY (chave) REFERENCES analiticos(chave) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- Câmeras ----------
CREATE TABLE IF NOT EXISTS cameras (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  codigo       VARCHAR(20)  NOT NULL UNIQUE,     -- CAM-01
  nome         VARCHAR(120) NOT NULL,
  finalidade   ENUM('interior','moto','via','ocr','custom') NOT NULL DEFAULT 'custom',
  url_base     VARCHAR(200) NOT NULL,            -- http://localhost:63519 (túnel) ou http://192.168.1.108
  usuario      VARCHAR(60)  NOT NULL DEFAULT 'admin',
  senha_enc    VARCHAR(300) NULL,                -- AES-256-GCM (chave no .env)
  acesso       ENUM('http_api','sdk','itsapi_push','itscam_rest','itscam_sat') NOT NULL DEFAULT 'http_api', -- itscam_*: ITSCAM envia (Cliente REST API)
  chave_envio  VARCHAR(40)  NULL UNIQUE,         -- itscam_*: vai no caminho da URL configurada na câmera
  limite_kmh   INT UNSIGNED NULL,                -- SAT: limite da via no ponto
  zona_m       DECIMAL(4,1) NULL,                -- SAT: comprimento da zona de detecção (para a ocupação)
  clipe_ajuste_s DECIMAL(4,1) NOT NULL DEFAULT 0, -- clipes: correção da marca da infração (s), aprendida nas correções feitas no pop-up
  modo_eventos ENUM('attachFileProc','eventManager','desligado') NOT NULL DEFAULT 'attachFileProc',
  canal        INT          NOT NULL DEFAULT 1,
  faixas       INT          NOT NULL DEFAULT 2,
  rtsp_url     VARCHAR(300) NULL,
  device_id    VARCHAR(80)  NULL,                -- DeviceID enviado pelo ITSAPI (push)
  modelo       VARCHAR(80)  NULL,
  serial       VARCHAR(80)  NULL,
  firmware     VARCHAR(120) NULL,
  rodovia      VARCHAR(40)  NULL,
  km           DECIMAL(7,1) NULL,
  pista        ENUM('N','S','L','O') NULL,
  latitude     DECIMAL(10,6) NULL,
  longitude    DECIMAL(10,6) NULL,
  ativo        TINYINT(1)   NOT NULL DEFAULT 1,
  criado_em    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX ix_cam_device (device_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS camera_analiticos (
  camera_id INT UNSIGNED NOT NULL,
  chave     VARCHAR(30)  NOT NULL,
  PRIMARY KEY (camera_id, chave),
  CONSTRAINT fk_ca_camera FOREIGN KEY (camera_id) REFERENCES cameras(id) ON DELETE CASCADE,
  CONSTRAINT fk_ca_analitico FOREIGN KEY (chave) REFERENCES analiticos(chave) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- Eventos / registros ----------
CREATE TABLE IF NOT EXISTS eventos (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  camera_id        INT UNSIGNED NULL,
  chave            VARCHAR(30)  NULL,              -- analítico (NULL = código sem mapeamento)
  codigo_origem    VARCHAR(80)  NOT NULL,          -- código original da câmera
  origem           ENUM('http_api','itsapi','mock','itscam') NOT NULL,
  ocorrido_em      DATETIME(3)  NOT NULL,
  recebido_em      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  placa            VARCHAR(12)  NULL,
  placa_ocr        VARCHAR(12)  NULL,              -- leitura original quando corrigida
  placa_confianca  INT          NULL,
  placa_cor        VARCHAR(20)  NULL,
  tipo_veiculo     VARCHAR(40)  NULL,
  marca            VARCHAR(40)  NULL,
  modelo           VARCHAR(60)  NULL,
  cor_veiculo      VARCHAR(30)  NULL,
  velocidade       INT          NULL,
  faixa            INT          NULL,
  sentido          VARCHAR(20)  NULL,
  bbox             JSON         NULL,              -- [x1,y1,x2,y2] normalizado 0..8191 (padrão Dahua)
  dados            JSON         NULL,              -- campos extras do evento
  status_validacao ENUM('aguardando','validado','descartado') NOT NULL DEFAULT 'aguardando',
  validado_por     INT UNSIGNED NULL,
  validado_em      DATETIME     NULL,
  status_prf       ENUM('na','aguardando','fila','enviado','erro') NOT NULL DEFAULT 'aguardando',
  prf_fila_em      DATETIME(3)  NULL,              -- quando ficou disponível para a API da PRF
  clipe            VARCHAR(200) NULL,              -- clipe de vídeo da infração (relativo a STORAGE_DIR)
  clipe_offset_s   DECIMAL(5,1) NULL,              -- segundo do clipe em que a infração acontece
  clipe_bytes      INT UNSIGNED NULL,
  -- Triagem (docs/TRIAGEM.md): estado do registro na mesa de triagem
  triagem          ENUM('na','fila','analise','pendente','validado','revisao','aprovado','descartado') NOT NULL DEFAULT 'na',
  triagem_usuario_id INT UNSIGNED NULL,            -- quem está com o registro agora (em análise / em revisão)
  triagem_origem   ENUM('aovivo','passivo') NULL,  -- de onde saiu para análise (para onde volta se for solto)
  triagem_desde    DATETIME(3)  NULL,              -- entrada no estado atual (tempo na etapa)
  triagem_evitar_id INT UNSIGNED NULL,             -- quem devolveu por último: não recebe de novo
  devolucoes       SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  revisado_por     INT UNSIGNED NULL,              -- 2ª etapa
  revisado_em      DATETIME     NULL,
  descarte_motivo_id INT UNSIGNED NULL,
  descarte_obs     VARCHAR(300) NULL,
  lote_id          INT UNSIGNED NULL,
  juntado_a        BIGINT UNSIGNED NULL,           -- mesma passagem: este registro foi juntado ao registro indicado
  enq_definido     TINYINT(1)   NOT NULL DEFAULT 0, -- o agente mexeu no enquadramento (vale o gravado, mesmo vazio)
  INDEX ix_ev_triagem (triagem, ocorrido_em),
  INDEX ix_ev_lote (lote_id),
  INDEX ix_ev_data (ocorrido_em),
  INDEX ix_ev_camera (camera_id, ocorrido_em),
  INDEX ix_ev_placa (placa),
  INDEX ix_ev_val (status_validacao),
  INDEX ix_ev_prf_fila (prf_fila_em),
  CONSTRAINT fk_ev_camera FOREIGN KEY (camera_id) REFERENCES cameras(id) ON DELETE SET NULL,
  CONSTRAINT fk_ev_analitico FOREIGN KEY (chave) REFERENCES analiticos(chave) ON DELETE SET NULL,
  CONSTRAINT fk_ev_validador FOREIGN KEY (validado_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS evento_imagens (
  id        BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  evento_id BIGINT UNSIGNED NOT NULL,
  tipo      ENUM('evento','placa','veiculo','composta','rosto','outro') NOT NULL DEFAULT 'evento',
  caminho   VARCHAR(300) NOT NULL,                 -- relativo a STORAGE_DIR
  bytes     INT          NULL,
  tarjas    JSON         NULL,                     -- áreas ocultadas (borradas) na tela e no envio à PRF: [{x,y,w,h}] de 0 a 1; o arquivo original não muda
  CONSTRAINT fk_img_evento FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Histórico de cada registro (validação, correção de placa, envio PRF...)
CREATE TABLE IF NOT EXISTS evento_log (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  evento_id   BIGINT UNSIGNED NOT NULL,
  usuario_id  INT UNSIGNED NULL,
  usuario_txt VARCHAR(60)  NOT NULL DEFAULT 'sistema',
  acao        VARCHAR(60)  NOT NULL,
  detalhe     VARCHAR(300) NULL,
  motivo      VARCHAR(120) NULL,
  estado_de   VARCHAR(20)  NULL,                   -- triagem: estado antes
  estado_para VARCHAR(20)  NULL,                   -- triagem: estado depois
  duracao_s   DECIMAL(10,1) NULL,                  -- triagem: tempo no estado anterior
  criado_em   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX ix_evlog_evento (evento_id),
  INDEX ix_evlog_data (criado_em),
  CONSTRAINT fk_evlog_evento FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE CASCADE,
  CONSTRAINT fk_evlog_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Triagem: motivos de descarte (lista mantida em Triagem → Regras e motivos)
CREATE TABLE IF NOT EXISTS descarte_motivos (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nome           VARCHAR(80)  NOT NULL,
  grupo          ENUM('imagem','video','analitico','regra','sistema','camera','outros') NOT NULL DEFAULT 'outros',
  erro_analitico TINYINT(1)   NOT NULL DEFAULT 0,  -- conta na taxa de acerto do analítico
  exige_texto    TINYINT(1)   NOT NULL DEFAULT 0,  -- obriga a escrever a observação
  ativo          TINYINT(1)   NOT NULL DEFAULT 1,
  ordem          INT          NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Triagem: lotes de envio à PRF (um lote aberto por tipo de infração e dia; fecha na rotina da noite)
CREATE TABLE IF NOT EXISTS lotes (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  chave           VARCHAR(30)  NOT NULL,           -- analítico (tipo de infração)
  dia             DATE         NOT NULL,
  status          ENUM('aberto','liberado','coletado') NOT NULL DEFAULT 'aberto',
  qtd             INT UNSIGNED NOT NULL DEFAULT 0,
  aberto_em       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fechado_em      DATETIME     NULL,
  fechado_por     VARCHAR(60)  NULL,               -- usuário ou "rotina"
  coletado_em     DATETIME     NULL,
  confirmado_em   DATETIME     NULL,               -- PRF confirmou pela API que gravou o lote (opcional)
  confirmado_por  VARCHAR(80)  NULL,               -- nome do token que confirmou
  INDEX ix_lote_status (status, chave, dia),
  INDEX ix_lote_dia (dia)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Tudo o que chega da câmera, cru (para descobrir códigos e depurar a integração)
CREATE TABLE IF NOT EXISTS eventos_brutos (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  camera_id   INT UNSIGNED NULL,
  origem      ENUM('http_api','itsapi','mock','itscam') NOT NULL,
  codigo      VARCHAR(80)  NULL,
  recebido_em DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  imagens     INT          NOT NULL DEFAULT 0,
  payload     MEDIUMTEXT   NULL,
  evento_id   BIGINT UNSIGNED NULL,
  erro        VARCHAR(300) NULL,
  INDEX ix_bruto_data (recebido_em),
  CONSTRAINT fk_bruto_camera FOREIGN KEY (camera_id) REFERENCES cameras(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- Velocidade média (trechos entre duas câmeras) ----------
CREATE TABLE IF NOT EXISTS trechos (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nome           VARCHAR(120) NOT NULL,
  rodovia        VARCHAR(40)  NULL,
  cam_entrada_id INT UNSIGNED NOT NULL,          -- ponto A
  cam_saida_id   INT UNSIGNED NOT NULL,          -- ponto B (sentido A → B)
  distancia_m    INT UNSIGNED NOT NULL,          -- pela estrada, não em linha reta
  limite_kmh     INT UNSIGNED NOT NULL,
  tolerancia_kmh INT UNSIGNED NOT NULL DEFAULT 7,
  tempo_max_min  INT UNSIGNED NOT NULL DEFAULT 30, -- depois disso a passagem por A expira (saiu da via, parou)
  geometria      JSON         NULL,              -- traçado [[lng,lat],...] para o mapa
  ativo          TINYINT(1)   NOT NULL DEFAULT 1,
  criado_em      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_tr_ent FOREIGN KEY (cam_entrada_id) REFERENCES cameras(id) ON DELETE CASCADE,
  CONSTRAINT fk_tr_sai FOREIGN KEY (cam_saida_id) REFERENCES cameras(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Toda placa lida nas câmeras de algum trecho (só texto; apagadas depois de 48 h).
-- A foto fica num cache temporário (storage/tmp) e só é guardada se a passagem virar prova de infração.
CREATE TABLE IF NOT EXISTS passagens (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  camera_id       INT UNSIGNED NOT NULL,
  placa           VARCHAR(12)  NOT NULL,
  ocorrido_em     DATETIME(3)  NOT NULL,
  faixa           INT          NULL,
  tipo_veiculo    VARCHAR(40)  NULL,
  cor_veiculo     VARCHAR(30)  NULL,
  marca           VARCHAR(40)  NULL,
  placa_confianca INT          NULL,
  velocidade      INT          NULL,             -- velocidade pontual medida pela câmera, se houver
  fotos_tmp       JSON         NULL,             -- [{tipo, caminho}] no cache temporário
  evento_id       BIGINT UNSIGNED NULL,          -- registro (LPR ou infração) desta passagem, quando existe
  INDEX ix_pass_cam (camera_id, placa, ocorrido_em),
  INDEX ix_pass_data (ocorrido_em),
  INDEX ix_pass_placa (placa, ocorrido_em),
  CONSTRAINT fk_pass_cam FOREIGN KEY (camera_id) REFERENCES cameras(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Cada veículo que passou em A e depois em B: base do monitoramento e do dashboard do trecho.
CREATE TABLE IF NOT EXISTS trecho_pares (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  trecho_id   INT UNSIGNED NOT NULL,
  placa       VARCHAR(12)  NOT NULL,
  entrada_id  BIGINT UNSIGNED NOT NULL,          -- passagens.id em A
  saida_id    BIGINT UNSIGNED NOT NULL,          -- passagens.id em B
  entrada_em  DATETIME(3)  NOT NULL,
  saida_em    DATETIME(3)  NOT NULL,
  tempo_s     DECIMAL(8,1) NOT NULL,
  vel_media   DECIMAL(5,1) NOT NULL,
  tipo_veiculo VARCHAR(40) NULL,
  aproximado  TINYINT(1)   NOT NULL DEFAULT 0,   -- placa bateu com 1 caractere de diferença
  excesso     TINYINT(1)   NOT NULL DEFAULT 0,
  evento_id   BIGINT UNSIGNED NULL,              -- infração gerada
  INDEX ix_par_trecho (trecho_id, saida_em),
  INDEX ix_par_entrada (entrada_id),
  CONSTRAINT fk_par_trecho FOREIGN KEY (trecho_id) REFERENCES trechos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- SAT (análise de tráfego, câmera ITSCAM no modo SAT, sem placa) ----------
-- Um veículo por linha; guardado por SAT_RETENCAO_DIAS (padrão 7). Os agregados de 5 min ficam.
CREATE TABLE IF NOT EXISTS sat_passagens (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  camera_id   INT UNSIGNED NOT NULL,
  ocorrido_em DATETIME(3)  NOT NULL,
  faixa       TINYINT UNSIGNED NOT NULL,        -- 1 = mais à direita no sentido do tráfego
  classe      TINYINT UNSIGNED NOT NULL,        -- 0 desc. 1 carro 2 moto 3 caminhão 4 ônibus 5 pickup 6 SUV 7 van 8 reboque
  velocidade  DECIMAL(5,1) NULL,
  comprimento DECIMAL(5,2) NULL,
  confianca   DECIMAL(4,3) NULL,
  headway_s   DECIMAL(7,2) NULL,                -- frente a frente com o veículo anterior da mesma faixa
  gap_s       DECIMAL(7,2) NULL,                -- traseira do anterior até a frente deste
  headway_m   DECIMAL(7,1) NULL,
  gap_m       DECIMAL(7,1) NULL,
  fonte_hw    ENUM('camera','servidor') NULL,
  lote_id     BIGINT NULL,
  idx         SMALLINT NULL,
  UNIQUE KEY uq_sat (camera_id, lote_id, ocorrido_em, idx),
  INDEX ix_sat_cam (camera_id, ocorrido_em),
  INDEX ix_sat_data (ocorrido_em),
  CONSTRAINT fk_sat_cam FOREIGN KEY (camera_id) REFERENCES cameras(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Somas brutas a cada 5 min (médias calculadas no fim: nunca "média das médias")
CREATE TABLE IF NOT EXISTS sat_agregado (
  camera_id  INT UNSIGNED NOT NULL,
  inicio     DATETIME     NOT NULL,
  faixa      TINYINT UNSIGNED NOT NULL,
  classe     TINYINT UNSIGNED NOT NULL,
  n          INT UNSIGNED NOT NULL DEFAULT 0,
  n_vel      INT UNSIGNED NOT NULL DEFAULT 0,
  soma_vel   DOUBLE NOT NULL DEFAULT 0,
  soma_vel2  DOUBLE NOT NULL DEFAULT 0,
  max_vel    DECIMAL(5,1) NULL,
  n_acima    INT UNSIGNED NOT NULL DEFAULT 0,  -- acima do limite da via
  n_hw       INT UNSIGNED NOT NULL DEFAULT 0,  -- com headway conhecido
  soma_hw    DOUBLE NOT NULL DEFAULT 0,
  n_hw1      INT UNSIGNED NOT NULL DEFAULT 0,  -- headway < 1 s
  n_hw2      INT UNSIGNED NOT NULL DEFAULT 0,  -- < 2 s
  n_hw3      INT UNSIGNED NOT NULL DEFAULT 0,  -- < 3 s
  n_hw5      INT UNSIGNED NOT NULL DEFAULT 0,  -- < 5 s
  ocup_s     DOUBLE NOT NULL DEFAULT 0,        -- tempo ocupando a zona de detecção
  soma_comp  DOUBLE NOT NULL DEFAULT 0,
  PRIMARY KEY (camera_id, inicio, faixa, classe),
  INDEX ix_satag_data (inicio)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Gravações de vídeo sob demanda (botão Gravar do Ao Vivo). O arquivo fica em storage/gravacoes/AAAA-MM/.
CREATE TABLE IF NOT EXISTS gravacoes (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  camera_id    INT UNSIGNED NOT NULL,
  usuario_id   INT UNSIGNED NULL,
  usuario_txt  VARCHAR(60)  NULL,             -- quem iniciou
  parado_por   VARCHAR(60)  NULL,             -- quem parou (ou "limite"/"servidor")
  inicio       DATETIME(3)  NOT NULL,
  fim          DATETIME(3)  NULL,
  duracao_s    INT UNSIGNED NULL,
  arquivo      VARCHAR(255) NULL,             -- caminho relativo ao storage (servido em /media)
  tamanho      BIGINT UNSIGNED NULL,
  status       ENUM('gravando','concluida','erro') NOT NULL DEFAULT 'gravando',
  descricao    VARCHAR(300) NULL,
  erro         VARCHAR(300) NULL,
  KEY idx_grav_cam (camera_id, inicio),
  KEY idx_grav_inicio (inicio)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Integração PRF: tokens de acesso à API (/api/prf/v1). No banco fica só o hash do token.
CREATE TABLE IF NOT EXISTS api_tokens (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nome        VARCHAR(80)  NOT NULL,
  prefixo     VARCHAR(12)  NOT NULL,              -- início do token, para reconhecer na tela
  token_hash  CHAR(64)     NOT NULL UNIQUE,       -- SHA-256
  criado_por  INT UNSIGNED NULL,
  criado_em   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ultimo_uso  DATETIME     NULL,
  ultimo_ip   VARCHAR(45)  NULL,
  consultas   INT UNSIGNED NOT NULL DEFAULT 0,
  revogado_em DATETIME     NULL,
  CONSTRAINT fk_tok_usuario FOREIGN KEY (criado_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Consultas feitas pela API da PRF
CREATE TABLE IF NOT EXISTS api_log (
  id       BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  token_id INT UNSIGNED NULL,
  em       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ip       VARCHAR(45)  NULL,
  rota     VARCHAR(255) NOT NULL,
  qtd      INT UNSIGNED NOT NULL DEFAULT 0,
  status   SMALLINT UNSIGNED NOT NULL DEFAULT 200,
  ms       INT UNSIGNED NULL,
  INDEX ix_apilog_em (em),
  CONSTRAINT fk_apilog_token FOREIGN KEY (token_id) REFERENCES api_tokens(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Configurações alteradas pela tela Sistema → Configurações (sobrepõem o .env; sem linha = vale o .env)
CREATE TABLE IF NOT EXISTS configuracoes (
  chave          VARCHAR(60)  NOT NULL PRIMARY KEY,
  valor          VARCHAR(500) NOT NULL,            -- JSON
  atualizado_por INT UNSIGNED NULL,
  atualizado_em  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_cfg_usuario FOREIGN KEY (atualizado_por) REFERENCES usuarios(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Telemetria do servidor: uma linha por minuto (Sistema → Telemetria). Guardada por TELEMETRIA_DIAS (30).
CREATE TABLE IF NOT EXISTS telemetria (
  em             DATETIME     NOT NULL PRIMARY KEY,
  cpu            TINYINT UNSIGNED NULL,          -- % de CPU da máquina
  mem            TINYINT UNSIGNED NULL,          -- % de memória da máquina
  carga          DECIMAL(6,2) NULL,              -- load average 1 min
  rss_mb         INT UNSIGNED NULL,              -- memória do processo Node
  rede_tx_kbps   INT UNSIGNED NULL,              -- saindo do servidor
  rede_rx_kbps   INT UNSIGNED NULL,              -- chegando no servidor
  disco_livre_gb DECIMAL(8,1) NULL,
  usuarios       SMALLINT UNSIGNED NULL,
  abas           SMALLINT UNSIGNED NULL,
  video          SMALLINT UNSIGNED NULL,         -- pessoas vendo vídeo ao vivo
  gravando       SMALLINT UNSIGNED NULL,
  cams_online    SMALLINT UNSIGNED NULL,
  cams_total     SMALLINT UNSIGNED NULL,
  eventos        INT UNSIGNED NULL,              -- eventos recebidos das câmeras no minuto
  registros      INT UNSIGNED NULL,              -- registros gravados no minuto
  sat            INT UNSIGNED NULL,              -- veículos SAT no minuto
  req            INT UNSIGNED NULL,              -- requisições da API no minuto
  req_ms         INT UNSIGNED NULL,              -- tempo médio de resposta
  req_ms_max     INT UNSIGNED NULL,
  req_erros      INT UNSIGNED NULL,              -- respostas 5xx
  lag_ms         INT UNSIGNED NULL               -- atraso do Node (p99): alto = servidor engasgando
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Telemetria das câmeras: a cada minuto, se a câmera respondeu (HTTP e RTSP, através do túnel) e em quanto tempo
CREATE TABLE IF NOT EXISTS telemetria_cameras (
  em              DATETIME     NOT NULL,
  camera_id       INT UNSIGNED NOT NULL,
  http_ok         TINYINT(1)   NULL,             -- NULL = não testado (câmera só envia)
  http_ms         INT UNSIGNED NULL,
  http_erro       VARCHAR(60)  NULL,
  rtsp_ok         TINYINT(1)   NULL,
  rtsp_ms         INT UNSIGNED NULL,
  rtsp_erro       VARCHAR(60)  NULL,
  estado          VARCHAR(30)  NULL,             -- conexão de eventos (online, erro, ...)
  ultimo_evento_s INT UNSIGNED NULL,             -- segundos desde o último evento recebido
  PRIMARY KEY (em, camera_id),
  INDEX ix_telcam_cam (camera_id, em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Sugestões, melhorias e problemas enviados pelos usuários (botão "Sugestões" no topo)
CREATE TABLE IF NOT EXISTS sugestoes (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  usuario_id     INT UNSIGNED NULL,
  usuario_txt    VARCHAR(60)  NOT NULL,
  tipo           ENUM('melhoria','problema','duvida') NOT NULL DEFAULT 'melhoria',
  tela           VARCHAR(120) NULL,                 -- nome da tela (escolhida ou a que estava aberta)
  rota           VARCHAR(200) NULL,
  texto          TEXT NOT NULL,
  imagem         VARCHAR(200) NULL,                 -- print colado ou anexado (storage/sugestoes/AAAA-MM/)
  contexto       JSON NULL,                         -- navegador, tamanho da janela, perfil
  status         ENUM('nova','analise','planejada','feita','descartada') NOT NULL DEFAULT 'nova',
  resposta       VARCHAR(1000) NULL,
  respondido_por VARCHAR(60)  NULL,
  respondido_em  DATETIME     NULL,
  autor_viu      TINYINT(1)   NOT NULL DEFAULT 1,   -- 0 = mudou o status ou tem resposta que o autor ainda não abriu
  criado_em      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX ix_sug_status (status),
  INDEX ix_sug_usuario (usuario_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Sessões de login: uma por usuário quando a sessão única está ligada (Configurações → Acesso).
-- Viva = não encerrada, não expirada e com uso nos últimos N minutos (a tela aberta renova a cada minuto).
CREATE TABLE IF NOT EXISTS sessoes (
  id           CHAR(32)     NOT NULL PRIMARY KEY,
  usuario_id   INT UNSIGNED NOT NULL,
  criada_em    DATETIME     NOT NULL,
  ultimo_uso   DATETIME     NOT NULL,
  expira_em    DATETIME     NOT NULL,
  ip           VARCHAR(64)  NULL,
  navegador    VARCHAR(300) NULL,
  encerrada_em DATETIME     NULL,
  motivo       VARCHAR(160) NULL,
  INDEX ix_sessao_usuario (usuario_id, encerrada_em),
  CONSTRAINT fk_sessao_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Enquadramentos (artigos do CTB / códigos de infração da PRF). Um registro pode ter mais de um enquadramento
-- (ex.: sem cinto + celular na mesma foto). Lista mantida em Triagem → Regras e motivos → Enquadramentos.
CREATE TABLE IF NOT EXISTS enquadramentos (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ref         VARCHAR(40)  NULL UNIQUE,            -- identificador da carga inicial (não muda)
  codigo      VARCHAR(20)  NULL,                   -- código da infração (RENAINF/PRF), quando a PRF passar a lista
  artigo      VARCHAR(60)  NOT NULL,               -- ex.: Art. 167
  descricao   VARCHAR(300) NOT NULL,
  gravidade   ENUM('leve','media','grave','gravissima') NULL,
  ativo       TINYINT(1)   NOT NULL DEFAULT 1,
  ordem       INT          NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Quais enquadramentos cada analítico sugere; padrao=1 já vem marcado. regra (opcional): {"excesso_min":20,"excesso_max":50} em %
CREATE TABLE IF NOT EXISTS analitico_enquadramentos (
  chave             VARCHAR(30)  NOT NULL,
  enquadramento_id  INT UNSIGNED NOT NULL,
  padrao            TINYINT(1)   NOT NULL DEFAULT 0,
  regra             JSON         NULL,
  PRIMARY KEY (chave, enquadramento_id),
  CONSTRAINT fk_ae_analitico FOREIGN KEY (chave) REFERENCES analiticos(chave) ON DELETE CASCADE,
  CONSTRAINT fk_ae_enq FOREIGN KEY (enquadramento_id) REFERENCES enquadramentos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Enquadramentos de cada registro (confirmados pelo agente na triagem/revisão)
CREATE TABLE IF NOT EXISTS evento_enquadramentos (
  evento_id         BIGINT UNSIGNED NOT NULL,
  enquadramento_id  INT UNSIGNED    NOT NULL,
  origem            ENUM('analitico','agente','juntado') NOT NULL DEFAULT 'agente',
  de_evento_id      BIGINT UNSIGNED NULL,          -- origem 'juntado': registro da mesma passagem que trouxe este enquadramento
  usuario_id        INT UNSIGNED    NULL,
  criado_em         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (evento_id, enquadramento_id),
  CONSTRAINT fk_ee_evento FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE CASCADE,
  CONSTRAINT fk_ee_enq FOREIGN KEY (enquadramento_id) REFERENCES enquadramentos(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
