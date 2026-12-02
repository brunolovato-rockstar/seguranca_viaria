#!/usr/bin/env bash
# Instala (ou atualiza) o go2rtc como serviço, para o botão "Vídeo" do Ao Vivo.
# Uso (no servidor):  sudo bash /opt/seguranca-viaria/deploy/linux/instalar-go2rtc.sh
set -euo pipefail
APP=/opt/seguranca-viaria
DIR=/opt/go2rtc
USR=svapp
ENV="$APP/server/.env"

case "$(uname -m)" in
  x86_64) ARQ=amd64 ;;
  aarch64|arm64) ARQ=arm64 ;;
  armv7l) ARQ=arm ;;
  *) echo "Arquitetura $(uname -m) não suportada"; exit 1 ;;
esac

echo "→ Baixando go2rtc (linux/$ARQ) do GitHub"
mkdir -p "$DIR"
curl -fL --retry 3 -o "$DIR/go2rtc.novo" "https://github.com/AlexxIT/go2rtc/releases/latest/download/go2rtc_linux_$ARQ"
chmod +x "$DIR/go2rtc.novo"
mv -f "$DIR/go2rtc.novo" "$DIR/go2rtc"
"$DIR/go2rtc" -version || true

if ! command -v ffmpeg >/dev/null; then
  echo "→ ffmpeg (finaliza os MP4 das gravações)"
  apt-get install -y ffmpeg >/dev/null 2>&1 || echo "  não foi possível instalar o ffmpeg agora (as gravações funcionam mesmo assim)"
fi

echo "→ Configuração (só 127.0.0.1; o site faz o proxy em /go2rtc)"
cp "$APP/deploy/linux/go2rtc.yaml" "$DIR/go2rtc.yaml"
chown -R "$USR:$USR" "$DIR"

echo "→ Serviço go2rtc"
cp "$APP/deploy/linux/go2rtc.service" /etc/systemd/system/go2rtc.service
systemctl daemon-reload
systemctl enable go2rtc >/dev/null 2>&1
systemctl restart go2rtc
sleep 2
if curl -fsS http://127.0.0.1:1984/api >/dev/null; then
  echo "  go2rtc no ar em 127.0.0.1:1984"
else
  echo "  go2rtc NÃO respondeu. Log:"; journalctl -u go2rtc -n 30 --no-pager; exit 1
fi

echo "→ .env do servidor: GO2RTC_URL"
if grep -q '^GO2RTC_URL=' "$ENV"; then sed -i 's|^GO2RTC_URL=.*|GO2RTC_URL=http://127.0.0.1:1984|' "$ENV"; else echo 'GO2RTC_URL=http://127.0.0.1:1984' >> "$ENV"; fi

echo "→ Reiniciando o Segurança Viária"
systemctl restart seguranca-viaria
sleep 3
echo
echo "Pronto. Falta só a câmera ser alcançável pela porta RTSP a partir deste servidor:"
echo "  - Câmeras → Editar CAM-01 → URL RTSP (ex.: rtsp://ENDERECO:PORTA/cam/realmonitor?channel=1&subtype=1)"
echo "  - Teste a porta daqui:  timeout 5 bash -c '</dev/tcp/ENDERECO/PORTA' && echo aberta || echo FECHADA"
