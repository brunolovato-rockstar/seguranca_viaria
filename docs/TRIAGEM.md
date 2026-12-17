# Triagem de infrações e perfis de acesso

Regras de funcionamento da mesa de triagem e dos perfis de acesso do sistema Segurança Viária. Use este arquivo para:

- consultar como o sistema se comporta hoje;
- saber onde mexer quando uma regra mudar;
- gerar documentação para a PRF.

Conceito validado em 04/12/2026 (doc "Triagem de infrações — conceito").

| Decisão | Valor atual | Onde muda |
| --- | --- | --- |
| Quem tria | Agente da PRF | Perfis (tela Usuários e perfis) |
| Etapas antes do envio | 2: o agente valida e o revisor confere tudo, com filtro por tipo de infração | Triagem → Regras e motivos |
| Agentes ao vivo | Sem limite: quem se loga e fica Disponível entra na distribuição | — |
| Tempo limite de análise | Nenhum. O sistema só controla o status do agente e o do registro | — |
| Prazo da infração até a notificação | 25 dias, com alertas aos 15, 20 e 23 dias | Triagem → Regras e motivos |
| Motivos de descarte | Lista pré-cadastrada; a definitiva será levantada com a PRF | Triagem → Regras e motivos |
| Lotes | Diário, por tipo de infração; a rotina da noite (23h) fecha e libera | Triagem → Regras e motivos |

---

## 1. Fluxo

```mermaid
flowchart LR
  A[Infração detectada] --> B{Agente ativo<br/>ao vivo?}
  B -- sim --> F[Fila ao vivo]
  B -- não --> P[Passivo]
  F --> AN[Em análise<br/>1 por agente]
  P --> AP[Em análise<br/>pelo passivo]
  AN & AP -->|Validar| V[Validado<br/>1ª etapa]
  AN & AP -->|Descartar + motivo| D[Descartado]
  AN -->|Devolver| F
  AP -->|Pular| P
  V --> R[Em revisão<br/>2ª etapa]
  R -->|Aprovar| OK[Aprovado → lote do dia]
  R -->|Descartar + motivo| D
  R -->|Devolver à 1ª etapa| F
  OK --> L[Lote fecha na rotina da noite] --> PRF[PRF coleta pela API]
  D -->|Reabrir · supervisor| P
```

Só infrações (analítico com `infracao = 1`) passam pela triagem. A leitura de placa (ANPR) fica com estado `na` e não entra na triagem.

## 2. Estados do registro

A coluna `eventos.triagem` guarda o estado. Um registro tem um estado de cada vez.

| Estado | Nome na tela | O que significa | Quem está com ele |
| --- | --- | --- | --- |
| `na` | Não se aplica | Não é infração (ANPR etc.) | — |
| `pendente` | Passivo | Chegou sem agente ativo, foi devolvido sem ninguém para receber, ou foi reaberto | ninguém |
| `fila` | Na fila | Espera o próximo agente livre (triagem ao vivo) | ninguém |
| `analise` | Em análise | Com um agente, na 1ª etapa. `triagem_origem` = `aovivo` ou `passivo` | `triagem_usuario_id` |
| `validado` | Aguarda revisão | 1ª etapa feita (`validado_por`) | ninguém |
| `revisao` | Em revisão | Com um revisor, na 2ª etapa | `triagem_usuario_id` |
| `aprovado` | Aprovado | Pronto para a PRF: entra no lote aberto do dia (`lote_id`) | — |
| `descartado` | Descartado | Tem motivo (`descarte_motivo_id`) e não vai para a PRF | — |

Campos de apoio em `eventos`:

| Campo | Uso |
| --- | --- |
| `triagem_desde` | Entrada no estado atual; dá o tempo em cada etapa |
| `triagem_evitar_id` | Quem devolveu por último: essa pessoa não recebe o registro de novo |
| `devolucoes` | Quantas vezes o registro voltou à fila |
| `revisado_por`, `revisado_em` | 2ª etapa |
| `descarte_motivo_id`, `descarte_obs` | Motivo e observação do descarte |
| `lote_id` | Lote de envio |

`status_validacao` e `status_prf` continuam existindo para o resto do sistema:

- `aprovado` deixa `status_validacao = 'validado'`.
- `descartado` deixa `status_validacao = 'descartado'` e `status_prf = 'na'`.
- `status_prf` só vira `fila` (disponível para a API) quando o lote fecha.

## 3. Transições

Toda mudança passa por uma função só, `mudar()` em `server/src/services/triagem.js`. Ela:

- muda um registro de cada vez, porque o servidor é um processo só, o que garante que duas pessoas nunca peguem o mesmo registro;
- confere o estado atual e se o registro está com a pessoa;
- grava uma linha em `evento_log` com quem, quando, `estado_de` → `estado_para`, motivo e `duracao_s` (tempo no estado anterior).

| De | Para | Ação (`evento_log.acao`) | Quem | Regra |
| --- | --- | --- | --- | --- |
| `pendente` | `fila` | Entrou na fila de triagem | sistema | Infração nova com pelo menos um agente ativo |
| `fila` | `pendente` | Foi para o passivo | sistema | Nenhum agente ativo (todos saíram ou estão em pausa) |
| `fila` | `analise` | Em análise | sistema | Entregue ao agente livre há mais tempo; o registro mais antigo sai primeiro |
| `pendente` | `analise` | Em análise | agente | Passivo: escolheu na lista ou pediu o próximo |
| `analise` | `validado` | Validado (1ª etapa) | agente | Com 2 etapas |
| `analise` | `aprovado` | Validado e aprovado | agente | Com 1 etapa |
| `analise` | `fila` ou `pendente` | Devolvido | agente | Vai para outro agente (`triagem_evitar_id`); para o passivo se não houver agente ativo |
| `analise` | `pendente` | Pulado | agente | Passivo: deixa lá e abre o próximo |
| `analise` | `descartado` | Descartado | agente | Motivo obrigatório |
| `validado` | `revisao` | Em revisão | revisor | Não pode ser quem validou na 1ª etapa |
| `revisao` | `aprovado` | Aprovado (2ª etapa) | revisor | Entra no lote do dia |
| `revisao` | `descartado` | Descartado | revisor | Motivo obrigatório |
| `revisao` | `fila` ou `pendente` | Devolvido à 1ª etapa | revisor | Apaga a validação; o agente que validou não recebe de novo |
| `analise` / `revisao` | volta ao estado anterior | Solto | sistema ou usuário | A pessoa fechou o registro ou saiu da tela (ver 4.3) |
| `descartado` | `pendente` | Reaberto | supervisor | Item "Reabrir descartados" no perfil |

Quando o lote fecha, o registro não muda de estado: ganha `status_prf = 'fila'` e a linha "Disponível para a PRF (API)" na trilha.

## 4. Fila e agentes ao vivo

### 4.1 Regras da distribuição

- **Agente ao vivo** é quem está com a tela **Triagem ao vivo** ou **Vídeo Ao Vivo** aberta e escolheu **Disponível** ou **Pausa**.
- **No Vídeo Ao Vivo:** a faixa "Triagem ao vivo", acima das câmeras, tem Disponível e Pausa. A infração entregue ao agente abre num pop-up por cima do vídeo, com Validar, Descartar e Devolver.
  - Fechar (Esc) só esconde o pop-up: o registro continua com o agente, e o botão "Abrir #id" na faixa traz de volta.
  - Com dois ou mais agentes, cada infração vai para um só.
