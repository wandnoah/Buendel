#!/usr/bin/env bash
# Holt den Obsidian-Vault auf den Server und hält ihn aktuell. Die App liest ihn nur.
#   ./obsidian.sh sync        mit Obsidian Sync (kostenpflichtig, offizielles Programm)
#   ./obsidian.sh kdrive      aus Infomaniak kDrive
#   ./obsidian.sh git URL     aus einem Git-Repository
#   ./obsidian.sh ordner PFAD ein Ordner, der schon anders hierher kommt, z. B. mit Syncthing
set -euo pipefail
cd "$(dirname "$0")"
[ "$(id -u)" = 0 ] || { echo 'Bitte als root ausführen.' >&2; exit 1; }
[ -f .env ] || { echo 'Bitte zuerst ./install.sh ausführen.' >&2; exit 1; }
vault=/srv/obsidian-vault

use() {
  sed -i '/^VAULT_PATH=/d' .env
  echo "VAULT_PATH=$1" >> .env
  docker compose up -d
  echo
  echo 'Fertig. Gib jetzt in der App unter Einstellungen die Ordner frei, die die KI lesen darf.'
}

# service NAME BEFEHL: läuft dauerhaft und startet nach einem Neustart wieder
service() {
  cat > /etc/systemd/system/buendel-vault.service <<EOF
[Unit]
Description=Obsidian-Vault für Bündel
After=network-online.target docker.service
Wants=network-online.target
[Service]
# Nach einem Absturz kann der alte Container noch dastehen
ExecStartPre=-$(command -v docker) rm -f buendel-obsidian
ExecStart=$1
Restart=always
RestartSec=30
[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable buendel-vault
  systemctl restart buendel-vault
}

case ${1:-} in
  sync)
    image=buendel-obsidian
    docker build -q -t $image - <<'EOF'
FROM node:22-slim
RUN npm install -g obsidian-headless@0.0.14
ENV HOME=/config
WORKDIR /vault
ENTRYPOINT ["ob"]
EOF
    mkdir -p "$vault"
    ob=(docker run --rm -v buendel-obsidian:/config -v "$vault:/vault" "$image")
    ask=("${ob[@]:0:2}" -it "${ob[@]:2}")
    echo 'Melde dich mit deinem Obsidian-Konto an.'
    "${ask[@]}" login
    "${ob[@]}" sync-list-remote
    read -rp 'Name des Vaults: ' name
    "${ask[@]}" sync-setup --vault "$name" --path /vault
    # Nur herunterladen, der Server soll nie etwas in deinem Vault ändern
    "${ob[@]}" sync-config --path /vault --mode pull-only
    docker rm -f buendel-obsidian >/dev/null 2>&1 || true
    service "$(command -v docker) run --rm --name buendel-obsidian -v buendel-obsidian:/config -v $vault:/vault $image sync --path /vault --continuous"
    use "$vault"
    ;;
  kdrive)
    image=rclone/rclone:1.76.1
    config=/etc/buendel-kdrive
    echo 'Du brauchst die Nummer deines kDrive. Sie steht in der Adresszeile hinter /drive/, wenn du es im Browser öffnest.'
    read -rp 'kDrive-Nummer: ' id
    [[ $id =~ ^[0-9]+$ ]] || { echo 'Die Nummer besteht nur aus Ziffern.' >&2; exit 1; }
    read -rp 'E-Mail-Adresse deines Infomaniak-Kontos: ' user
    echo 'Leg im Infomaniak-Konto ein Anwendungspasswort an und gib es hier ein, nicht dein normales Passwort.'
    read -rsp 'Anwendungspasswort (Eingabe bleibt unsichtbar): ' pass; echo
    install -d -m 700 "$config"
    pass=$(docker run --rm -i $image obscure - <<<"$pass")
    (umask 077; printf '%s\n' '[kdrive]' 'type = webdav' "url = https://$id.connect.kdrive.infomaniak.com" 'vendor = other' "user = $user" "pass = $pass" > "$config/rclone.conf")
    rclone=(docker run --rm -v "$config:/config" $image --config /config/rclone.conf)
    "${rclone[@]}" lsf --dirs-only kdrive: >/dev/null || {
      echo 'Keine Verbindung zum kDrive. Stimmen Nummer, Adresse und Passwort? Bei kSuite Free, kSuite Standard und my kSuite gibt es kein WebDAV.' >&2
      exit 1
    }
    echo 'Der Vault wird gesucht. Das kann ein paar Minuten dauern …'
    found=$(timeout 300 "${rclone[@]}" lsf -R --dirs-only --max-depth 5 kdrive: | sed -n 's|/\.obsidian/$||p' || true)
    if [ -n "$found" ]; then
      echo "Gefunden:"
      echo "$found"
    else
      echo 'Kein Vault gefunden. Oberste Ordner im kDrive:'
      "${rclone[@]}" lsf --dirs-only kdrive:
    fi
    first=$(head -1 <<<"$found")
    read -rp "Ordner des Vaults${first:+ [$first]}: " folder
    folder=${folder:-$first}
    [[ -n $folder && $folder != *[\"\\%\$]* ]] || { echo 'Dieser Ordnername geht nicht.' >&2; exit 1; }
    mkdir -p "$vault"
    run=(docker run --rm -v "$config:/config" -v "$vault:/vault" -v "$PWD/kdrive-sync.sh:/sync.sh:ro" --entrypoint /bin/sh)
    echo 'Die Notizen werden geholt …'
    "${run[@]}" $image /sync.sh "kdrive:$folder" einmal
    echo "$(find "$vault" -name '*.md' | wc -l) Notizen sind da."
    docker rm -f buendel-obsidian >/dev/null 2>&1 || true
    service "$(command -v docker) run --rm --name buendel-obsidian -v $config:/config -v $vault:/vault -v $PWD/kdrive-sync.sh:/sync.sh:ro --entrypoint /bin/sh $image /sync.sh \"kdrive:$folder\""
    use "$vault"
    ;;
  git)
    url=${2:?Adresse des Repositorys fehlt}
    command -v git >/dev/null || apt-get install -yq git
    [ -d "$vault/.git" ] || git clone "$url" "$vault"
    service "/bin/sh -c 'while git -C $vault pull --ff-only --quiet; do sleep 300; done; exit 1'"
    use "$vault"
    ;;
  ordner)
    use "$(realpath -e "${2:?Pfad des Ordners fehlt}")"
    ;;
  *)
    sed -n '2,6s/^# \{0,1\}//p' "$0"
    exit 1
    ;;
esac
