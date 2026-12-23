#!/bin/sh
# Läuft im rclone-Container und holt alle fünf Minuten geänderte Notizen: kdrive-sync.sh QUELLE
# rclone liest dabei nur aus dem kDrive. Geschrieben und gelöscht wird allein in der Kopie.
set -u
notes() {
  rclone "$1" "$2" /vault --config /config/rclone.conf --retries 2 --stats 0 \
    --filter '- .*/**' --filter '+ *.md' --filter '- *' $3
}
fetch() {
  # WebDAV nennt keine Prüfsummen, deshalb zwei Durchgänge: erst Neues, Gelöschtes und
  # Dateien anderer Größe, dann gleich große mit neuerem Datum
  notes sync "$1" '' && notes copy "$1" --update
}
if [ "${2:-}" = einmal ]; then
  fetch "$1"
  exit
fi
while :; do
  fetch "$1" || echo 'Abgleich fehlgeschlagen, nächster Versuch in fünf Minuten'
  sleep 300
done