- **Agente ativo** está Disponível ou tem um registro em análise ao vivo.
- **Um registro por vez.** A próxima infração só chega quando o agente decide a atual.
- **Ordem da fila:** a infração mais antiga primeiro (`ocorrido_em`). Como o prazo conta a partir da infração, o mais antigo é também o mais perto do prazo.
- **Quem recebe:** o agente livre há mais tempo.
- **Sem limite de agentes.** Sem tempo limite de análise.
- **Sem agente ativo, não há fila:** a infração nova vai para o passivo. Quando o último agente ativo sai ou pausa, o que estava na fila também vai para o passivo.
- **O passivo não volta para a fila ao vivo.** Ele é triado na tela Passivo.

### 4.2 Status do agente (Painel da triagem)

| Status | Quando |
| --- | --- |
| Disponível | Na tela ao vivo, modo Disponível, sem registro |
| Em análise | Com um registro na 1ª etapa (ao vivo ou passivo) |
| Em revisão | Com um registro na 2ª etapa |
| Pausa | Na tela ao vivo, modo Pausa |
| No passivo / revisão | Com a tela Passivo ou Revisão aberta, sem registro |
| Offline | Sem nenhuma tela de triagem aberta |

### 4.3 Tela fechada e servidor reiniciado

- A presença vem do WebSocket: cada tela avisa a página aberta.
- Se a pessoa sai da tela, o registro que estava com ela volta depois de **20 s**. A folga existe para recarregar a página.
  - 1ª etapa ao vivo: volta para a fila, ou para o passivo se não houver agente ativo.
  - Passivo: volta para o passivo.
  - Revisão: volta para "aguarda revisão".
- O agente que fechou a tela sai da distribuição e precisa clicar em Disponível de novo.
- Depois de reiniciar, o servidor espera **45 s** para as telas reconectarem; a tela ao vivo reenvia o modo sozinha.
- Uma verificação a cada 60 s solta o que tiver ficado preso.

### 4.4 Vídeo da infração

- O clipe fica pronto uns 20 s depois da infração. Até lá, a aba mostra "Vídeo: gerando…" e o registro se atualiza sozinho.
- Se o clipe não sair, o histórico do registro ganha a linha **"Sem clipe de vídeo"** com o motivo, e a aba mostra "Sem vídeo" com esse motivo. Os motivos possíveis:
  - câmera sem RTSP no buffer;
  - vídeo parado no horário da infração;
  - falha do ffmpeg;
  - pouco espaço em disco.
- A decisão não depende do vídeo: dá para validar só com as fotos.
- **Diagnóstico** (Sistema → Diagnóstico → **Vídeo das infrações**, perfil com Diagnóstico · agir):
  - O caminho do vídeo por câmera, em três etapas com luz verde, amarela ou vermelha:
    1. **Câmera → go2rtc:** Mbps que chegam.
    2. **Buffer:** pedaços de ~2 s em `storage/tmp/ring/<câmera>`, idade do último pedaço e erro do ffmpeg.
    3. **Vídeo que chega:** codec, resolução e quadros por segundo.
  - **Gerar vídeo de teste** junta os últimos 10 s do buffer num MP4 e mostra na tela. Se tocar ali, o clipe da infração também sai.
  - **Reiniciar buffer** refaz o stream no go2rtc com a URL RTSP atual.
  - Lista os últimos resultados com o motivo, e alerta quando há infração **sem resposta**: nem clipe nem "sem clipe" no histórico. Isso indica falha no servidor; o log traz a linha `[clipe #id] não agendado: …`. Conta só o que chegou depois que o servidor ligou, para uma versão antiga não gerar alarme falso.
  - Velocidade média usa o vídeo da câmera de **saída** do trecho. Sem URL RTSP nela, o motivo é "A câmera CAM-xx não tem URL RTSP cadastrada".
  - Rota: `GET /api/sistema/clipes`, `POST /api/sistema/clipes/:camera/teste` e `POST /api/sistema/clipes/:camera/reiniciar`. Código em `services/clipes.js` (`diagnosticoClipes`, `clipeTeste`, `reiniciarBuffer`) e `web/src/components/DiagClipes.jsx`.

## 5. Passivo e revisão

- Lista ordenada pelo prazo, com filtros por tipo, câmera, prazo (alerta 1, 2, 3 e vencidos), período e placa.
- **Próximo, próximo:** depois de cada decisão, abre sozinho o próximo dos mesmos filtros.
- **Tela cheia (F):** a lista e os filtros recolhem numa faixa à esquerda, que mostra o total, os filtros ligados e quantos já foram feitos. O registro ocupa a tela sem rolagem:
  - foto ou vídeo grande à esquerda;
  - placa, dados e histórico numa coluna à direita;
  - os botões de decisão no topo.
  A escolha fica guardada no navegador. A Triagem ao vivo usa o mesmo layout.
- **Passivo:**
  - Validar, Descartar ou Pular.
  - Descarte em grupo: só registros pendentes, com o mesmo motivo; o que já estiver com alguém é ignorado.
- **Revisão:**
  - Aprovar, Descartar ou Devolver à 1ª etapa.
  - Chips por tipo de infração para revisar um tipo de cada vez.
  - O que a pessoa validou aparece apagado e não pode ser revisado por ela.
- **Etapa única:** com 1 etapa configurada, a tela Revisão some do menu. O que estava "aguarda revisão" é aprovado na hora, com a validação da 1ª etapa.

### 5.1 Conferência do veículo (cadastro pela placa)

Na triagem, o veículo da foto tem que ser o da placa lida. A coluna à direita do registro mostra a placa (com **Corrigir**) e a tabela **Câmera × Cadastro**, com o que a base (Denatran) tem para aquela placa. A consulta é uma flag em Configurações, **desligada por padrão**; desligada, a tabela mostra só o que a câmera viu:

| Linha | Câmera | Cadastro (PTX Plate Gateway v1) |
| --- | --- | --- |
| Tipo | `tipo_veiculo` | `extra.tipo_veiculo` (ou espécie, ou segmento) |
| Marca / modelo | `marca` + `modelo` | `marcaModelo` (ou `marca` + `modelo`) |
| Cor | `cor_veiculo` | `cor` |
| Ano · local | — | `ano`/`anoModelo`, `municipio`/`uf` |
| Situação | — | `situacao` e as restrições (`extra.restricao_1` a `4`) |

**Divergências** (a linha fica vermelha, com ✕; quando bate, ✓):

- **Tipo:** compara o grupo, não o nome, porque cada lado usa os seus nomes (SUV, Passeio × AUTOMOVEL, CAMIONETA…). Os grupos são leve, moto, ônibus, caminhão e reboque. Só diverge com grupos diferentes, como moto × carro.
- **Marca:** a marca da câmera precisa aparecer no cadastro. O prefixo "I/" (importado) é ignorado e os apelidos valem: GM = Chevrolet, VW = Volkswagen, MB = Mercedes-Benz…
- **Cor:** branco = BRANCA. Prata e cinza contam como iguais, porque a câmera confunde de noite. "Fantasia" não é comparada.
- **Mensagens:**
  - com divergência, "Divergência com o cadastro: marca, cor";
  - placa sem cadastro (404 ou resposta sem dados), coluna **"Cadastro: não encontrado"** e "Placa não encontrada na base Denatran. Confira se o OCR leu certo";
  - situação irregular ou restrição grave (roubo, furto, judicial, RENAJUD, bloqueio, apreensão…), alerta ⚠ mesmo com o veículo conferindo. Alienação fiduciária e arrendamento aparecem em cinza, só como informação.
