#!/usr/bin/env bash
# Entfernt Bündel vollständig vom Server. Andere Container, Traefik, Docker und Firewall bleiben unberührt.
#   ./uninstall.sh            fragt vorher nach
#   ./uninstall.sh --zeigen   zeigt nur, was entfernt würde
set -euo pipefail
cd "$(dirname "$0")"
[ "$(id -u)" = 0 ] || { echo 'Bitte als root ausführen.' >&2; exit 1; }
root=$(dirname "$PWD")
backups=/var/backups/buendel
unit=/etc/systemd/system/buendel-vault.service

cat <<EOF
Entfernt werden:
  Container, Netz, Abbild und Daten des Docker-Projekts „buendel“
  /etc/cron.d/buendel und /var/log/buendel-backup.log
  der Obsidian-Abgleich mit seinen Zugangsdaten und der Kopie in /srv/obsidian-vault, falls eingerichtet
  die Zugangsdaten in $PWD/.env
Es bleiben, bis du sie selbst löschst:
  $backups (Sicherungen mit Zugangsdaten)
  $root (das Programm)
EOF
[ "${1:-}" != --zeigen ] || exit 0
echo
echo 'Melde Telegram vorher in der App unter Einstellungen ab. Sonst beende die Sitzung danach in Telegram unter „Geräte“.'
read -rp 'Zum Entfernen „weg“ eingeben: ' answer
[ "$answer" = weg ] || { echo 'Abgebrochen, nichts wurde entfernt.'; exit 1; }

if [ -f "$unit" ]; then
  systemctl disable --now buendel-vault || true
  rm -f "$unit"
  systemctl daemon-reload
  # Nur die Kopie, die obsidian.sh dort selbst angelegt hat
  rm -rf /srv/obsidian-vault
fi
docker rm -f buendel-obsidian >/dev/null 2>&1 || true
docker volume rm -f buendel-obsidian >/dev/null
docker image rm buendel-obsidian >/dev/null 2>&1 || true
rm -rf /etc/buendel-kdrive
if [ -f .env ]; then
  docker compose down --volumes --rmi local
fi
rm -f /etc/cron.d/buendel /var/log/buendel-backup.log .env

echo
echo "Entfernt. Den Rest löschst du mit: rm -rf $backups $root"
