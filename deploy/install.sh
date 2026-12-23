#!/usr/bin/env bash
# Richtet Bündel auf Ubuntu oder Debian ein, auch neben anderen Diensten: Läuft schon ein Webserver,
# hängt sich die App dahinter, statt ihn zu verdrängen. Erneutes Ausführen aktualisiert die App
# und behält Zugangsdaten und Anmeldung.
#   ./install.sh --pruefen   zeigt nur, was das Skript tun würde
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\nFehler: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die 'Bitte als root ausführen (vorher: sudo -i).'

# --- Was läuft hier schon? ---

command -v ss >/dev/null || die 'Das Programm „ss“ fehlt (Paket iproute2). Ohne es ist nicht zu erkennen, was hier schon läuft.'

listener() { ss -Htlnp "sport = :$1" | sed -n 's/.*users:(("\([^"]*\)".*/\1/p' | head -1; }

# Setzt files und settings passend zu dem, was auf den Ports 80 und 443 schon läuft
choose_proxy() {
  settings=()
  local web traefik=
  web=$(listener 443)
  web=${web:-$(listener 80)}
  if [ -z "$web" ]; then
    files=compose.yaml:compose.caddy.yaml
    plan='Die Ports 80 und 443 sind frei. Die App bringt ihren eigenen Webserver mit.'
    return
  fi
  if command -v docker >/dev/null; then
    traefik=$(docker ps --format '{{.ID}} {{.Image}}' | awk 'tolower($2) ~ /traefik/ { print $1; exit }')
  fi
  if [ -n "$traefik" ]; then
    use_traefik "$traefik"
    return
  fi
  local port=8787
  while [ -n "$(ss -Htln "sport = :$port")" ]; do port=$((port + 1)); done
  files=compose.yaml:compose.port.yaml
  settings=("APP_PORT=$port")
  plan="Auf den Webports läuft schon „$web“. Die App bleibt dahinter und lauscht nur intern auf 127.0.0.1:$port."
}

use_traefik() {
  local args labels entry resolver network mode
  args=$(docker inspect -f '{{range .Args}}{{println .}}{{end}}{{range .Config.Env}}{{println .}}{{end}}' "$1")
  labels=$(docker ps -q | xargs -r docker inspect -f '{{range $k, $v := .Config.Labels}}{{println $k $v}}{{end}}')
  entry=$(sed -n 's/^--entrypoints\.\([^.]*\)\.address=[^:]*:443\b.*/\1/Ip' <<<"$args" | head -1)
  # Steht es nicht im Aufruf, verraten es die Dienste, die Traefik schon ausliefert
  entry=${entry:-$(sed -n 's/^traefik\.http\.routers\..*\.entrypoints //Ip' <<<"$labels" | tr ',' '\n' | grep -iE 'secure|https' | head -1 || true)}
  resolver=$(sed -n 's/^--certificatesresolvers\.\([^.]*\)\..*/\1/Ip' <<<"$args" | head -1)
  resolver=${resolver:-$(sed -n 's/^traefik\.http\.routers\..*\.tls\.certresolver //Ip' <<<"$labels" | head -1)}
  [ -n "$entry" ] && [ -n "$resolver" ] ||
    die 'Hier läuft ein Traefik, aber seine Einstellungen ließen sich nicht erkennen. Es wurde nichts verändert.'
  files=compose.yaml:compose.traefik.yaml
  settings=("TRAEFIK_ENTRYPOINT=$entry" "TRAEFIK_RESOLVER=$resolver")
  mode=$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$1")
  # Im Netz des Servers selbst erreicht Traefik jeden Container, sonst braucht es ein gemeinsames
  if [ "$mode" != host ]; then
    network=$(sed -n 's/^--providers\.docker\.network=//Ip' <<<"$args" | head -1)
    network=${network:-$(docker inspect -f '{{range $n, $_ := .NetworkSettings.Networks}}{{println $n}}{{end}}' "$1" | grep -vxE 'bridge|ingress|' | head -1 || true)}
    [ -n "$network" ] || die 'Der vorhandene Traefik hat kein eigenes Docker-Netz. Es wurde nichts verändert.'
    files+=:compose.netz.yaml
    settings+=("PROXY_NETWORK=$network")
  fi
  plan="Hier läuft schon ein Traefik. Die App hängt sich dahinter (Eingang $entry, Zertifikate $resolver${network:+, Netz $network}). Seine Einstellungen bleiben unverändert."
}