- **O que o agente faz quando diverge:** corrige a placa, se o OCR errou, e a consulta refaz sozinha com a placa nova. Se não tem como corrigir, descarta com "Leitura de placa" ou "Veículo não confere com o cadastro" (motivo criado pelo `db-init`).
- **Embaixo da tabela:** "Consulta Denatran · data e hora (guardada)".

**Configuração** (Sistema → Configurações → **Consulta do veículo**). Vale na hora; os padrões vêm do `.env` (`CADASTRO_VEICULO_*`):

| Item | Padrão | Observação |
| --- | --- | --- |
| Consultar o cadastro do veículo pela placa | **desligado** (`CADASTRO_VEICULO_ATIVO=1` liga) | Desligado, a tabela mostra só a coluna **Câmera**, sem aviso e sem consulta: o serviço é pago. Ligado, aparece a coluna Cadastro com as divergências. Muda na hora, sem recarregar a triagem |
| Endereço do serviço | — | Só o endereço base, como `https://servidor` |
| Caminho da consulta | `/api/v1/plates/{placa}` | `{placa}` vira a placa |
| Chave de acesso (token) | — | Guardada **criptografada** no banco (AES-256-GCM, a mesma das senhas das câmeras). A tela só mostra o final, e a chave nunca aparece no log |
| Como enviar a chave | `Authorization: Bearer` | Ou `X-API-Key`, `X-Client-Token`, `Authorization` sem "Bearer", ou `?token=` na URL |
| Nome da base | Denatran | Aparece na triagem |
| Guardar cada consulta por | 24 h | A mesma placa não vai de novo à base nesse tempo, porque a consulta pode ser cobrada. Erros (401, 429, 503, sem resposta) não ficam guardados. Mudar o endereço, a chave ou o caminho limpa o que estava guardado |
| Tempo máximo de espera | 8 s | — |

- **Testar a consulta:** fica no fim do grupo. Consulta uma placa sem cache e mostra o HTTP, o tempo, a URL chamada e os dados que a triagem vai receber. Também mostra o que o gateway informa nos cabeçalhos: consultas restantes no mês e quando a cota renova (`X-RateLimit-*`), se veio do cache dele (`X-Cache`) e o tempo no serviço (`X-Response-Time-Ms`).
- **Instabilidade da base:** com 502, 503 ou 504 o sistema tenta mais uma vez depois de 1,5 s. Se continuar, mostra "Base de consulta fora do ar no momento". O 503 "One of our services is temporarily unavailable" vem da base de origem do gateway, não do endereço nem da chave. Com 429 ou 403 de IP bloqueado, o aviso traz o `Retry-After`.
- **Erros que aparecem na tela:**
  - chave recusada (401), com "confira a chave e como enviá-la em Configurações", e acesso negado ou IP bloqueado (403);
  - limite de consultas (429);
  - base fora do ar ou sem resposta.
- **Rotas internas:** `GET /api/triagem/veiculo/:placa`, para quem tem Registros ou qualquer tela de triagem, e `POST /api/sistema/configuracoes/cadastro/testar {placa}`, para quem tem Configurações · agir.
- **Código:** `server/src/services/cadastroVeiculo.js` (consulta, normalização, cache) e `ConferenciaVeiculo` em `web/src/components/Triagem.jsx` (tabela e divergências).

### 5.2 Tela cheia

- **Topo:** uma linha só, com o nome da tela e os contadores da fila em chips.
- **Lista:** abre clicando na faixa da esquerda e fecha em "Recolher lista", no topo dela. A tecla F alterna as duas coisas.
- **Cabeçalho do registro:** tipo de infração, #id, data e prazo, com as decisões na mesma linha.
- **Resto da altura:** a foto ou o vídeo. Em telas até 1440 px, o ícone e os atalhos dos botões somem para caber.

### 5.3 Triar a partir do pop-up do registro

O pop-up do registro (Registros, Vídeo Ao Vivo, Mapa…) usa o mesmo layout da tela cheia. A foto fica à esquerda e os dados à direita, na altura da janela, sem rolagem.

- **Triar agora (T):** aparece quando o registro está no passivo e a pessoa tem Passivo · agir. Abre `/triagem/passivo?triar=<id>` em tela cheia, já com o registro preso a ela (`POST /api/triagem/pegar {tipo, id}`).
- **Revisar agora (T):** aparece quando o registro está validado e aguardando revisão, a pessoa tem Revisão · agir e não foi ela quem validou. Abre a tela Revisão do mesmo jeito.
- **Registro já pego:** se outra pessoa pegou antes, a tela avisa ("já não está no passivo") e fica na lista.
- **Com outra pessoa:** se o registro está em análise ou em revisão com outro usuário, o pop-up ganha uma **borda âmbar grossa**. No lugar do botão aparece a faixa "Sendo triado por <nome> (<usuário>)", com a origem (ao vivo, passivo ou revisão) e o horário. O pop-up fica só para olhar: não corrige a placa nem oculta áreas.
- **Atualização automática:** o pop-up se atualiza a cada aviso da triagem (WebSocket `triagem`). Quando a pessoa solta o registro sem decidir, a borda some e o "Triar agora" volta sozinho.
- **Com você:** se o registro já está com quem abriu o pop-up, o botão vira **Continuar triagem** e volta para a tela onde ele estava (ao vivo, Passivo ou Revisão).

### 5.4 Enquadramento e mesma passagem

Um registro pode ter **mais de um enquadramento** (ex.: sem cinto e celular na mesma foto). Quem está com o registro (em análise ou em revisão) confirma, tira ou acrescenta; os outros só veem.

```mermaid
flowchart LR
  A[Registro chega] --> P[Padrão do analítico<br/>já marcado]
  P --> AG{Agente}
  AG -- confirma / tira / acrescenta --> G[Gravado no registro]
  AG -- Juntar outro da mesma passagem --> J[Enquadramentos do outro<br/>vêm para este]
  J --> D[Outro: descartado<br/>Juntado a outro registro]
  G --> V[Validar / Aprovar<br/>exige ao menos 1]
  V --> PRF[API da PRF:<br/>enquadramentos + registros_juntados]
```

**Lista de enquadramentos** (Triagem → Regras e motivos → Enquadramentos, tabela `enquadramentos`):

- Cada item tem código (PRF/RENAINF), artigo, descrição, gravidade e ordem.
- A carga inicial é **provisória**: artigos do CTB sem código. Quando a PRF mandar a lista oficial, use **Colar lista da PRF** (uma linha por item: código · artigo · descrição · gravidade, separados por tabulação, `;` ou `|`). O código atualiza o item que já existe; sem código igual, procura pelo artigo e pela descrição; o resto entra como novo.
- Item já usado não é excluído: desative.

