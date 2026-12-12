#!/bin/bash
# Install ScreenTinker as a systemd service
set -eo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SERVICE_FILE="$SCRIPT_DIR/systemd/screentinker-server.service"
WORKDIR="$(cd "$SCRIPT_DIR/../server" && pwd)"
RUN_USER="${SUDO_USER:-$(id -un)}"
# screentinker.service, the name the README, scripts/upgrade.sh and the instance updater expect.
# A machine that already has the server under another name keeps it: screentinker-server (the Debian
# 13 / Raspberry Pi setup scripts) or remotedisplay (this script before 3.x). Re-running updates that
# unit in place rather than starting a second server on the same port.
if [ -z "${SERVICE_NAME:-}" ]; then
  SERVICE_NAME=screentinker
  if command -v systemctl >/dev/null 2>&1; then
    for _unit in screentinker screentinker-server remotedisplay; do
      if systemctl cat "$_unit" >/dev/null 2>&1; then SERVICE_NAME="$_unit"; break; fi
    done
  fi
fi

# The unit runs the Node found here, by absolute path, so it must already meet the server's floor.
NODE_BIN="$(command -v node || true)"
if [ -z "$NODE_BIN" ]; then
  echo "Node.js not found on PATH. Install Node 22.14+ first (see docs/operations.md)." >&2
  exit 1
fi
NODE_BIN="$(readlink -f "$NODE_BIN")"
FLOOR="$(sed -n 's/.*"node": *">= *v\{0,1\}\([0-9][0-9.]*\)".*/\1/p' "$WORKDIR/package.json" | head -1)"
HAVE="$("$NODE_BIN" -p 'process.versions.node')"
if [ -n "$FLOOR" ] && [ "$(printf '%s\n%s\n' "$FLOOR" "$HAVE" | sort -V | head -1)" != "$FLOOR" ]; then
  echo "$NODE_BIN is Node $HAVE; ScreenTinker needs Node >= $FLOOR. Upgrade Node first (docs/operations.md)." >&2
  exit 1
fi

echo "Installing ScreenTinker service (user $RUN_USER, $WORKDIR, Node $HAVE at $NODE_BIN)..."
# The ONE copy of the unit (scripts/systemd/README.md); no extra Environment= lines here.
UNIT_ENV="" bash "$SCRIPT_DIR/systemd/render-unit.sh" "$SERVICE_FILE" \
  USER="$RUN_USER" WORKDIR="$WORKDIR" NODE="$NODE_BIN" NAME="$SERVICE_NAME" \
  | sudo tee "/etc/systemd/system/$SERVICE_NAME.service" >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable "$SERVICE_NAME"
sudo systemctl start "$SERVICE_NAME"
echo "Done! Service status:"
sudo systemctl status "$SERVICE_NAME" --no-pager
echo ""
echo "Commands:"
echo "  sudo systemctl status $SERVICE_NAME"
echo "  sudo systemctl restart $SERVICE_NAME"
echo "  sudo journalctl -u $SERVICE_NAME -f"
