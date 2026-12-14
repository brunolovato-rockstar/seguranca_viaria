# POC Segurança Viária · Pumatronix

React + Node + MySQL, com a câmera conectada pela **API HTTP** (túnel na porta 80).
Plano completo por fases: [`docs/PLANO.md`](docs/PLANO.md) · Protótipo visual: [`prototipo/seguranca-viaria-prototipo.html`](prototipo/seguranca-viaria-prototipo.html)

```
poc_seguranca_viaria/
├─ db/          schema.sql (modelos) e seed.sql (analíticos + códigos da câmera)
├─ server/      API Node (Express, mysql2, WebSocket) + integração com a câmera
│  ├─ src/dahua/      cliente HTTP com Digest, fluxo de eventos, ITSAPI (push)
│  ├─ src/services/   conexão por câmera (reconexão) e gravação dos eventos
│  └─ scripts/        db-init, camera-test, mock-camera
├─ web/         React (Vite) — login, Ao Vivo, Registros, Triagem, Tráfego (SAT), Câmeras, Diagnóstico…
├─ docs/        PLANO.md · TRIAGEM.md (regras de funcionamento) · dicionário da API da PRF
├─ deploy/      linux/: instalar.sh, atualizar.sh, serviços (systemd) e INSTALAR.md
├─ video/       go2rtc (vídeo ao vivo e clipes)
└─ prototipo/   HTML de referência
```

## Pré-requisitos
- Node 20 ou mais novo (`node -v`)
- MySQL 8 (ou MariaDB 10.6+) rodando na máquina

## 1. Primeiro teste da câmera (sem banco, sem tela)
Com o túnel aberto (`http://localhost:63519`):

```powershell
cd server
npm install
npm run camera:test -- http://localhost:63519 admin SENHA_DA_CAMERA 60
```
Mostra modelo, série e firmware, salva `snapshot-teste.jpg` e escuta os eventos por 60 s
(primeiro `attachFileProc`, depois `eventManager`). Passe um carro / provoque uma detecção.

## 2. Banco e API
Banco da aplicação: **seguranca_viaria** · usuário **root** / senha **root** (já configurado em `server\.env`).

Se o root do seu MySQL ainda não usa a senha `root`, rode uma vez (pede a senha atual do root):
```powershell
cmd /c "mysql -u root -p < db\criar-banco.sql"
```
No `server\.env`, preencha só a senha da câmera em `CAM1_PASSWORD`. Depois:

```powershell
cd server
npm run db:init     # cria as tabelas no seguranca_viaria, analíticos, usuário admin e a CAM-01 (túnel)
npm run dev         # API em http://localhost:3001 (reinicia sozinha ao salvar arquivo)
```

## 3. Front
Em outro terminal:
```powershell
cd web
npm install
npm run dev         # http://localhost:5173
```
Entre com `admin / admin123` (ou o que estiver no `.env`).

## Sem a câmera? Use a simulada
```powershell
cd server
npm run mock                                   # câmera falsa em http://127.0.0.1:8099 (admin / mock123)
npm run mock -- --push http://localhost:3001   # também envia pushes ITSAPI para a API
```
Cadastre (ou edite a CAM-01) com a URL `http://127.0.0.1:8099`.

## Vídeo ao vivo (RTSP) — botão "Vídeo" no Ao Vivo
Snapshot e MJPEG passam pela porta 80. Vídeo de verdade (H.264) vem pelo **RTSP, porta 554**, e o navegador não toca RTSP direto:
o **go2rtc** converte para o navegador. O player passa pelo próprio site em `/go2rtc` (modo MSE, mesma porta do sistema,
liberado pelo login): o navegador nunca fala direto com o go2rtc. No servidor Linux, veja `deploy/linux/INSTALAR.md` (passo 6).

1. **Túnel da porta 554** da câmera para uma porta local livre, por exemplo `localhost:63554`.
2. **go2rtc**: baixe `go2rtc_win64.zip` em https://github.com/AlexxIT/go2rtc/releases, extraia o `go2rtc.exe` na pasta `video\` e rode:
   ```powershell
   cd video
   .\go2rtc.exe
   ```
3. Na câmera, confira **URL RTSP** em Câmeras → Editar (padrão já preenchido pelo `db:init`):
   `rtsp://localhost:63554/cam/realmonitor?channel=1&subtype=0` (sem usuário/senha — o servidor coloca os da câmera).
   No `.env`: `GO2RTC_URL=http://127.0.0.1:1984`.
4. No Ao Vivo, clique em **Vídeo**.

Dicas: o stream principal da câmera precisa estar em **H.264** (H.265 não toca na maioria dos navegadores);
se estiver em H.265, use `subtype=1` (substream) em H.264. Sem o túnel 554, use **MJPEG**: configure o
substream da câmera com codificação MJPEG e ele passa pela porta 80.

## O que conversa com a câmera (fase 1)
| Função | Chamada na câmera |
|---|---|
| Testar conexão | `GET /cgi-bin/magicBox.cgi?action=getSystemInfo` · `getSoftwareVersion` · `getDeviceType` · `global.cgi?action=getCurrentTime` |
| Ao vivo (snapshot) | `GET /cgi-bin/snapshot.cgi?channel=1` |
| Ao vivo (MJPEG) | `GET /cgi-bin/mjpg/video.cgi?channel=1&subtype=1` (substream precisa estar em MJPEG) |
| Eventos com imagem | `GET /cgi-bin/snapManager.cgi?action=attachFileProc&Flags[0]=Event&Events=[All]&heartbeat=5` |
| Eventos só texto | `GET /cgi-bin/eventManager.cgi?action=attach&codes=[All]&heartbeat=5` |
| ITSAPI (fase 2) | a câmera faz `POST /NotificationInfo/TollgateInfo` e `/TrafficViolationInfo` nesta API |

