#!/usr/bin/env bash
# Nainštaluje systemd službu DuoSpend a automatické aktualizácie z GitHubu (LXC bez Dockeru).
#
# Použitie (ako root, v priečinku apky):
#   sudo bash deploy/install-autoupdate.sh [--user meno] [--branch main]
#
# Vytvorí: /etc/systemd/system/duospend.service, duospend-update.service, duospend-update.timer
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Spusti ako root: sudo bash deploy/install-autoupdate.sh" >&2
  exit 1
fi

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_USER="$(stat -c %U "$APP_DIR")"
BRANCH="main"

while [ $# -gt 0 ]; do
  case "$1" in
    --user) APP_USER="$2"; shift 2 ;;
    --branch) BRANCH="$2"; shift 2 ;;
    *) echo "Neznámy parameter: $1" >&2; exit 1 ;;
  esac
done

if [ "$APP_USER" = "root" ]; then
  echo "POZOR: apka by bežala ako root. Odporúčam samostatného používateľa, napr.:" >&2
  echo "  useradd -r -m -s /usr/sbin/nologin duospend && chown -R duospend: $APP_DIR" >&2
  echo "a potom: bash deploy/install-autoupdate.sh --user duospend" >&2
  read -r -p "Pokračovať ako root? [y/N] " ans
  [ "${ans:-N}" = "y" ] || exit 1
fi

APP_HOME="$(getent passwd "$APP_USER" | cut -d: -f6)"
NPM="$(runuser -u "$APP_USER" -- env HOME="$APP_HOME" bash -lc 'command -v npm' || true)"
[ -n "$NPM" ] || NPM="$(command -v npm || true)"
if [ -z "$NPM" ]; then
  echo "npm sa nenašiel. Nainštaluj Node.js 22+." >&2
  exit 1
fi
NODE_BIN="$(dirname "$NPM")"

for cmd in git curl flock runuser; do
  command -v "$cmd" >/dev/null || { echo "Chýba príkaz: $cmd" >&2; exit 1; }
done

if ! runuser -u "$APP_USER" -- env HOME="$APP_HOME" git -C "$APP_DIR" fetch --quiet origin "$BRANCH"; then
  echo "git fetch zlyhal ako $APP_USER. Pri súkromnom repe pridaj deploy kľúč (iba čítanie) do ~$APP_USER/.ssh." >&2
  exit 1
fi

echo "Priečinok: $APP_DIR | používateľ: $APP_USER | vetva: $BRANCH | npm: $NPM"

for unit in duospend.service duospend-update.service duospend-update.timer; do
  sed -e "s|@APP_DIR@|$APP_DIR|g" \
      -e "s|@APP_USER@|$APP_USER|g" \
      -e "s|@BRANCH@|$BRANCH|g" \
      -e "s|@NPM@|$NPM|g" \
      -e "s|@NODE_BIN@|$NODE_BIN|g" \
      "$APP_DIR/deploy/systemd/$unit" > "/etc/systemd/system/$unit"
done

systemctl daemon-reload

if [ ! -d "$APP_DIR/dist" ]; then
  echo "Prvý build…"
  runuser -u "$APP_USER" -- env HOME="$APP_HOME" PATH="$NODE_BIN:$PATH" bash -c "cd '$APP_DIR' && npm ci --no-audit --no-fund && npm run build"
fi

systemctl enable --now duospend.service
systemctl enable --now duospend-update.timer

echo
echo "Hotovo."
echo "  Stav apky:          systemctl status duospend"
echo "  Logy apky:          journalctl -u duospend -f"
echo "  Logy aktualizácií:  journalctl -u duospend-update"
echo "  Aktualizovať hneď:  systemctl start duospend-update"
