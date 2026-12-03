-- Catálogo de analíticos (os 14 da câmera) e mapeamento dos códigos de evento.
-- Pode rodar de novo sem duplicar (INSERT ... ON DUPLICATE KEY UPDATE).

INSERT INTO analiticos (chave, nome, grupo, descricao, infracao, destaque) VALUES
 ('cinto',          'Condutor sem cinto',         'cond', 'Condutor sem cinto de segurança.', 1, 1),
 ('passageiro',     'Passageiro sem cinto',       'cond', 'Passageiro do banco dianteiro sem cinto.', 1, 1),
 ('celular',        'Uso de celular',             'cond', 'Condutor usando celular ao dirigir.', 1, 1),
 ('capacete',       'Sem capacete',               'moto', 'Motociclista ou garupa sem capacete.', 1, 1),
 ('sobrecarga',     'Sobrecarga de passageiros',  'moto', 'Mais ocupantes do que o permitido na moto.', 1, 0),
 ('fumar',          'Fumar ao dirigir',           'cond', 'Condutor fumando.', 1, 0),
 ('velocidade',     'Excesso de velocidade',      'circ', 'Acima do limite configurado.', 1, 0),
 ('devagar',        'Muito devagar',              'circ', 'Abaixo da velocidade mínima.', 1, 0),
 ('contramao',      'Contramão',                  'circ', 'Sentido oposto da faixa.', 1, 0),
 ('faixa',          'Mudança de faixa proibida',  'circ', 'Transposição de faixa contínua.', 1, 0),
 ('estacionamento', 'Estacionamento irregular',   'circ', 'Parada em local proibido.', 1, 0),
 ('naomotor',       'Veículo não motorizado',     'circ', 'Não motorizado em faixa proibida.', 1, 0),
 ('congest',        'Trânsito congestionado',     'traf', 'Fila ou congestionamento.', 0, 0),
 ('anpr',           'ANPR · leitura de placa',    'traf', 'Leitura de placa de todos os veículos.', 0, 0)
ON DUPLICATE KEY UPDATE nome=VALUES(nome), grupo=VALUES(grupo), descricao=VALUES(descricao), infracao=VALUES(infracao), destaque=VALUES(destaque);

-- EM LABORATÓRIO: IA rodando NO SERVIDOR sobre a foto que chega (não vem da câmera).
-- gatilho = quais fotos cada um analisa: pelo analítico da câmera ("chaves") e/ou pela classificação do veículo ("veiculos").
-- Aparecem só na tela Analíticos e nunca geram registro. Chave Habilitado (coluna ativo): Não por padrão; com Sim o servidor
-- passa a olhar as fotos do gatilho (hoje só conta, pois nenhum algoritmo está ligado).
-- Para liberar um deles: troque o 1 de "laboratorio" por 0 e rode  npm run db:init  (ou o atualizar.sh).
INSERT INTO analiticos (chave, nome, grupo, descricao, infracao, destaque, ativo, laboratorio, execucao, gatilho) VALUES
 ('crianca_banco', 'Criança no banco dianteiro', 'cond', 'Criança menor de 10 anos no banco do passageiro (CTB art. 64 e 168).', 1, 0, 0, 1, 'servidor',
   '{"chaves":["cinto","passageiro","celular"]}'),
 ('crianca_moto',  'Criança na moto',            'moto', 'Criança menor de 10 anos transportada na moto (CTB art. 244, V).', 1, 0, 0, 1, 'servidor',
   '{"chaves":["capacete","sobrecarga"],"veiculos":["Motocicleta"]}'),
 ('cacamba',       'Pessoas na caçamba',         'cond', 'Passageiros no compartimento de carga (CTB art. 230, II). Por enquanto só separa as caminhonetes; nenhum algoritmo previsto.', 1, 0, 0, 1, 'servidor',
   '{"veiculos":["Caminhonete"]}')