**O que cada analítico sugere** (tabela `analitico_enquadramentos`):

| Analítico | Padrão (★) | Outras sugestões |
| --- | --- | --- |
| Condutor sem cinto | Art. 167 (condutor) | Art. 167 (passageiro) |
| Passageiro sem cinto | Art. 167 (passageiro) | — |
| Uso de celular | Art. 252, parágrafo único | Art. 252, VI |
| Fumar ao dirigir | Art. 252, V (provisório) | — |
| Sem capacete | Art. 244, I | Art. 244, II |
| Sobrecarga | Art. 231, VII | — |
| Excesso de velocidade e velocidade média | Art. 218 pela faixa de excesso: I até 20%, II de 20% a 50%, III acima de 50% | — |
| Muito devagar | Art. 219 | — |
| Contramão | Art. 186, I | Art. 186, II |
| Mudança de faixa proibida | Art. 203, V | — |
| Estacionamento irregular | Art. 181, XVIII | — |
| Laboratório: criança no banco, caçamba, criança na moto, distância, faixa da direita | Art. 168, 230 II, 244 V, 192, 185 II | — |
| Veículo não motorizado | nenhum: o agente escolhe | — |

- **Velocidade:** o excesso vem do trecho (velocidade média) ou da velocidade medida sobre o limite da câmera (`cameras.limite_kmh`, ou o `SpeedLimit` que a câmera mandar). Sem limite conhecido, nada vem marcado e a tela pede para escolher o inciso.
- **No registro** (tabela `evento_enquadramentos`, com `origem` = `analitico`, `agente` ou `juntado`):
  - Enquanto ninguém mexe, vale o padrão (aparece como "padrão").
  - A primeira mudança do agente grava tudo e marca `eventos.enq_definido = 1`: a partir daí vale o que ele deixou, mesmo vazio.
  - Ao **validar** (1ª etapa) ou **aprovar** (revisão), o padrão é gravado se ninguém mexeu. Sem nenhum enquadramento, não valida: "Escolha ao menos um enquadramento antes de validar." (regra `triagemEnqObrigatorio`).
  - Cada mudança entra na trilha como **Enquadramento** (`+ Art. 252, VI · − Art. 167`).
- **Na tela:** quadro **Enquadramento** abaixo da conferência do veículo, com borda azul (vermelha quando falta enquadramento), itens com a cor da gravidade e um resumo no cabeçalho do registro, sempre à vista. Clicar no resumo leva ao quadro.

**Mesma passagem** (regra `triagemPassagemS`, padrão ±5 s):

- **O que conta:** outros registros de infração da **mesma câmera**, até ±5 s, com a **mesma placa**. Se um dos dois não tem placa, vale a **mesma faixa**.
- **Sem outro registro na janela:** o quadro mostra, em verde, "Nenhuma outra infração deste veículo nesta câmera em ±5 s: só esta passagem gerou infração".
- **Na tela:** o quadro mostra a lista em âmbar, com foto, horário, diferença em segundos e enquadramentos. O cabeçalho ganha o aviso "N na mesma passagem". Se um enquadramento marcado aqui também está num registro da passagem ainda não juntado, aparece o alerta "Junte para não enviar em dobro".
- **Juntar** (`POST /api/triagem/:id/juntar {outro}`): o sistema só sugere; o agente confirma.
  - Só quem está com o registro pode juntar. O outro precisa estar livre (passivo, fila ou aguardando revisão). Com outra pessoa, aparece "com fulano" e não junta.
  - Os enquadramentos do outro vêm para este (`origem = juntado`, "veio do #N"). O outro sai como **descartado**, com o motivo "Juntado a outro registro (mesma passagem)", `juntado_a = este` e `status_prf = na`. O que já estava juntado ao outro passa para este.
  - Trilha: "Juntou registro" neste e "Juntado" no outro.
- **Reabrir** um juntado (supervisor) separa de novo: ele volta ao passivo, e o principal perde os enquadramentos que vieram dele, se ainda não foi aprovado.
- Se o principal for **descartado**, os juntados continuam descartados. O supervisor pode reabrir.

## 6. Descarte

- Todo descarte exige um motivo ativo de `descarte_motivos`. O motivo pode exigir observação escrita (`exige_texto`).
- Motivos que já vêm com o sistema (`db-init`):

| Motivo | Grupo | Erro do analítico |
| --- | --- | --- |
| Leitura de placa | imagem | não |
| Imagem incompatível | imagem | não |
| Vídeo não conclusivo | vídeo | não |
| Infração não confirmada | analítico | **sim** |
| Veículo oficial ou de emergência | regra | não |
| Duplicado (mesmo veículo e infração) | sistema | não |
| Imagem com falha (escura, borrada, corte) | câmera | não |
| Veículo não confere com o cadastro | regra | não |
| Outro | outros | não (exige observação) |

- `erro_analitico = 1` conta na coluna **Erro do analítico** do Painel: é a taxa de acerto de cada modelo.
- Motivo em uso não é excluído: desative.
- Descartado não vai para a PRF.
- O clipe de vídeo segue a retenção de não validados (`clipesRetencaoDias`).
- O supervisor reabre: o registro volta para o passivo, e a validação e o motivo anteriores ficam só na trilha.

## 7. Lotes de envio à PRF

```mermaid
stateDiagram-v2
  [*] --> aberto: primeira decisão do tipo no dia
  aberto --> liberado: rotina da noite (hora configurada) ou "Fechar agora"
  liberado --> coletado: PRF coletou todos os registros do lote
```

- **Um lote aberto por tipo de infração e por dia.** O registro **aprovado ou descartado** entra no lote aberto do seu tipo no "dia do lote".
  - Desde a 1.5 a PRF recebe também os descartados (com motivo, observação e `juntado_a`), para ter o retrato completo do que a câmera gerou.
  - Juntar (mesma passagem) descarta o outro registro: ele também entra no lote, como descartado, apontando para o que ficou.
  - Reabrir um descartado tira o registro do lote (se o lote ainda está aberto, a contagem cai). A nova decisão entra no lote do dia; se o lote antigo já tinha saído, vai como `reenvio`.
  - Descartes de antes da 1.5 ficaram fora dos lotes (`status_prf = 'na'`) e não são entregues.
- **Dia do lote:** a partir da hora da rotina (padrão 23h), o que for aprovado ou descartado já conta para o dia seguinte.
- **Rotina da noite:** roda a cada minuto e fecha todo lote aberto de um dia que já passou.
  - Se o servidor estiver desligado na hora, fecha quando voltar.
- **Fechar:** o lote fica `liberado`; os registros ganham `status_prf = 'fila'` e `prf_fila_em = agora`, e a API passa a entregá-los.
- **Coletado:** quando todos os registros do lote foram entregues (`status_prf = 'enviado'`).
- **Placa corrigida depois do envio** volta para a fila da API como reenvio, como antes. O lote continua `coletado`.

### API da PRF (versão 1.5)

