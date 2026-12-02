#!/usr/bin/env bash
# Túnel Varco da porta RTSP (554) da câmera até este servidor, como serviço (varco-rtsp).
# O go2rtc lê o vídeo em rtsp://127.0.0.1:PORTA_LOCAL/...
#
# Uso (no servidor):
#   sudo bash /opt/seguranca-viaria/deploy/linux/instalar-varco-rtsp.sh <UUID-do-dispositivo> <IP-da-camera> [porta-local] [porta-rtsp]
# Ex.: sudo bash .../instalar-varco-rtsp.sh cf39aeb0-905d-4847-a676-a0650130716a 192.168.1.108 63554 554
#
# UUID e IP: os mesmos do túnel da porta 80 no portal do Varco (Device / Remote Host).
# Antes, o cliente precisa estar instalado e com login salvo para o usuário svapp (ver INSTALAR.md, passo 6).
set -euo pipefail
USR=svapp
BIN=/usr/lib/varco/varco-client
UUID="${1:-}"; HOST="${2:-}"; LOCAL="${3:-63554}"; REMOTA="${4:-554}"
[ -n "$UUID" ] && [ -n "$HOST" ] || { sed -n '2,10p' "$0"; exit 1; }
[ -x "$BIN" ] || { echo "varco-client não encontrado em $BIN (instale o .deb: sudo dpkg -i varco-client_*_amd64.deb)"; exit 1; }

if sudo -u "$USR" -H "$BIN" auth 2>&1 | grep -qi 'no credentials'; then
  echo "O usuário $USR ainda não tem login no Varco. Faça o passo 'Login do Varco' do INSTALAR.md e rode de novo."; exit 1
fi

cat > /etc/systemd/system/varco-rtsp.service <<UNIT
# Gerado por instalar-varco-rtsp.sh — túnel Varco da porta RTSP da câmera
[Unit]
Description=Varco - tunel RTSP ($HOST:$REMOTA -> 127.0.0.1:$LOCAL)
After=network-online.target
Wants=network-online.target
Before=go2rtc.service

[Service]
User=$USR
ExecStart=$BIN connect -device $UUID -remoteHost $HOST -remotePort $REMOTA -localPort $LOCAL
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable varco-rtsp >/dev/null 2>&1
systemctl restart varco-rtsp
sleep 5
if timeout 5 bash -c "</dev/tcp/127.0.0.1/$LOCAL" 2>/dev/null; then
  echo "Túnel no ar: 127.0.0.1:$LOCAL -> $HOST:$REMOTA"
  echo "URL RTSP para o cadastro da câmera:  rtsp://127.0.0.1:$LOCAL/cam/realmonitor?channel=1&subtype=0"
else
  echo "A porta $LOCAL não abriu. Log:"; journalctl -u varco-rtsp -n 20 --no-pager; exit 1
fi
