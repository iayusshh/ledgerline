#!/usr/bin/env bash
# Deploy a branch (default main) to the Oracle VM: fetch, install server deps, refresh the systemd unit,
# restart, health check.
# Usage: scripts/deploy-vm.sh <ssh-host> [branch]   (the host as named in ~/.ssh/config; branch defaults to main)
# One-time VM setup (Node 24 in /opt/node-v24, the ledgerline user, /etc/ledgerline/api.env, the Caddy site)
# is described in README → Deployment.
set -euo pipefail
HOST="${1:?usage: scripts/deploy-vm.sh <ssh-host> [branch]}"
REF="${2:-main}"

ssh "$HOST" "REF='$REF' bash -s" <<'REMOTE'
set -euo pipefail
cd /opt/ledgerline
# The VM checkout only ever mirrors a branch on GitHub, so a hard reset is safe.
sudo -u ledgerline git fetch -q origin "$REF"
sudo -u ledgerline git reset -q --hard FETCH_HEAD
sudo -u ledgerline env PATH=/opt/node-v24/bin:/usr/bin:/bin HOME=/opt/ledgerline \
  npm ci --workspace server --omit=dev --no-audit --no-fund --loglevel=error
sudo install -m 0644 deploy/ledgerline-api.service /etc/systemd/system/ledgerline-api.service
sudo systemctl daemon-reload
sudo systemctl enable -q ledgerline-api
sudo systemctl restart ledgerline-api
for _ in $(seq 1 30); do curl -fsS localhost:4000/api/health >/dev/null 2>&1 && break; sleep 1; done
echo "deployed $REF at $(sudo -u ledgerline git log --oneline -1)"
curl -fsS localhost:4000/api/health; echo
REMOTE
