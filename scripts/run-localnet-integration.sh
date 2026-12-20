#!/usr/bin/env bash
# Start a disposable Stellar Quickstart, run the real Soroban integration flow,
# and remove only the container created by this script.
set -euo pipefail
cd "$(dirname "$0")/.."

docker_cmd() {
  env -u DOCKER_HOST -u DOCKER_CONTEXT -u DOCKER_TLS -u DOCKER_TLS_VERIFY -u DOCKER_CERT_PATH \
    docker --host=unix:///run/codex-docker/docker.sock "$@"
}

docker_cmd info >/dev/null
CONTAINER_NAME="clearing-localnet-$$-$RANDOM"
cleanup() { docker_cmd rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker_cmd run -d --name "$CONTAINER_NAME" --label clearing.local-verification=true \
  -p 127.0.0.1::8000 stellar/quickstart:latest --local --enable rpc,lab --limits unlimited >/dev/null
port=$(docker_cmd port "$CONTAINER_NAME" 8000/tcp | sed -n '1s/.*:\([0-9][0-9]*\)$/\1/p')
if [ -z "$port" ]; then echo "could not resolve the disposable Quickstart host port" >&2; exit 1; fi
url="http://127.0.0.1:$port"
ready=0
for _ in $(seq 1 90); do
  response=$(curl -sS --max-time 3 -H 'content-type: application/json' \
    --data '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' "$url/rpc" 2>/dev/null || true)
  if printf '%s' "$response" | grep -q 'healthy'; then ready=1; break; fi
  sleep 2
done
if [ "$ready" -ne 1 ]; then
  echo "Quickstart did not become healthy at $url/rpc" >&2
  docker_cmd logs --tail=60 "$CONTAINER_NAME" >&2
  exit 1
fi

echo "Quickstart ready on an ephemeral loopback port"
STELLAR_LOCALNET_URL="$url" pnpm exec tsx scripts/integration.ts