- 1.5:
  - **Aprovados e descartados.** Cada registro traz `situacao: 'aprovado' | 'descartado'`.
  - O descartado traz `descarte: { motivo, observacao, juntado_a, descartado_por, descartado_em }` e `enquadramentos: []`; no aprovado `descarte` é `null`.
  - **Só os dados por padrão.** Com "Enviar fotos e vídeo pela API da PRF" desligado (Sistema → Configurações → Integração PRF (API), `.env` `PRF_MIDIA=0`), os campos `imagens`, `video` e `video_infracao_s` não aparecem e as rotas de foto e vídeo respondem 403.
  - Ligado, os aprovados voltam a trazer os links; os descartados nunca trazem mídia.
  - `/status` informa `midia: true|false`; `/lotes` informa `aprovados` e `descartados` (e `registros` = soma).
  - `/lotes?situacao=liberado|coletado|confirmado|pendente` filtra a lista (`pendente` = ainda sem confirmação).
  - **Confirmação de recebimento (sugerida à PRF, opcional):** `POST /lotes/{id}/confirmar`, corpo opcional `{ "registros": N }`.
    - Só depois de todos os registros do lote entregues (senão 409 com `faltam`); com `registros` diferente do total, 409.
    - Grava `lotes.confirmado_em` e `confirmado_por` (nome do token); repetir devolve 200 com `ja_confirmado: true`.
    - Na tela Lotes o lote aparece como **Confirmado pela PRF**. Um reenvio posterior (placa corrigida) sai pelo cursor normalmente.

- Cada registro de `/api/prf/v1/registros` ganha:
  - `lote: { id, dia }`
  - `revisado_por` e `revisado_em`
  - 1.4: `enquadramentos: [{ codigo, artigo, descricao, gravidade }]` (os confirmados na triagem; `codigo` fica `null` até a lista oficial ser carregada) e `registros_juntados: [ids]` (registros da mesma passagem juntados a este; desde a 1.5 eles também são entregues, como descartados com `descarte.juntado_a`)
- Novas rotas:
  - `GET /api/prf/v1/lotes?dias=7`: lotes liberados e coletados, com quantidades.
  - `GET /api/prf/v1/lotes/:id`: os registros do lote. Coletar por aqui também marca os registros como entregues.
- Quem coleta registro a registro (`/registros?desde=`) não precisa mudar nada.
- Dicionário em PDF: `docs/Dicionario_Integracao_PRF_v1.5.pdf` (gerado por `docs/gerar_dicionario_prf.py`; cópia em `web/public/docs/` para o botão da tela Integração PRF).

## 8. Prazo e alertas

- **Idade** = dias completos desde `ocorrido_em`.
- **Prazo** = `triagemPrazoDias` (25).
- **Níveis:**

| Nível | Quando |
| --- | --- |
| `ok` | Abaixo do alerta 1 |
| `a1` | Passou de 15 dias |
| `a2` | Passou de 20 dias |
| `a3` | Passou de 23 dias |
| `vencido` | Idade ≥ prazo |

- Alerta com valor 0 fica desligado.
- **Onde aparece:**
  - barra da fila (topo das telas de triagem);
  - chip "faltam N dias" em cada registro;
  - contador do menu Passivo fica vermelho com registros em `a3` ou vencidos;
  - Painel → "Perto do prazo".
- Só contam registros ainda abertos: `fila`, `analise`, `pendente`, `validado` e `revisao`.

## 9. Trilha e métricas

Toda transição grava em `evento_log`:

| Coluna | Conteúdo |
| --- | --- |
| `usuario_id` / `usuario_txt` | Quem fez |
| `criado_em` | Quando |
| `acao` | Nome da ação |
| `estado_de` / `estado_para` | De → para |
| `motivo` | Nome do motivo de descarte |
| `detalhe` | Observação ou contexto |
| `duracao_s` | Tempo no estado anterior |

As métricas do Painel saem só da trilha, sem cronômetro à parte:

| Métrica | Como |
| --- | --- |
| Espera na fila ao vivo | média de `duracao_s` em `fila → analise` |
| Espera no passivo | média de `duracao_s` em `pendente → analise` |
| Tempo de análise (1ª etapa) | média de `duracao_s` em `analise → validado/aprovado/descartado` |
| Tempo de revisão | média de `duracao_s` em `revisao → aprovado/descartado` |
| Espera pela revisão | média de `duracao_s` em `validado → revisao` |
| Produção por agente | contagem das decisões por `usuario_id` |
| Acerto por analítico | validados × descartados por tipo; erro do analítico = descartes com motivo `erro_analitico` |
| Triados por hora | decisões de hoje por hora |

Com "Painel da triagem" no nível **ver**, a pessoa vê só os próprios números; no nível **agir**, vê a equipe toda.

### 9.1 Exportar as decisões (Excel)

Fica no **Painel da triagem**, no botão **Exportar Excel** ao lado de Hoje / 7 dias / 30 dias. A janela pede três coisas:

- **Período:** hoje, ontem, 7 dias, 30 dias ou outro período, com no máximo 1 ano.
- **De quem:**
  - com Painel · agir (supervisor), a equipe toda, só as próprias decisões ou um agente;
  - com Painel · ver (agente, revisor), só as próprias decisões. O servidor garante isso mesmo que a URL seja alterada.
- **Decisões:** validados (1ª etapa), aprovados na revisão, descartados, devolvidos e pulados.

Rota: `GET /api/triagem/exportar?de=AAAA-MM-DD&ate=AAAA-MM-DD&usuario=todos|eu|<id>&decisoes=validado,aprovado,descartado,devolvido,pulado`. Ela devolve um `.xlsx` gerado sem dependência nova (`services/xlsx.js`, zip "stored"). As opções de quem vêm de `GET /api/triagem/exportar/opcoes`.

| Aba | Conteúdo |
| --- | --- |
| Decisões | Uma linha por decisão: data/hora, agente, usuário, decisão, etapa, origem (ao vivo, passivo, passivo em grupo, revisão), tempo de análise (s), registro, infração, enquadramento (nas validações e aprovações), grupo, ocorrido em, placa, placa lida pela câmera (quando corrigida), câmera, local, faixa, velocidade, motivo do descarte, observação, situação atual e lote |
| Resumo por agente | Período, filtros, quem gerou e quando; por agente, validados, aprovados, descartados, devolvidos, pulados, total e tempos médios da 1ª etapa e da revisão |

- **Valores:** datas e números vão como valores de verdade, então o Excel ordena, filtra e soma.
- **Planilha:** o cabeçalho tem filtro e a 1ª linha fica congelada.
- **Limite:** 100 mil decisões por arquivo. Acima disso, a tela pede um período menor ou um agente só.

## 10. Imagem: ajuste e áreas ocultadas

Na tela do registro (ao vivo, passivo, revisão e Registros) a barra sobre a foto tem duas ferramentas.

**Ajustar imagem** serve para enxergar melhor (noite, contraluz, para-brisa escuro).

