#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v python3 >/dev/null 2>&1; then
  echo "Ошибка: python3 не найден в PATH." >&2
  echo "Установите Python 3:" >&2
  echo "  Ubuntu/Debian: sudo apt install python3" >&2
  echo "  Fedora/RHEL:   sudo dnf install python3" >&2
  echo "  Arch Linux:    sudo pacman -S python" >&2
  exit 1
fi

exec python3 "$SCRIPT_DIR/server.py" --open-browser "$@"