if [ ! -f .env ]; then
  choose_proxy
  say "$plan"
  free_mb=$(awk '/^MemAvailable/ { print int($2 / 1024) }' /proc/meminfo)
  disk_mb=$(df -Pm . | awk 'NR == 2 { print $4 }')
  echo "Frei sind $free_mb MB Arbeitsspeicher und $((disk_mb / 1024)) GB Platte."
  # Beim Bauen darf den laufenden Diensten nicht der Speicher ausgehen
  [ "$free_mb" -ge 1200 ] || die 'Zum Bauen sollten mindestens 1200 MB Arbeitsspeicher frei sein.'
  [ "$disk_mb" -ge 6000 ] || die 'Es sollten mindestens 6 GB Platte frei sein.'
fi
if [ "${1:-}" = --pruefen ]; then
  [ ! -f .env ] || echo 'Bündel ist hier schon eingerichtet.'
  exit
fi

# --- Docker ---

if ! command -v docker >/dev/null; then
  say 'Docker wird installiert …'
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -yq docker.io docker-compose-v2 curl
  systemctl enable --now docker
elif ! docker compose version >/dev/null 2>&1; then
  # Ein vorhandenes Docker nicht austauschen, das würde laufende Container anhalten
  die 'Docker ist da, aber ohne „docker compose“. Installiere docker-compose-plugin oder docker-compose-v2, je nachdem, woher dein Docker stammt.'
fi

# --- Zugangsdaten ---

