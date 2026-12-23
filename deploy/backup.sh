#!/usr/bin/env bash
# Sichert Anmeldung, Aufgaben, Notizen und Einstellungen nach /var/backups/buendel (die letzten 14).
#   ./backup.sh                 jetzt sichern
#   ./backup.sh zurueck DATEI   Sicherung einspielen
set -euo pipefail
cd "$(dirname "$0")"
dir=${BACKUP_DIR:-/var/backups/buendel}
umask 077
mkdir -p "$dir"

# Die Dateien müssen zueinander passen, deshalb steht die App dabei kurz still
pause() {
  docker compose stop app
  trap 'docker compose start app' EXIT
}
in_data() { docker compose run --rm -T --no-deps --user root --entrypoint sh app -c "$1"; }

if [ "${1:-}" = zurueck ]; then
  file=$(realpath -e "${2:?Welche Sicherung? Vorhanden: $(ls "$dir")}")
  # Erst lesen, dann ersetzen: Eine beschädigte Datei darf nichts löschen
  tar -tzf "$file" >/dev/null
  [ -s .env ] || tar -xzf "$file" ./.env
  pause
  in_data 'find /data -mindepth 1 -delete && tar -xzf - -C /data --exclude=./.env && chown -R node:node /data' < "$file"
  echo "Eingespielt: $file"
  exit
fi

pause
tmp=$(mktemp -d "$dir/.neu.XXXX")
trap 'docker compose start app; rm -rf "$tmp"' EXIT
in_data 'tar -cf - -C /data .' > "$tmp/daten.tar"
tar -rf "$tmp/daten.tar" ./.env
gzip "$tmp/daten.tar"
file="$dir/buendel-$(date +%Y%m%d-%H%M%S).tar.gz"
mv "$tmp/daten.tar.gz" "$file"
ls -1t "$dir"/buendel-*.tar.gz | tail -n +15 | xargs -r rm --
echo "Gesichert: $file (enthält Zugangsdaten, nicht weitergeben)"
