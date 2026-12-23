#!/usr/bin/env bash
# One command that checks the private round from a fresh clone and settles it on Stellar Testnet.
# Needs Node 22+, pnpm 10 and Rust 1.100.1. No keys or accounts.
set -euo pipefail
cd "$(dirname "$0")/.."
step() { echo; echo "== $1"; shift; "$@"; }
step "Install" pnpm install --frozen-lockfile
step "Commitments, encryption and clearing rule" pnpm test:privacy-core
step "Committed keys match the circuit" pnpm circuit:check
step "Circuit" pnpm circuit:test
step "Contracts" cargo test --manifest-path contracts/Cargo.toml --workspace --locked
step "Settle on Testnet and send every attack" pnpm round --attacks
echo; echo "ALL PASSED. The transaction link is above, after SETTLED."
