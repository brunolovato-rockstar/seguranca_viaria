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

Acesse `http://IP-DO-SERVIDOR` (porta 80; o instalador pergunta a porta, padrão 80 — em servidor já instalado use `PORT=80` no `.env` e rode o `atualizar.sh`). Com domínio e HTTPS, veja a seção 4.1 (o sistema passa para a porta 3001 atrás do Caddy). Em **Diagnóstico → Sistema e log** ficam o log ao vivo,
o teste de rede da câmera e os botões Reconectar câmeras / Reiniciar VPN / Reiniciar servidor.

Log também em `journalctl -u seguranca-viaria -f` e em `server/storage/logs/servidor-AAAA-MM-DD.log`.

## 4.1 HTTPS (Caddy na frente do sistema)

Com um domínio apontando para o servidor, o Caddy atende nas portas 80 e 443, gera e renova sozinho o certificado
(Let's Encrypt) e repassa para o sistema na porta interna 3001. A 3001 **não** é aberta no Security Group.

```
Pessoas / PRF ──443 (HTTPS)──▶ Caddy ──127.0.0.1:3001──▶ Sistema
Câmeras ────────80 (HTTP)────▶ Caddy ──127.0.0.1:3001──▶ Sistema   (só /itscam/* e /NotificationInfo/*)
```

**Atenção:** as câmeras (ITSCAM e Dahua push) enviam por HTTP e não seguem redirecionamento. Os caminhos delas não podem
redirecionar para HTTPS, senão os eventos param de chegar (velocidade média e SAT ficam sem dados). O `Caddyfile`
desta pasta já trata isso.

1. Security Group da AWS: portas **80 e 443** liberadas (a 80 também serve para emitir o certificado).
2. Sistema na porta interna (libera a 80 para o Caddy):

   ```bash
   sudo sed -i 's/^PORT=.*/PORT=3001/' /opt/seguranca-viaria/server/.env
   sudo systemctl restart seguranca-viaria
   curl -fsS localhost:3001/api/health
   ```

3. Instalar o Caddy e usar o `Caddyfile` desta pasta (troque o domínio se for outro):

   ```bash
   sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
   sudo apt update && sudo apt install -y caddy
   sudo cp /opt/seguranca-viaria/deploy/linux/Caddyfile /etc/caddy/Caddyfile
   sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl restart caddy
   ```

4. Conferir:

   ```bash
   sudo journalctl -u caddy --since "5 min ago" --no-pager | grep -i obtained              # certificado emitido
   curl -sI http://DOMINIO | head -1                                                       # 308 → https (pessoas)
   curl -s -o /dev/null -w "%{http_code}\n" http://DOMINIO/itscam/teste                   # 404 = chegou ao sistema (câmeras)
   sudo mysql seguranca_viaria -e "SELECT camera_id, MAX(recebido_em) FROM eventos_brutos WHERE recebido_em > NOW() - INTERVAL 1 HOUR GROUP BY camera_id"
   ```

Voltar sem HTTPS: `sudo systemctl disable --now caddy`, `PORT=80` no `.env` e `sudo systemctl restart seguranca-viaria`.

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
  `CLIPES_RETENCAO_DIAS` (365 = 1 ano, mínimo 90); os **validados ficam**. O bloco Armazenamento mostra quanto ocupam.

Conferir no log: `journalctl -u seguranca-viaria -f | grep -i clipe` deve mostrar
`[CAM-01] buffer de clipes ligado`. Para desligar: `CLIPES=0` no `server/.env` e reiniciar.

## 9. Backup completo, zerar e restaurar os registros

**Pela tela (recomendado para o dia a dia):** Sistema → **Armazenamento e backup** (administrador).
Mostra o disco (alerta em 70% e 80%), quanto cada mês e cada dia ocupam (fotos e vídeos) e quando o disco enche no
ritmo atual. Fluxo por mês: selecionar os meses → **Gerar backup** (pacote em `server/storage/backups/`) → **Baixar**
cada arquivo (ou scp + "Já baixei") → **Apagar do servidor** (digitando o mês; nunca apaga o que está em triagem ou indo
para a PRF) → **Remover do servidor** o pacote. **Restaurar** volta um mês com os mesmos números, sem reenviar à PRF;
um pacote guardado no PC volta pelo scp para `/tmp/sv-restaurar/` (a tela mostra os comandos).

**Pelo terminal (cópia inteira, para migrar de servidor ou antes de zerar):**

Para guardar o histórico (fotos, vídeos e registros servem para outras aplicações) e recomeçar do zero, por exemplo
quando a câmera muda de lugar. A configuração (câmeras, trechos, analíticos, usuários, tokens da PRF) fica.

1. **Backup, em partes** (pode ser com o sistema ligado; precisa de espaço livre do tamanho do que for copiado):

   ```bash
   sudo bash /opt/seguranca-viaria/deploy/linux/backup-completo.sh --so-banco               # só banco + índice (pequeno)
   sudo bash /opt/seguranca-viaria/deploy/linux/backup-completo.sh --mes 2026-12 --sem-video # fotos de um mês
   sudo bash /opt/seguranca-viaria/deploy/linux/backup-completo.sh --mes 2026-12             # fotos e vídeos de um mês
   sudo bash /opt/seguranca-viaria/deploy/linux/backup-completo.sh --partes 10G              # tudo, em pedaços de 10 GB
   ```

   Gera em `/home/ubuntu/backup_sv_AAAAMMDD_HHMM/`: `banco.sql.gz` (banco inteiro), `indice_registros.tsv` (um registro
   por linha, com o caminho das fotos e do vídeo; abre no Excel), `fotos_AAAA-MM.tar` e `videos_AAAA-MM.tar` (um por
   mês), `gravacoes.tar`, `sha256.txt` e `LEIAME.txt` (como juntar pedaços e restaurar). No fim mostra o `scp`.
   Dica: baixe e apague um mês de cada vez (`--mes`), assim nunca precisa de muito espaço livre.

2. **Baixar e conferir** no PC (Prompt de Comando, não PowerShell):

   ```
   scp -i caminho\da\chave.pem -r ubuntu@segurancaviaria.pumatronix.com:/home/ubuntu/backup_sv_AAAAMMDD_HHMM .
   ```

   Conferir: `certutil -hashfile fotos_2026-12.tar SHA256` e comparar com o `sha256.txt`. Depois: `sudo rm -rf` da pasta no servidor.

3. **Zerar** (sistema parado; mostra o que vai apagar e pede para digitar `ZERAR`):

   ```bash
   sudo systemctl stop seguranca-viaria
   cd /opt/seguranca-viaria/server && sudo -u svapp node scripts/zerar-registros.js
   sudo systemctl start seguranca-viaria
   ```

   A numeração dos registros **continua** (não volta ao 1): um registro novo nunca repete o id de um que a PRF já coletou.
   `--gravacoes` apaga também as gravações manuais do Ao Vivo.

4. **Restaurar** um backup (sistema parado; substitui o banco atual pelo do backup):

   ```bash
   gunzip -c banco.sql.gz | sudo mysql seguranca_viaria
   for f in fotos_*.tar videos_*.tar gravacoes.tar; do [ -f "$f" ] && sudo tar -xf "$f" -C /opt/seguranca-viaria/server/storage; done
   sudo chown -R svapp:svapp /opt/seguranca-viaria/server/storage
   ```

Antes de zerar, se quiser guardar também os vídeos das infrações **não validadas**, aumente em Configurações
"Guardar clipes de infrações não validadas por" (padrão 365 dias, mínimo 90): os mais antigos que isso são apagados.
