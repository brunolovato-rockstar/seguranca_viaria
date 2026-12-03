# Instalar no servidor Linux

Testado em Ubuntu/Debian. Ajuste nomes de usuário e caminhos se quiser outros.

**Caminho rápido** (depois do clone do passo 2): um script faz os passos 1, 3, 4 e 5 sozinho —
instala Node 22 e MySQL, cria banco e usuário, gera o `.env` (pergunta senhas e endereço da câmera),
compila o site, cria as tabelas e liga o serviço:

```bash
sudo bash /opt/seguranca-viaria/deploy/linux/instalar.sh
```

O passo a passo manual abaixo faz o mesmo, caso prefira.

## 1. Pré-requisitos

```bash
sudo apt install -y git mysql-server            # ou mariadb-server
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
sudo useradd -r -m -d /opt/svapp -s /bin/bash svapp     # usuário que roda a aplicação
sudo mkdir -p /opt/seguranca-viaria && sudo chown svapp:svapp /opt/seguranca-viaria
```

## 2. Acesso do servidor ao GitHub (chave de implantação, só leitura)

```bash
sudo -u svapp ssh-keygen -t ed25519 -N "" -f /opt/svapp/.ssh/id_ed25519 -C "servidor-seguranca-viaria"
sudo cat /opt/svapp/.ssh/id_ed25519.pub
```

No GitHub (conta dona do repositório): **seguranca_viaria → Settings → Deploy keys → Add deploy key**,
cole a chave e **deixe "Allow write access" desmarcado** (o servidor só baixa, nunca envia).

```bash
sudo -u svapp git clone git@github.com:brunolovato-rockstar/seguranca_viaria.git /opt/seguranca-viaria
cd /opt/seguranca-viaria/server && sudo -u svapp npm ci --omit=dev
cd /opt/seguranca-viaria/web    && sudo -u svapp npm ci && sudo -u svapp npm run build
```

Na primeira conexão o ssh pergunta se confia em github.com: responda `yes`.
O `npm run build` gera `web/dist`; o servidor Node entrega o site sozinho na porta 3001
(em produção não se usa o `npm run dev` do web).

## 3. Configurar `server/.env`

Copie o `.env` da máquina Windows e revise:

| Variável | Produção |
|---|---|
| `DB_USER` / `DB_PASSWORD` | um usuário só da aplicação (evite root) |
| `JWT_SECRET`, `CRYPTO_KEY` | **mantenha os mesmos** se for levar o banco junto (senha das câmeras é criptografada com o `CRYPTO_KEY`) |
| `CAM1_URL` | endereço da câmera pela VPN (ex.: `http://10.x.x.x`) |
| `RESTART_BY_EXIT=1` | libera o botão "Reiniciar servidor" (o systemd sobe de novo) |
| `VPN_RESTART_CMD` | ex.: `sudo -n /usr/bin/systemctl restart openvpn-client@pumatronix` |
| `VPN_STATUS_CMD` | ex.: `systemctl is-active openvpn-client@pumatronix; ip -brief addr show tun0` |

O `.env` não está no GitHub: copie o da máquina Windows para `/opt/seguranca-viaria/server/.env`
(`sudo chown svapp:svapp` nele e `chmod 600`).

Depois: `cd /opt/seguranca-viaria/server && sudo -u svapp npm run db:init`

## 4. Serviço e VPN

```bash
sudo cp /opt/seguranca-viaria/deploy/linux/seguranca-viaria.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now seguranca-viaria
sudo visudo -f /etc/sudoers.d/seguranca-viaria      # cole a linha da sua VPN (ver sudoers-seguranca-viaria)
```

Acesse `http://IP-DO-SERVIDOR` (porta 80; o instalador pergunta a porta, padrão 80 — em servidor já instalado use `PORT=80` no `.env` e rode o `atualizar.sh`). Em **Diagnóstico → Sistema e log** ficam o log ao vivo,
o teste de rede da câmera e os botões Reconectar câmeras / Reiniciar VPN / Reiniciar servidor.

Log também em `journalctl -u seguranca-viaria -f` e em `server/storage/logs/servidor-AAAA-MM-DD.log`.

## 5. Atualizar depois (a cada push no GitHub)

```bash
sudo bash /opt/seguranca-viaria/deploy/linux/atualizar.sh
```

Faz `git pull`, instala dependências, compila o site, aplica novidades do banco (`db:init`, não apaga dados)
e reinicia o serviço. O `.env`, as fotos e os logs não são tocados (estão fora do Git).

## 6. Vídeo ao vivo (RTSP → navegador)

O botão **Vídeo** do Ao Vivo precisa de duas coisas no servidor:

**a) go2rtc instalado como serviço** (baixa do GitHub, fica só em 127.0.0.1, ajusta o `GO2RTC_URL` do `.env` e reinicia o sistema):

```bash
sudo bash /opt/seguranca-viaria/deploy/linux/instalar-go2rtc.sh
```

O navegador acessa o vídeo pelo próprio site (`/go2rtc`, com o login do sistema): **nenhuma porta nova** precisa ser aberta na AWS.
Os próximos `atualizar.sh` mantêm a configuração do go2rtc em dia.

**b) A porta RTSP da câmera alcançável a partir do servidor.** O vídeo não passa pela porta 80 da câmera:
é preciso levar a **554** até o servidor. Com o Varco (câmera atrás do gateway do Varco):

1. **Instalar o cliente** (o `.deb` vem do portal do Varco; copie para o servidor com `scp`):
   ```bash
   sudo dpkg -i /tmp/varco-client_*_amd64.deb
   ```
