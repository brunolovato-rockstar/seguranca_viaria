#!/usr/bin/env bash
# Backup dos registros em partes: banco + índice + fotos e vídeos separados por mês.
# Serve para guardar o histórico (uso em outras aplicações) e para restaurar num servidor novo.
#
# Uso (no servidor):  sudo bash /opt/seguranca-viaria/deploy/linux/backup-completo.sh [opções]
#   (sem opções)          tudo: banco, índice, fotos_AAAA-MM.tar e videos_AAAA-MM.tar de cada mês, gravacoes.tar
#   --mes 2026-12         só esse mês (fotos e vídeos dele; o índice só com os registros dele). Repita para mais meses
#   --sem-video           sem os vídeos (clipes) e sem as gravações
#   --so-banco            só o banco e o índice (pequeno: dá para baixar na hora)
#   --partes 10G          divide cada .tar em pedaços desse tamanho (mais fácil de baixar e de retomar)
#   --destino /pasta      onde gravar (padrão /home/ubuntu/backup_sv_AAAAMMDD_HHMM)
# Pode rodar com o sistema ligado: o banco sai numa foto consistente (--single-transaction).
set -euo pipefail

APP=${APP:-/opt/seguranca-viaria/server}
ST="$APP/storage"
DB=$(grep -E '^DB_NAME=' "$APP/.env" 2>/dev/null | cut -d= -f2- || true); DB=${DB:-seguranca_viaria}
DEST=/home/ubuntu/backup_sv_$(date +%Y%m%d_%H%M)
MESES=(); SEM_VIDEO=0; SO_BANCO=0; PARTES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --mes) [[ "${2:-}" =~ ^[0-9]{4}-[0-9]{2}$ ]] || { echo "--mes no formato AAAA-MM (ex.: 2026-12)"; exit 1; }; MESES+=("$2"); shift 2 ;;
    --sem-video) SEM_VIDEO=1; shift ;;
    --so-banco) SO_BANCO=1; shift ;;
    --partes) PARTES="${2:-}"; [[ "$PARTES" =~ ^[0-9]+[KMG]$ ]] || { echo "--partes com tamanho, ex.: 10G"; exit 1; }; shift 2 ;;
    --destino) DEST="${2:-}"; shift 2 ;;
    *) DEST="$1"; shift ;;   # compatível: destino como primeiro parâmetro
  esac
done
[ "$(id -u)" = 0 ] || { echo "Rode com sudo: sudo bash $0"; exit 1; }
cd "$ST"
MESES_TXT="${MESES[*]:-}"

# o que vai em cada .tar: fotos em AAAA/MM, vídeos em clipes/AAAA-MM
TARS=()   # "nome.tar|item"
quer() { [ -z "$MESES_TXT" ] || [[ " $MESES_TXT " == *" $1 "* ]]; }
if [ $SO_BANCO = 0 ]; then
  for d in $(ls -d [0-9][0-9][0-9][0-9]/[0-9][0-9] 2>/dev/null); do
    m="${d%/*}-${d#*/}"; quer "$m" && TARS+=("fotos_$m.tar|$d")
  done
  if [ $SEM_VIDEO = 0 ]; then
    for d in $(ls -d clipes/[0-9][0-9][0-9][0-9]-[0-9][0-9] 2>/dev/null); do
      m="${d#clipes/}"; quer "$m" && TARS+=("videos_$m.tar|$d")
    done
    if [ -z "$MESES_TXT" ] && [ -d gravacoes ]; then TARS+=("gravacoes.tar|gravacoes"); fi
  fi
fi

PRECISA=0
for t in ${TARS[@]+"${TARS[@]}"}; do PRECISA=$((PRECISA + $(du -sb "${t#*|}" | awk '{print $1}'))); done
mkdir -p "$DEST"
LIVRE=$(df -B1 --output=avail "$DEST" | tail -1)
GB() { awk -v b="$1" 'BEGIN { printf "%.1f", b / 1073741824 }'; }
echo "Vai gerar: banco + índice${MESES_TXT:+ (meses: $MESES_TXT)} + ${#TARS[@]} arquivo(s) de fotos/vídeos, ~$(GB $PRECISA) GB · livre no destino: $(GB $LIVRE) GB"
if [ "$LIVRE" -lt $((PRECISA + PRECISA / 10 + 1073741824)) ]; then
  echo "Sem espaço suficiente em $DEST. Faça por mês (--mes AAAA-MM), sem vídeo (--sem-video) ou use outro destino (--destino)."; exit 1
fi

echo "· Banco ($DB) → banco.sql.gz"
mysqldump --default-character-set=utf8mb4 --single-transaction --quick --routines --triggers --hex-blob "$DB" | gzip -1 > "$DEST/banco.sql.gz"