Autenticação Digest (RFC 2617), como manda o protocolo. Senhas das câmeras ficam criptografadas (AES-256-GCM) no banco.

## Produção (um processo só)
```powershell
cd web && npm run build
cd ../server && npm start      # serve a API e o front em http://localhost:3001
```

## Atualizar o servidor (Linux)
```bash
sudo bash /opt/seguranca-viaria/deploy/linux/atualizar.sh   # baixa, instala, gera o front e roda o db:init (tabelas e colunas novas)
```
Instalação do zero: [`deploy/linux/INSTALAR.md`](deploy/linux/INSTALAR.md). As opções do `.env` estão comentadas em `server/.env.example`; quase todas também mudam pela tela Sistema → Configurações, sem reiniciar.

## Regras de funcionamento

Toda infração passa por uma mesa de triagem antes de ir para a PRF:

- fila ao vivo, com um registro por agente;
- passivo, quando não há agente ativo;
- revisão (2ª etapa);
- descarte com motivo;
- lotes diários por tipo de infração.

O menu e a API seguem o perfil de cada usuário. As regras completas ficam em [docs/TRIAGEM.md](docs/TRIAGEM.md): estados, transições, lotes, prazo, perfis e onde mudar no código. Use esse arquivo para consultar como o sistema se comporta e para gerar documentação. Índice por assunto:

| Assunto | Onde |
| --- | --- |
| Fluxo, estados e transições da triagem | TRIAGEM.md §1–3 |
| Triagem ao vivo: distribuição, status do agente, vídeo da infração | §4 |
| Passivo e revisão, tela cheia | §5, §5.2 |
| **Conferência do veículo pelo cadastro da placa** (Denatran via PTX Plate Gateway): divergências, não encontrado, restrições, configuração e teste | §5.1 |
| Pop-up do registro: cabe na tela; **Triar agora** (T); borda âmbar quando outro usuário está com o registro | §5.3 |
| **Enquadramentos** (mais de um por registro, padrão por analítico, velocidade pela faixa de excesso, lista da PRF) e **mesma passagem** (±5 s na mesma câmera, juntar) | §5.4 |
| Descarte, lotes e API da PRF (v1.4: enquadramentos e registros juntados) | §6–7 |
| Prazo de 25 dias e alertas | §8 |
| Trilha (`evento_log`), métricas do Painel e **exportar as decisões em Excel** | §9–9.1 |
| **Ajustar imagem** (por foto, só na tela) e **ocultar área** (motorista), com envio borrado à PRF | §10 |
| Perfis e menu | §11 |
| **Sugestões e melhorias** (botão no topo, gestão em Sistema) | §11.1 |
| **Uma sessão por usuário** (login recusado, sessão parada, encerrar pelo administrador) | §11.2 |
| **Troca de senha** (obrigatória no primeiro acesso com senha inicial; menu do usuário → Trocar senha) | §11.3 |
| Configurações (tela × `.env`) e onde está no código | §12–13 |
| Volumetria e densidade do Tráfego (SAT) | abaixo, neste README |

Depois de atualizar, rode `npm run db:init` (o `atualizar.sh` já roda). Ele cria as tabelas e colunas novas, os perfis e os motivos de descarte, e manda para o passivo as infrações que estavam aguardando.

## Tráfego (SAT): volumetria e densidade

Os dados vêm da câmera ITSCAM no modo SAT, sem placa. Cada veículo fica guardado por `SAT_RETENCAO_DIAS`, e as somas de 5 em 5 minutos (`sat_agregado`) ficam para sempre. Todos os números saem dessas somas, nunca da média das médias.

| Indicador | Regra |
| --- | --- |
| Contagem classificada | Veículos por hora nas categorias do DNIT/ANTT: carro (inclui pickup, SUV e van), moto, caminhão (inclui reboque), ônibus e não classificado. **Pesados** = caminhão + ônibus. |
| Densidade (k) | k = q ÷ v, por faixa. q é o fluxo em veíc./h e v a velocidade média em km/h; o resultado sai em veíc./km/faixa. A média do período é a média dos intervalos de 15 min com veículos; a máxima é o pior intervalo de 15 min. |
| Nível de serviço | Pela densidade, conforme o HCM para rodovia multifaixa: A ≤ 7 · B ≤ 11 · C ≤ 16 · D ≤ 22 · E ≤ 28 · F > 28. |
| VHP (volume da hora de pico) | Os 4 intervalos de 15 min seguidos com mais veículos. |
| FHP (fator de hora pico) | VHP ÷ (4 × maior volume de 15 min dentro da hora de pico). 1 = fluxo uniforme. |
| VMD (volume médio diário) | Média dos dias com 20 h ou mais de dados. Aparece no período de 7 dias. |
| Fator K | VHP ÷ VMD. |

- **Exportar Excel** (botão na seção Volumetria e densidade) gera cinco abas: Resumo; Por hora; Por hora e faixa; Por classe (as 8 classes da câmera); 15 min. A rota é `GET /api/sat/volumetria.xlsx?camera&de&ate&faixa`, com período de no máximo 93 dias.
- As horas da volumetria são agrupadas pela hora local gravada no banco, então não dependem do fuso do MySQL.
- Os gráficos mais antigos da tela (série de volume e velocidade) ainda usam `UNIX_TIMESTAMP`. Eles ficam certos quando o fuso do MySQL é o mesmo do Node.
- Código: `volumetria()` e as rotas em `server/src/routes/sat.js`; tela em `web/src/pages/Trafego.jsx` (`Volumetria`, `Densidade`, `TabelaHoras`).