2. **Login do Varco para o usuário `svapp`** (uma vez só; a sessão se renova sozinha). O servidor não tem navegador,
   então o link é capturado no servidor, o login é feito no navegador do seu PC e o retorno volta para o servidor.

   Terminal 1 (fica esperando):
   ```bash
   mkdir -p /tmp/fakebrowser
   printf '#!/bin/sh\necho "$1" > /tmp/varco-url.txt\n' > /tmp/fakebrowser/xdg-open
   chmod 755 /tmp/fakebrowser/xdg-open
   sudo -u svapp -H env PATH=/tmp/fakebrowser:$PATH BROWSER=/tmp/fakebrowser/xdg-open /usr/lib/varco/varco-client auth -browser
   ```
   Terminal 2: `cat /tmp/varco-url.txt` → abra o link **no navegador do seu PC** e entre no Varco. No fim o navegador
   tenta abrir `http://127.0.0.1:XXXXX/callback?code=...` e dá erro (normal): copie esse endereço inteiro e rode,
   ainda no terminal 2, `curl -s 'http://127.0.0.1:XXXXX/callback?code=...'`. O terminal 1 termina sozinho.
   Depois: `rm -rf /tmp/fakebrowser /tmp/varco-url.txt`.
3. **Túnel da 554 como serviço** (`varco-rtsp`). UUID do dispositivo e IP da câmera são os mesmos do túnel da
   porta 80 no portal do Varco (*Device* e *Remote Host*):
   ```bash
   sudo bash /opt/seguranca-viaria/deploy/linux/instalar-varco-rtsp.sh <UUID> <IP-da-camera> 63554
   # POC atual: cf39aeb0-905d-4847-a676-a0650130716a  192.168.1.108
   ```
   Sem o `-remoteHost` (IP da câmera) o túnel vai para a 554 do gateway e o vídeo dá *connection reset by peer*.
4. **Câmeras → Editar CAM-01 → URL RTSP**: `rtsp://127.0.0.1:63554/cam/realmonitor?channel=1&subtype=0`
   (sem usuário/senha). `subtype=0` é o stream principal, `subtype=1` o substream: use o que estiver em **H.264**
   (o navegador não toca H.265). Na POC, o principal (0) é o que está em H.264.
5. Ao Vivo → **Vídeo**. Se mudou algo e ainda mostra o erro anterior: `sudo systemctl restart go2rtc seguranca-viaria`.

Teste da câmera pelo túnel (com o usuário e a senha **reais** da câmera; `sudo apt install -y ffmpeg` se não tiver):
```bash
ffprobe -v error -rtsp_transport tcp -show_entries stream=codec_name,width,height -of compact \
  'rtsp://USUARIO:SENHA@127.0.0.1:63554/cam/realmonitor?channel=1&subtype=0'
```
`codec_name=h264` = ok · `hevc` = mude o stream para H.264 na câmera · `401` = usuário/senha · *connection reset* = falta o IP da câmera no túnel.

Para ver o que o go2rtc está recebendo (erros de RTSP, codec), abra um túnel SSH a partir do seu PC
e acesse o painel dele no navegador:

```bash
ssh -L 1984:127.0.0.1:1984 usuario@IP-DO-SERVIDOR      # depois abra http://localhost:1984
```

Logs: `journalctl -u go2rtc -f` e `journalctl -u varco-rtsp -f`.

## 7. Gravação de vídeo (Ao Vivo → Gravar vídeo)

O policial clica em **Gravar vídeo** no Ao Vivo e em **Parar** quando quiser; o servidor grava o que o go2rtc
já recebe da câmera (não abre outra conexão com ela e não depende do navegador ficar aberto). As gravações ficam em
**Monitoramento → Gravações** (assistir, baixar MP4, descrição; excluir só admin) e em `server/storage/gravacoes/AAAA-MM/`.

- Requisitos: go2rtc (passo 6) e a câmera com URL RTSP. O `ffmpeg` é recomendado (finaliza o MP4):
  `sudo apt install -y ffmpeg` (o `instalar-go2rtc.sh` já instala).
- `.env`: `GRAVACAO_MAX_MIN` (limite por gravação, padrão 60), `GRAVACAO_RETENCAO_DIAS` (padrão 30, apaga
  sozinho as mais antigas) e `GRAVACAO_MIN_LIVRE_GB` (não começa a gravar com menos que isso livre, padrão 2).
- Espaço: o stream principal ocupa cerca de 1 a 4 GB por hora. Confira com `df -h /opt/seguranca-viaria`.
- Se o servidor reiniciar no meio, a gravação é fechada com o que já tinha sido gravado.


## 8. Clipe de vídeo automático em cada infração

Liga sozinho quando o servidor tem **ffmpeg** e **go2rtc** (seção 6) e a câmera tem **URL RTSP** cadastrada.

- O servidor guarda os últimos 3 minutos de vídeo de cada câmera em `storage/tmp/ring` (pedaços de ~2 s, apagados sozinhos).
- Em cada infração, ~10 s depois ele junta de 5 s antes a 5 s depois num MP4 em `storage/clipes/AAAA-MM/DD/`.
- O clipe aparece no registro (aba **Vídeo da infração**), na lista de Registros (ícone roxo) e na API da PRF (`video`).
- Não abre conexão nova com a câmera (usa o vídeo que o go2rtc já recebe) e não reencoda (CPU baixa).
- Espaço: com o stream principal, ~3–4 MB por clipe. Clipes de infrações **não validadas** saem depois de
  `CLIPES_RETENCAO_DIAS` (15); os **validados ficam**. O bloco Armazenamento mostra quanto ocupam.

Conferir no log: `journalctl -u seguranca-viaria -f | grep -i clipe` deve mostrar
`[CAM-01] buffer de clipes ligado`. Para desligar: `CLIPES=0` no `server/.env` e reiniciar.
