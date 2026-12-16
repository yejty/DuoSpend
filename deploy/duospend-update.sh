#!/usr/bin/env bash
# Automatická aktualizácia DuoSpend v LXC (bez Dockeru).
#
# Spúšťa ju systemd timer (duospend-update.timer) ako root. Postup:
#   1. git fetch – ak na vetve nie je nič nové, skončí.
#   2. git merge --ff-only, npm ci, kontrola typov, build do dist.new.
#   3. Výmena dist, reštart služby duospend a kontrola /api/health.
#   4. Ak ktorýkoľvek krok zlyhá, vráti predchádzajúcu verziu a reštartuje ju.
#
# Nikdy neprepíše lokálne zmeny: ak má priečinok apky necommitnuté úpravy, aktualizáciu preskočí.
# .env, keys/ a .data/ git ignoruje, takže ich aktualizácia nemení.
set -Eeuo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
export APP_DIR

# git merge/reset môže tento súbor počas behu prepísať a bash číta skript priebežne –
# preto sa spustíme z dočasnej kópie
if [ -z "${DUOSPEND_UPDATE_COPY:-}" ]; then
  COPY="$(mktemp /tmp/duospend-update.XXXXXX)"
  cp "${BASH_SOURCE[0]}" "$COPY"
  DUOSPEND_UPDATE_COPY="$COPY" exec bash "$COPY" "$@"
fi
trap 'rm -f "$DUOSPEND_UPDATE_COPY"' EXIT
APP_USER="${APP_USER:-$(stat -c %U "$APP_DIR")}"
BRANCH="${DEPLOY_BRANCH:-main}"
SERVICE="${DUOSPEND_SERVICE:-duospend}"
LOCK_FILE="${LOCK_FILE:-/run/lock/duospend-update.lock}"
APP_HOME="$(getent passwd "$APP_USER" | cut -d: -f6)"

log() { echo "[duospend-update] $*"; }

# Príkazy git/npm bežia ako vlastník apky, nie ako root
as_app() {
  if [ "$(id -un)" = "$APP_USER" ]; then
    # samostatný proces (nie subshell), aby sa v ňom nespúšťal ERR trap s návratom verzie
    bash -c 'cd "$1" && shift && "$@"' _ "$APP_DIR" "$@"
  else
    # HOME vlastníka: npm cache a SSH deploy kľúč (~/.ssh) pre súkromné repo
    runuser -u "$APP_USER" -- env HOME="$APP_HOME" bash -c 'cd "$1" && shift && "$@"' _ "$APP_DIR" "$@"
  fi
}

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  log "Iná aktualizácia ešte beží, preskakujem."
  exit 0
fi

as_app git fetch --quiet origin "$BRANCH"
OLD="$(as_app git rev-parse HEAD)"
NEW="$(as_app git rev-parse "origin/$BRANCH")"

if [ "$OLD" = "$NEW" ]; then
  exit 0
fi

if [ -n "$(as_app git status --porcelain --untracked-files=no)" ]; then
  log "V $APP_DIR sú necommitnuté zmeny – aktualizáciu preskakujem, nič neprepisujem."
  exit 1
fi

log "Aktualizujem ${OLD:0:7} -> ${NEW:0:7}"

app_port() {
  local p
  p="$(grep -E '^[[:space:]]*PORT[[:space:]]*=' "$APP_DIR/.env" 2>/dev/null | tail -n1 | cut -d= -f2- | tr -d ' "'"'" || true)"
  echo "${p:-3000}"
}

health_check() {
  local port url
  port="$(app_port)"
  url="http://127.0.0.1:${port}/api/health"
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 3 "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

build() {
  as_app npm ci --no-audit --no-fund
  as_app npx tsc --noEmit
  as_app rm -rf dist.new
  as_app npx vite build --outDir dist.new --emptyOutDir
  # Výmena až po úspešnom builde: bežiaca verzia nikdy neservíruje polovičný dist
  as_app rm -rf dist.old
  if [ -d "$APP_DIR/dist" ]; then as_app mv dist dist.old; fi
  as_app mv dist.new dist
}

rollback() {
  trap - ERR
  set +e
  log "CHYBA: vraciam verziu ${OLD:0:7}"
  as_app git reset --quiet --hard "$OLD"
  as_app npm ci --no-audit --no-fund || true
  if [ -d "$APP_DIR/dist.old" ]; then
    as_app rm -rf dist
    as_app mv dist.old dist
  fi
  systemctl restart "$SERVICE" || true
  if health_check; then
    log "Predchádzajúca verzia ${OLD:0:7} opäť beží."
  else
    log "POZOR: ani predchádzajúca verzia neodpovedá na /api/health. Pozri: journalctl -u $SERVICE"
  fi
  exit 1
}

# Zvyšky po prerušenom behu by pri návrate prepísali funkčný dist
as_app rm -rf dist.old dist.new
trap rollback ERR

as_app git merge --quiet --ff-only "origin/$BRANCH"
build
systemctl restart "$SERVICE"
if ! health_check; then
  log "Nová verzia neodpovedá na /api/health."
  false
fi

trap - ERR
as_app rm -rf dist.old
log "Hotovo, beží ${NEW:0:7}: $(as_app git log -1 --format=%s)"