- Atalhos: Normal, Noite, Contraluz, Realçar.
- Controles: brilho, contraste e cor (30–300 %), mais nitidez, que realça bordas e placa.
- Abre como painel à esquerda, na faixa preta que sobra ao lado da foto. Isso vale na tela cheia da triagem e no pop-up do registro. A foto é limitada pela altura, então não encolhe. O painel nunca fica por cima da foto.
- **Um ajuste por foto.** Com duas fotos (foto do evento e complementar, ou entrada A e saída B da velocidade média), o painel tem a escolha **Foto**. Também dá para clicar na foto que vai ser ajustada, que ganha contorno azul. Uma pode ter sido tirada de dia e a outra de noite. O botão **Usar também em …** copia o ajuste para a outra foto. O vídeo usa o ajuste da foto do evento.
- Vale só na tela de quem ajustou, como filtro do navegador. Fica guardado no navegador (`sv_img_ajustes`, um por posição de foto) para os próximos registros. O ajuste salvo no formato antigo (`sv_img_ajuste`) vale para as duas. Também vale para o vídeo e para a tela cheia.
- Não altera a foto original nem a que vai para a PRF.

**Ocultar área** (tecla `O`) borra o motorista ou o passageiro.

- O agente arrasta um retângulo sobre a foto; funciona também com zoom. O ✕ remove a área; **Concluir** sai do modo.
- Quem pode: quem tem Registros · agir, ou o agente que está com o registro na triagem.
- As áreas ficam em `evento_imagens.tarjas` (JSON `[{x,y,w,h}]`, frações de 0 a 1 da foto), no máximo 30 por foto. **O arquivo original nunca muda.**
- Cada alteração entra na trilha do registro como "Áreas ocultadas na foto".
- Na tela, a área aparece borrada para todos.
- **Velocidade média:** dá para ocultar áreas nas duas fotos, A e B, cada uma com as suas. A infração guarda cópias das fotos das passagens, que são as que vão para a PRF, e as áreas ficam nessas cópias. Os registros LPR de cada passagem não mudam.

**Envio à PRF.** Com a flag `triagemTarjaPrf` ligada (padrão), a API da PRF (`GET /api/prf/v1/registros/:id/imagens/:n.jpg`) entrega uma cópia da foto com as áreas borradas.

- A cópia é gerada com ffmpeg (`crop` + `boxblur` + `overlay`) e guardada em `storage/cache/tarjas/<id>-<hash>.jpg`. Ela se refaz sozinha quando as áreas mudam.
- Se a cópia falhar, a API responde **503**, sem cair para a original, para nunca vazar o rosto. A PRF tenta de novo.
- Com a flag desligada, a PRF recebe a original e as áreas valem só na tela.
- O **vídeo** do clipe não é borrado.

| Peça | Arquivo |
| --- | --- |
| Rota `PUT /api/eventos/:id/imagens/:img/tarjas {tarjas}` | `server/src/routes/eventos.js` |
| Normalização e cópia borrada | `server/src/services/tarjas.js` (`limparTarjas`, `fotoComTarjas`) |
| Entrega à PRF | `server/src/routes/prf.js` |
| Barra, atalhos e desenho | `web/src/components/EventModal.jsx` (`FerramentasImagem`), `ImageZoom.jsx` (`Tarjas`, `useDesenho`) |

## 11. Perfis e menu

- O perfil decide quais telas aparecem no menu e o que a pessoa pode fazer em cada uma.
- A mesma regra vale no servidor: sem o item no perfil, a API responde **403**.
- Os itens ficam em `server/src/permissoes.js` (`ITENS`).
- Cada item tem até dois níveis:
  - **ver**: abre a tela, só consulta;
  - **agir**: faz as ações da tela.
- O que cada nível libera está na própria matriz (Usuários e perfis → Perfis e menu).

Perfis que vêm com o sistema (`PERFIS_PADRAO`, criados pelo `db-init` só se não existirem; depois disso, edite na tela). Na matriz, ● = agir, ○ = ver e — = não aparece.

| Tela | Administrador | Supervisor de triagem | Agente | Revisor | Operador | Técnico |
| --- | --- | --- | --- | --- | --- | --- |
| Dashboard, Mapa, Velocidade Média, Tráfego | ● | ○ | ○ | ○ | ○ | ○ |
| Vídeo Ao Vivo | ● | ○ | ○ | ○ | ● | ● |
| Gravações | ● | ○ | ○ | ○ | ○ | ○ |
| Registros | ● | ● | ○ | ○ | ○ | — |
| Consulta de placa | ● | ○ | ○ | ○ | ○ | — |
| Painel da triagem | ● | ● equipe | ○ o seu | ○ o seu | — | — |
| Triagem ao vivo | ● | ● | ● | — | — | — |
| Revisão | ● | ● | — | ● | — | — |
| Passivo | ● | ● | ● | ● | — | — |
| Lotes | ● | ● | — | ○ | — | — |
| Reabrir descartados (ação) | ● | ● | — | — | — | — |
| Regras e motivos | ● | ● | — | — | — | — |
| Câmeras, Analíticos de IA | ● | ○ | — | — | ○ | ● |
| Diagnóstico | ● | ○ | — | — | ○ | ● |
| Telemetria | ● | ○ | — | — | ○ | ○ |
| Log de acesso | ● todos | ● todos | ○ o seu | ○ o seu | ○ o seu | ○ o seu |
| Usuários e perfis | ● | ● | — | — | — | — |
| Integração PRF, Configurações | ● | — | — | — | — | — |

**Regras dos perfis:**

- **Administrador** (`perfis.admin = 1`) tem tudo e é o único que cria, edita e exclui perfis.
- **Quem não é administrador** só dá a alguém um perfil que não passe do seu (`contem()`). Também não edita quem tem mais acesso que ele. É assim que o supervisor monta a própria equipe.
- Ninguém troca o próprio perfil nem desativa o próprio usuário.
- **Mudança de perfil** vale na hora no servidor, sem novo login. O menu da pessoa se ajusta em até 1 min.
- **Usuário desativado** perde o acesso na próxima requisição: a API responde 401 e a tela volta para o login.
- **Agente e revisor:** a mesma pessoa pode ter os dois, mas não revisa o que ela mesma validou.
- **Bancos antigos:** o `db-init` liga os usuários aos perfis; `admin` vira Administrador e `operador` vira Operador. A coluna `usuarios.perfil` (admin/operador) é legado e acompanha o perfil.

### 11.1 Sugestões e melhorias

Canal para quem usa o sistema mandar melhorias, problemas e dúvidas à equipe.

- **Enviar (todos):** botão **Sugestões** no topo (ou no menu do usuário). A pessoa escolhe o tipo (melhoria, problema ou dúvida) e a tela, que já vem com a tela aberta, e escreve o texto. Pode anexar um print: colar com Ctrl+V, arrastar ou escolher o arquivo. O print é reduzido para até 1920 px em JPEG, com no máximo 2 MB.
- **Vai junto:** usuário, perfil, rota, navegador, tamanho da janela e tema.
- **Minhas:** a pessoa acompanha o status e a resposta. Quando alguém muda o status ou responde, o botão do topo mostra um contador até ela abrir.
- **Gestão:** item de perfil `sugestoes`, em Sistema → Sugestões e melhorias.
  - **Ver:** lê todas as sugestões, filtra por status, tipo e busca, e exporta em Excel.
  - **Agir:** muda o status (nova, em análise, planejada, feita, descartada) e responde. O menu mostra quantas estão como **nova**.
