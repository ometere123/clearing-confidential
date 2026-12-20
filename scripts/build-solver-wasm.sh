#!/usr/bin/env bash
# Builds the Rust optimizer as a dependency-free wasm32 module for the Worker (C ABI, no wasm-bindgen).
set -euo pipefail
cd "$(dirname "$0")/.."
# Reproducibility: panic/location strings embed absolute paths (checkout, CARGO_HOME, rustc sysroot); remap them so the bytes do not depend on where the build ran.
CH=${CARGO_HOME:-$HOME/.cargo}; SR=$(rustc --print sysroot)
export RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$PWD=/src --remap-path-prefix=$CH=/cargo --remap-path-prefix=$SR=/sysroot"
cargo build -p clearing-optimizer --release --target wasm32-unknown-unknown --lib --locked
install -m 0644 target/wasm32-unknown-unknown/release/clearing_optimizer.wasm apps/api/src/solver/clearing_optimizer.wasm
install -m 0644 apps/api/src/solver/clearing_optimizer.wasm packages/optimizer/clearing_optimizer.wasm
sha256sum apps/api/src/solver/clearing_optimizer.wasm | tee apps/api/src/solver/clearing_optimizer.wasm.sha256
(cd packages/optimizer && sha256sum clearing_optimizer.wasm > clearing_optimizer.wasm.sha256)
install -m 0644 apps/api/src/solver/clearing_optimizer.wasm apps/web/public/solver/clearing_optimizer.wasm
(cd apps/web/public/solver && sha256sum clearing_optimizer.wasm > clearing_optimizer.wasm.sha256)