ON DUPLICATE KEY UPDATE nome=VALUES(nome), grupo=VALUES(grupo), descricao=VALUES(descricao), infracao=VALUES(infracao),
  execucao=VALUES(execucao), gatilho=VALUES(gatilho);  -- "laboratorio" nasce 1; liberar é pela tela Analíticos

-- EM LABORATÓRIO, a partir dos dados SAT (sem foto, só estatística por enquanto)
INSERT INTO analiticos (chave, nome, grupo, descricao, infracao, destaque, ativo, laboratorio, execucao, gatilho) VALUES
 ('distancia_seg', 'Não guardar distância de segurança', 'circ', 'Headway abaixo de 1 s a 60 km/h ou mais (CTB art. 192). Calculado sobre os dados SAT.', 1, 0, 0, 1, 'servidor',
   '{"sat":"headway < 1 s com velocidade ≥ 60 km/h"}'),
 ('faixa_direita', 'Pesado fora da faixa da direita', 'circ', 'Caminhão, carreta ou ônibus na faixa mais à esquerda (CTB art. 185, II). Pelos dados SAT e pelas leituras de placa (LPR) com a faixa.', 1, 0, 0, 1, 'servidor',
   '{"sat":"caminhão, ônibus ou reboque na faixa mais à esquerda","lpr":"leitura de placa de caminhão, carreta ou ônibus na faixa mais à esquerda"}')
ON DUPLICATE KEY UPDATE nome=VALUES(nome), grupo=VALUES(grupo), descricao=VALUES(descricao), infracao=VALUES(infracao),
  execucao=VALUES(execucao), gatilho=VALUES(gatilho);  -- "ativo" (Habilitado) e "laboratorio" nascem assim e depois é a tela que manda

-- Códigos do HTTP API (eventManager / snapManager) e do ITSAPI (ViolationType).
-- Se a câmera mandar um código que não está aqui, ele aparece em Diagnóstico > Eventos brutos;
-- basta incluir a linha correspondente.
INSERT INTO analitico_codigos (codigo, chave) VALUES
 ('TrafficJunction','anpr'), ('TrafficSnap','anpr'), ('Tollgate','anpr'), ('TrafficPassing','anpr'),
 ('TrafficOverSpeed','velocidade'), ('Overspeed','velocidade'),
 ('TrafficUnderSpeed','devagar'), ('UnderSpeed','devagar'),
 ('TrafficRetrograde','contramao'), ('Retrograde','contramao'),
 ('TrafficOverLine','faixa'), ('Overline','faixa'), ('TrafficCrossLane','faixa'), ('TrafficOverYellowLine','faixa'),
 ('TrafficParking','estacionamento'), ('TrafficStay','estacionamento'),
 ('TrafficWithoutSafeBelt','cinto'), ('TrafficPassengerWithoutSafeBelt','passageiro'),
 ('TrafficDriverCalling','celular'),
 ('TrafficDriverSmoking','fumar'),
 ('TrafficJam','congest'),
 ('TrafficNonMotorInMotorRoute','naomotor'), ('TrafficNonMotorOverload','sobrecarga'),
 ('TrafficNonMotorWithoutSafehat','capacete'), ('TrafficNonMotorWithoutSafeHat','capacete'),
 ('ITSCAM_LPR','anpr')
ON DUPLICATE KEY UPDATE chave=VALUES(chave);

-- Velocidade média: calculada no servidor entre duas câmeras (tela Velocidade Média > Trechos)
INSERT INTO analiticos (chave, nome, grupo, descricao, infracao, destaque, ativo, laboratorio, execucao, gatilho) VALUES
 ('vel_media', 'Velocidade média', 'circ', 'Média no trecho entre duas câmeras acima do limite (placa lida na entrada e na saída).', 1, 1, 1, 0, 'servidor', NULL)
ON DUPLICATE KEY UPDATE nome=VALUES(nome), grupo=VALUES(grupo), descricao=VALUES(descricao), infracao=VALUES(infracao), execucao=VALUES(execucao);