- **Perfis:** o administrador tem acesso por padrão, e o perfil padrão "Supervisor de triagem" já vem com **ver**, mas só em banco novo. Em bancos existentes, dê o item pela tela Usuários e perfis.
- **Código:**
  - tabela `sugestoes` e prints em `storage/sugestoes/AAAA-MM/`;
  - rotas em `server/src/routes/sugestoes.js` (`GET /api/sugestoes/resumo`, `POST /api/sugestoes`, `GET /minhas`, `GET /`, `PATCH /:id`, `GET /exportar.xlsx`);
  - telas em `web/src/components/Sugestoes.jsx` e `web/src/pages/Sugestoes.jsx`.

### 11.2 Uma sessão por usuário

O mesmo usuário não fica logado em dois lugares ao mesmo tempo. A regra vem **desligada por padrão** e liga em Configurações → Acesso e sessões, ou no `.env` com `SESSAO_UNICA=1`. Desligada, o mesmo usuário entra em quantos lugares quiser; as sessões continuam registradas e a aba Sessões e o botão Encerrar seguem funcionando.

- **Login:** cria uma sessão (tabela `sessoes`) e o id vai no token (`sid`).
- **Em uso:** a sessão está em uso se não foi encerrada, não expirou (12 h, ou 7 dias com "Manter conectado") e teve uso nos últimos **N minutos**.
  - N é `sessaoInativaMin`, padrão 5 e `SESSAO_INATIVA_MIN` no `.env`.
  - Cada requisição renova o uso, e a tela aberta (WebSocket) renova a cada minuto, mesmo parada.
- **Segundo login:** com outra sessão em uso, o login é recusado (409, `codigo: sessao_em_uso`).
  - A tela de login mostra onde a pessoa está conectada (IP e navegador), desde quando e a que horas o login fica liberado.
  - O Log de acesso registra "Login recusado: já conectado em …".
  - A senha é conferida antes: com senha errada, não aparece nada sobre a outra sessão.
- **Janela fechada sem sair:** depois de N minutos sem uso, um novo login é aceito. A sessão antiga é encerrada e quem ainda estiver com ela volta para o login com o motivo.
- **Sair (logout):** encerra a sessão na hora.
- **Administrador:** encerra uma sessão por Usuários e perfis → **Sessões** ou pelo selo "online" do topo, botão **Encerrar**. É preciso ter Usuários · agir.
  - A tela da pessoa volta para o login na hora, pelo WebSocket, com o aviso "Sua sessão foi encerrada: o administrador (…) encerrou".
  - Quem tem Usuários · ver vê a lista de sessões.
- **Ao ligar a regra:** tokens emitidos antes deste controle não têm `sid`. Com a regra ligada, quem entrou antes precisa entrar de novo uma vez.
- **Cuidado com usuário compartilhado:** com a regra ligada, um usuário usado por várias pessoas (o admin, por exemplo) bloqueia as outras. Nesse caso, crie um usuário para cada pessoa antes de ligar.
- **Código:** `server/src/services/sessoes.js`, `requireAuth` e login em `server/src/auth.js`, renovação e derrubada em `server/src/ws.js`. Rotas `GET /api/auth/sessoes` e `POST /api/auth/sessoes/:id/encerrar`.


### 11.3 Troca de senha

- **Primeiro acesso:** quem recebeu a senha de outra pessoa (criado pelo administrador, pelo script `usuarios-prf.js` ou com a senha redefinida) entra e cai na tela **Crie a sua senha**. Nada do sistema abre antes de trocar.
  - Até trocar, o servidor recusa toda rota fora de `/api/auth` com 403 `trocar_senha`.
  - Coluna `usuarios.trocar_senha`. Ao criar a coluna, o `db-init` marca todos que nunca entraram (`ultimo_acesso` vazio).
- **A qualquer hora:** menu do usuário → **Trocar senha**.
- **Regras** (`regraSenha` em `server/src/auth.js`; a tela mostra cada uma com ✓):
  - pelo menos 8 caracteres, com letras e números;
  - diferente da atual e sem o próprio usuário dentro;
  - não pode começar com "pumatronix" nem ser uma senha comum.
- **Senha atual errada** conta como falha no Log de acesso. A troca entra como `senha` ("Trocou a senha inicial (primeiro acesso)").
- **Administrador:** ao criar alguém ou trocar a senha de outra pessoa em Usuários e perfis, a caixa "Pedir para trocar a senha no primeiro acesso" vem marcada. A lista mostra "troca a senha" para quem ainda não trocou.
- **Script da PRF:** `sudo -u svapp node scripts/usuarios-prf.js --senha <senha> --exigir-troca` marca quem já existe.
- Rota: `POST /api/auth/senha {atual, nova}`.
## 12. Configurações

Valem na hora, sem reiniciar. Mudam em **Triagem → Regras e motivos** ou em Sistema → Configurações (as de sessão ficam no grupo **Acesso e sessões**). O padrão vem do `server/.env`.

| Chave (tela) | `.env` | Padrão | Efeito |
| --- | --- | --- | --- |
| `triagemAtiva` | `TRIAGEM=0` desliga | ligada | Desligada, a validação é direta pela tela Registros, como antes da triagem, e o registro vai na hora para a API. Ao desligar, quem estava em análise é solto e a fila vai para o passivo. |
| `triagemEtapas` | `TRIAGEM_ETAPAS` | 2 | 1 = o que o agente valida já é aprovado |
| `triagemPrazoDias` | `TRIAGEM_PRAZO_DIAS` | 25 | Prazo da infração até a notificação |
| `triagemAlerta1Dias` / `2` / `3` | `TRIAGEM_ALERTA1_DIAS` … | 15 / 20 / 23 | 0 = sem o alerta |
| `triagemLoteHora` | `TRIAGEM_LOTE_HORA` | 23 | Hora da rotina da noite; 0 = meia-noite |
| `sessaoUnica` | `SESSAO_UNICA=1` liga | desligada | Uma sessão por usuário (seção 11.2) |
| `sessaoInativaMin` | `SESSAO_INATIVA_MIN` | 5 | Minutos sem uso para liberar um novo login |
| `cadastroAtivo`, `cadastroUrl`, `cadastroCaminho`, `cadastroChave`, `cadastroAuth`, `cadastroFonte`, `cadastroCacheH`, `cadastroTimeoutS` | `CADASTRO_VEICULO_*` | ver §5.1 | Consulta do veículo pela placa |
| `triagemTarjaPrf` | `TRIAGEM_TARJA_PRF=0` desliga | ligada | Envia à PRF as fotos com as áreas ocultadas (seção 10) |
| `triagemEnqObrigatorio` | `TRIAGEM_ENQ_OBRIGATORIO=0` desliga | ligada | Validar e aprovar exigem ao menos um enquadramento (seção 5.4) |
| `triagemPassagemS` | `TRIAGEM_PASSAGEM_S` | 5 | Mesma passagem: ± segundos na mesma câmera; 0 = não procura (seção 5.4) |

## 13. Onde está no código