FILTRO=""
if [ -n "$MESES_TXT" ]; then FILTRO="WHERE DATE_FORMAT(e.ocorrido_em,'%Y-%m') IN ('$(echo "$MESES_TXT" | sed "s/ /','/g")')"; fi
echo "· Índice → indice_registros.tsv (abre no Excel)"
{ printf '\xEF\xBB\xBF'; mysql --default-character-set=utf8mb4 -B "$DB" -e "
SELECT e.id, a.nome AS tipo, e.chave, DATE_FORMAT(e.ocorrido_em,'%Y-%m-%d %H:%i:%s') AS ocorrido_em, e.placa, c.codigo AS camera,
       CASE WHEN e.triagem='aprovado' OR (e.triagem='na' AND e.status_validacao='validado') THEN 'aprovado'
            WHEN e.triagem='descartado' OR e.status_validacao='descartado' THEN 'descartado'
            WHEN a.infracao=1 THEN 'em triagem' ELSE 'leitura' END AS situacao,
       e.tipo_veiculo, e.marca, e.cor_veiculo, e.velocidade, e.faixa,
       (SELECT GROUP_CONCAT(i.caminho ORDER BY i.id SEPARATOR ' | ') FROM evento_imagens i WHERE i.evento_id=e.id) AS fotos,
       e.clipe AS video
  FROM eventos e LEFT JOIN analiticos a ON a.chave=e.chave LEFT JOIN cameras c ON c.id=e.camera_id
 $FILTRO ORDER BY e.id"; } > "$DEST/indice_registros.tsv"

for t in ${TARS[@]+"${TARS[@]}"}; do
  nome="${t%%|*}"; item="${t#*|}"
  echo "· $nome ($(du -sh "$item" | awk '{print $1}'))"
  set +e
  if [ -n "$PARTES" ]; then tar -cf - -C "$ST" "$item" | split -b "$PARTES" -d -a 3 - "$DEST/$nome.parte"; RC=${PIPESTATUS[0]}
  else tar -cf "$DEST/$nome" -C "$ST" "$item"; RC=$?; fi
  set -e
  [ $RC -le 1 ] || { echo "Falha no tar de $nome (código $RC)"; exit 1; }   # 1 = arquivo mudou durante a cópia (sistema ligado): normal
done

cat > "$DEST/LEIAME.txt" <<EOF
Backup Segurança Viária · $(date '+%d/%m/%Y %H:%M') · servidor $(hostname)${MESES_TXT:+ · meses: $MESES_TXT}

banco.sql.gz           banco inteiro ($DB): registros, histórico, enquadramentos, lotes, câmeras, usuários, configurações
indice_registros.tsv   um registro por linha, com o caminho das fotos e do vídeo (abre no Excel)
fotos_AAAA-MM.tar      fotos do mês (pastas AAAA/MM/DD)
videos_AAAA-MM.tar     vídeos das infrações do mês (clipes/AAAA-MM)
gravacoes.tar          gravações manuais do Ao Vivo
*.tar.parteNNN         pedaços de um .tar (--partes): junte antes de abrir
                         Windows:  copy /b fotos_2026-12.tar.parte000+fotos_2026-12.tar.parte001 fotos_2026-12.tar
                         Linux:    cat fotos_2026-12.tar.parte* > fotos_2026-12.tar
sha256.txt             conferência: sha256sum -c sha256.txt  (Windows: certutil -hashfile ARQUIVO SHA256)

Restaurar num servidor com o sistema instalado (sistema parado):
  gunzip -c banco.sql.gz | sudo mysql $DB
  for f in fotos_*.tar videos_*.tar gravacoes.tar; do [ -f "\$f" ] && sudo tar -xf "\$f" -C $ST; done; sudo chown -R svapp:svapp $ST
Só olhar os arquivos: abra o .tar no 7-Zip e use o indice_registros.tsv para achar cada registro.
EOF
echo "· Conferência (sha256)"
(cd "$DEST" && sha256sum $(ls | grep -v -e '^sha256.txt$' -e '^LEIAME.txt$') > sha256.txt)
chown -R "${SUDO_USER:-ubuntu}:" "$DEST" 2>/dev/null || true

echo
echo "Pronto: $DEST"
du -sh "$DEST"/* | sed 's/^/  /'
echo "Registros no índice: $(($(wc -l < "$DEST/indice_registros.tsv") - 1))"
echo
echo "Para baixar (Prompt de Comando do seu PC, com a chave .pem), um arquivo de cada vez ou a pasta toda:"
echo "  scp -i caminho\\da\\chave.pem ubuntu@segurancaviaria.pumatronix.com:$DEST/fotos_AAAA-MM.tar ."
echo "  scp -i caminho\\da\\chave.pem -r ubuntu@segurancaviaria.pumatronix.com:$DEST ."
echo "Depois de conferir no PC, apague do servidor:  sudo rm -rf $DEST"