if [ ! -f .env ]; then
  ip=$(curl -4fsS --max-time 10 https://api.ipify.org || hostname -I | awk '{print $1}')
  # Viele Anbieter lassen auch Unteradressen des Servernamens auf den Server zeigen
  suggestion=buendel.$(hostname -f 2>/dev/null || hostname)
  getent ahostsv4 "$suggestion" | awk '{print $1}' | grep -qxF "$ip" || suggestion=${ip//./-}.sslip.io
  say 'Unter welcher Adresse soll die App laufen?'
  echo "Am besten eine eigene (Sub-)Domain, deren A-Eintrag auf $ip zeigt, z. B. buendel.example.com."
  echo "Leer lassen für $suggestion"
  read -rp 'Domain: ' domain
  domain=${domain#http*://}
  domain=${domain%%/*}
  domain=${domain:-$suggestion}
  [[ $domain =~ ^[A-Za-z0-9.-]+$ ]] || die 'Das ist keine gültige Domain.'
  if docker ps -q | xargs -r docker inspect -f '{{range .Config.Labels}}{{println .}}{{end}}' | grep -qiF "\`$domain\`"; then
    die "$domain gehört auf diesem Server schon zu einem anderen Dienst."
  fi
  getent ahosts "$domain" >/dev/null || echo "Hinweis: $domain ist noch nirgends eingetragen. Ohne DNS-Eintrag bekommt die App kein Zertifikat."

  say 'Zugangsdaten von my.telegram.org'
  read -rp 'api_id: ' api_id
  [[ $api_id =~ ^[0-9]+$ ]] || die 'Die api_id besteht nur aus Ziffern.'
  read -rsp 'api_hash (Eingabe bleibt unsichtbar): ' api_hash; echo
  [[ $api_hash =~ ^[0-9a-f]{32}$ ]] || die 'Der api_hash hat 32 Zeichen, Ziffern und a bis f.'

  say 'Schlüssel für die KI von platform.claude.com (optional, leer lassen zum Überspringen)'
  read -rsp 'Anthropic-API-Schlüssel: ' ai_key; echo
  [[ $ai_key =~ ^[A-Za-z0-9_-]*$ ]] || die 'Der Schlüssel enthält unerwartete Zeichen.'

  say 'Schlüssel für die Umwandlung von Sprachnachrichten von platform.openai.com (optional)'
  read -rsp 'OpenAI-API-Schlüssel: ' stt_key; echo
  [[ $stt_key =~ ^[A-Za-z0-9_-]*$ ]] || die 'Der Schlüssel enthält unerwartete Zeichen.'

  code=$(od -An -N10 -tx1 /dev/urandom | tr -d ' \n' | sed 's/.\{5\}/&-/g; s/-$//')
  umask 077
  {
    echo "COMPOSE_FILE=$files"
    echo "DOMAIN=$domain"
    [ ${#settings[@]} = 0 ] || printf '%s\n' "${settings[@]}"
    echo "ACCESS_CODE=$code"
    echo "TELEGRAM_API_ID=$api_id"
    echo "TELEGRAM_API_HASH=$api_hash"
    [ -z "$ai_key" ] || echo "ANTHROPIC_API_KEY=$ai_key"
    [ -z "$stt_key" ] || echo "OPENAI_API_KEY=$stt_key"
  } > .env.neu
  mv .env.neu .env
fi

setting() { sed -n "s/^$1=//p" .env; }

if [[ $(setting COMPOSE_FILE) = *caddy* ]] && command -v ufw >/dev/null && ufw status | grep -q '^Status: active'; then
  ufw allow 80/tcp >/dev/null
  ufw allow 443 >/dev/null
fi

# Jede Nacht eine Sicherung, damit Anmeldung, Aufgaben und Notizen nicht am Server hängen
cat > /etc/cron.d/buendel <<EOF
15 3 * * * root $PWD/backup.sh >/var/log/buendel-backup.log 2>&1
EOF

say 'Die App wird gebaut und gestartet. Das dauert ein paar Minuten …'
docker compose up -d --build --remove-orphans
# Nur eigene alte Abbilder, nicht die anderer Dienste
docker image prune -f --filter label=com.docker.compose.project=buendel >/dev/null

domain=$(setting DOMAIN)
port=$(setting APP_PORT)
if [ -n "$port" ] && ! curl -fsS --max-time 5 -o /dev/null "https://$domain/api/health" 2>/dev/null; then
  say 'Die App läuft. Es fehlt noch ein Eintrag in deinem vorhandenen Webserver:'
  cat <<EOF
Er muss https://$domain an http://127.0.0.1:$port weiterleiten, mit Zertifikat.

Für nginx:
  server {
    server_name $domain;
    client_max_body_size 50m;
    location / {
      proxy_pass http://127.0.0.1:$port;
      proxy_http_version 1.1;
      proxy_set_header X-Forwarded-For \$remote_addr;
      proxy_buffering off;
    }
  }

Für Caddy:
  $domain {
    reverse_proxy 127.0.0.1:$port {
      flush_interval -1
    }
  }

Danach ./install.sh noch einmal ausführen, es prüft dann die Adresse.
EOF
  echo "Zugangscode:  $(setting ACCESS_CODE)"
  exit 0
fi

access() {
  echo "Adresse:      https://$domain"
  echo "Zugangscode:  $(setting ACCESS_CODE)"
}

for _ in $(seq 40); do
  if reason=$(curl -fsS --max-time 5 -o /dev/null "https://$domain/api/health" 2>&1); then
    say 'Fertig.'
    access
    exit 0
  fi
  sleep 3
done

# Die App selbst fragen: Scheitert nur der Weg über die Adresse, ist die Einrichtung trotzdem fertig
if docker compose exec -T app node -e "fetch('http://127.0.0.1:8787/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"; then
  say 'Die App läuft, aber von diesem Server aus ist ihre Adresse noch nicht erreichbar.'
  echo "Grund: $reason"
  echo 'Öffne die Adresse auf deinem Handy. Klappt es dort, ist alles in Ordnung.'
  echo "Sonst warte ein paar Minuten und prüfe, ob $domain auf diesen Server zeigt und die Ports 80 und 443 offen sind."
  access
  exit 0
fi

say 'Die App ist nicht gestartet.'
echo "Meldungen ansehen: cd $PWD && docker compose logs --tail 50 app"
exit 1