| Parte | Arquivo |
| --- | --- |
| Estados, fila, distribuição, decisões, lotes, prazo | `server/src/services/triagem.js` |
| Rotas `/api/triagem/*` | `server/src/routes/triagem.js` |
| Exportar Excel (decisões) | rota `/exportar` em `routes/triagem.js`, `server/src/services/xlsx.js`, `web/src/components/ExportarTriagem.jsx` |
| Perfis: itens, perfis padrão, regras | `server/src/permissoes.js` |
| Login e permissão (`requireAuth`, `exige`, `pode`) | `server/src/auth.js` |
| Usuários e perfis (`/api/usuarios`, `/api/perfis`) | `server/src/routes/usuarios.js` |
| Entrada da infração na triagem | `services/ingest.js` e `services/velocidadeMedia.js` (`entrou(id)`) |
| Presença por tela (WebSocket) | `server/src/ws.js` → `triagem.paginaMudou()` (telas ao vivo: `TELAS_AOVIVO`) |
| Pop-up da triagem no Vídeo Ao Vivo | `web/src/pages/AoVivo.jsx` + `useAgenteAoVivo()` em `components/Triagem.jsx` |
| Clipe e "Sem clipe de vídeo" | `server/src/services/clipes.js` (`semVideo()`) |
| API da PRF (lotes, `revisado_por`) | `server/src/routes/prf.js` |
| Banco: tabelas e migração | `db/schema.sql` (inclui `sugestoes`, `sessoes`, `enquadramentos`, `analitico_enquadramentos`, `evento_enquadramentos`), `server/scripts/db-init.js` |
| Telas | `web/src/pages/TriagemAoVivo.jsx`, `TriagemFila.jsx` (Passivo e Revisão), `TriagemPainel.jsx`, `TriagemLotes.jsx`, `TriagemRegras.jsx`, `Usuarios.jsx` |
| Peças comuns (barra, prazo, descarte, botões) | `web/src/components/Triagem.jsx` |
| Menu por perfil | `web/src/App.jsx` (`MENU`, `menuVisivel`) |
| Pop-up do registro (layout, Triar agora, borda âmbar) | `web/src/components/EventModal.jsx` (`FaixaTriagem`, `triarEm`, `comOutro`); `?triar=<id>` em `pages/TriagemFila.jsx` |
| Ajustar imagem e áreas ocultadas | `EventModal.jsx` (`FerramentasImagem`, `lerAjustes`), `components/ImageZoom.jsx` (`Tarjas`, `useDesenho`), `server/src/services/tarjas.js` |
| Sugestões e melhorias | `server/src/routes/sugestoes.js`, `web/src/components/Sugestoes.jsx`, `web/src/pages/Sugestoes.jsx` |
| Uma sessão por usuário | `server/src/services/sessoes.js`, `server/src/auth.js` (login, `requireAuth`, `/auth/sessoes`), `server/src/ws.js` (renovação e `derrubarSessao`), aba Sessões em `pages/Usuarios.jsx` |
| Planilhas Excel (sem dependência) | `server/src/services/xlsx.js` (`planilha({ abas })`) |
| Enquadramentos e mesma passagem | `server/src/services/enquadramento.js` (sugeridos, padrão por excesso, `garantir`, `mesmaPassagem`, `dosRegistros`), `juntar()` e `reabrir()` em `services/triagem.js`, `web/src/components/Enquadramento.jsx` (quadro e resumo no cabeçalho), `web/src/pages/TriagemEnquadramentos.jsx` (lista, vínculos, colar lista da PRF) |

### Rotas internas (`/api/triagem`, com login)

| Rota | Permissão |
| --- | --- |
| `GET /barra` | qualquer usuário logado (só números) |
| `GET /minha` · `POST /agente {modo}` | Triagem ao vivo · agir |
| `POST /:id/decidir {acao, motivo_id, obs}`, com `acao` = `validar`, `descartar`, `devolver`, `pular` ou `aprovar` | ter o registro + agir em ao vivo, passivo ou revisão |
| `POST /pegar {tipo, id?, filtros}` · `POST /soltar {tipo}` | Passivo ou Revisão · agir |
| `GET /passivo` · `GET /revisao` | Passivo · ver / Revisão · ver |
| `POST /descartar-grupo {ids, motivo_id, obs}` | Passivo · agir |
| `POST /:id/reabrir` | Reabrir descartados |
| `GET /painel?dias=` | Painel · ver (o seu) / agir (equipe) |
| `GET /exportar?de&ate&usuario&decisoes` · `GET /exportar/opcoes` | Painel · ver (o seu) / agir (equipe ou um agente) |
| `GET /lotes` · `GET /lotes/:id` · `POST /lotes/:id/fechar` | Lotes · ver / agir |
| `GET /motivos` · `POST/PUT /motivos` | logado / Regras · agir |
| `GET /:id/enquadramento` | Registros ou triagem · ver |
| `PUT /:id/enquadramento {ids}` · `POST /:id/juntar {outro}` | ter o registro + agir em ao vivo, passivo ou revisão |
| `GET /enquadramentos` · `POST/PUT /enquadramentos` · `PUT /enquadramentos/analitico/:chave {vinculos}` · `POST /enquadramentos/importar {texto}` | ver / Regras · agir |
| `GET/PUT/DELETE /regras/:chave` | Regras · ver / agir |

## 14. Mudanças comuns

| Mudança | O que fazer |
| --- | --- |
| Voltar a 1 etapa | Regras e motivos → Etapas = 1 (sem código) |
| Outro prazo ou outros alertas | Regras e motivos (sem código) |
| Novo motivo de descarte | Regras e motivos → Novo motivo (sem código) |
| Lista oficial de enquadramentos da PRF | Regras e motivos → Enquadramentos → Colar lista da PRF (sem código) |
| Mudar o que um analítico sugere | Regras e motivos → Enquadramento sugerido por analítico → Editar (sem código) |
| Lote por quantidade em vez de diário | `aprovarInterno()` e `rotinaLotes()` em `services/triagem.js`: abrir um lote novo quando `qtd` chegar ao limite |
| Prioridade por tipo na fila | `ORDER BY` em `distribuirInterno()` e `pegar()` (hoje: `ocorrido_em, id`) |
| Tempo limite de análise | Em `verificarSoltos()`, soltar `analise` com `triagem_desde` mais velho que o limite |
| Nova tela no menu com permissão | Item em `ITENS` (`permissoes.js`), entrada em `MENU` (`App.jsx`), `exige()` na rota do servidor |
| Novo perfil padrão | `PERFIS_PADRAO` (só vale para banco novo; nos existentes, crie pela tela) |

## 15. Teste rápido (roteiro)

1. Rode `npm run db:init` e reinicie o servidor. O log mostra `[triagem] ligada · 2 etapa(s) …`.
2. Em Usuários e perfis, crie `agente1` (Agente), `rev1` (Revisor) e `sup1` (Supervisor de triagem).
3. **agente1:** Triagem ao vivo → Disponível. A próxima infração abre sozinha.
   - Validar com V.
   - Descartar com D: escolha o motivo pelas teclas 1–9.
   - Devolver com N.
4. **Feche a tela do agente.** Em até 20 s, a infração que estava com ele volta. As novas passam a ir para o Passivo.
5. **rev1:** Revisão → Começar pelo mais antigo → Aprovar (A). O registro entra no lote do dia (Lotes).
6. **sup1:**
   - Lotes → Fechar agora. A API da PRF passa a entregar o lote.
   - Painel da triagem: agentes, tempos, motivos.
   - Reabrir um descartado no pop-up do registro.
7. **Técnico:** não vê Registros nem Consulta de placa, e `/api/triagem/passivo` responde 403.
