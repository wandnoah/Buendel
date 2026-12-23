#!/usr/bin/env bash
# Holt den neuesten Stand und startet die App damit neu.
set -euo pipefail
cd "$(dirname "$0")"
git pull --ff-only
exec ./install.sh
