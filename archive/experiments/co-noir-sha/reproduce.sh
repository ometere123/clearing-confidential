#!/usr/bin/env bash
# Reproduce the public upstream SHA-compression fixture locally. Never use real inputs.
set -euo pipefail
umask 077
: "${CC_CO_NOIR_BIN:?Set CC_CO_NOIR_BIN to the pinned v0.7.0 binary}"
: "${CC_CO_NOIR_G1:?Set CC_CO_NOIR_G1 to the pinned public G1 CRS}"
: "${CC_CO_NOIR_G2:?Set CC_CO_NOIR_G2 to the pinned public G2 CRS}"
: "${CC_CO_NOIR_LAB_ROOT:?Set CC_CO_NOIR_LAB_ROOT to an owner-controlled directory outside the repository}"
cc_repo="$(git rev-parse --show-toplevel)"
cc_root="$(realpath "$CC_CO_NOIR_LAB_ROOT")"
case "$cc_root/" in "$cc_repo/"*) printf 'Lab directory must be outside the repository\n' >&2; exit 1;; esac
if [ ! -d "$cc_root" ] || [ "$(stat -c '%a' "$cc_root")" != 700 ]; then printf 'Lab root must already exist with mode 700\n' >&2; exit 1; fi
cc_check() { local cc_expected="$1" cc_file="$2"; local cc_actual; cc_actual="$(sha256sum "$cc_file" | cut -d' ' -f1)"; [ "$cc_actual" = "$cc_expected" ] || { printf 'Artifact hash mismatch: %s\n' "$cc_file" >&2; exit 1; }; }
cc_check 76de77ebf02bb432559a13ef4425b837a5a5907ad937c7cd820dfb2903868da7 "$CC_CO_NOIR_BIN"
cc_check a4c09243519a07823c7ca992441fb925c158f87e3d19a0ff57a2c3c788963cec "$CC_CO_NOIR_G1"
cc_check 01797bfc4de5a96f0e516a9ea4537d18786dc30cb991aca4274c95822b69c32f "$CC_CO_NOIR_G2"
cc_check 58afa5e67ec4bca6f6f190a08db4437f699cece41bf520430dc530e01e595aea "$cc_repo/experiments/co-noir-sha/fixtures-v1/circuit.json"
cc_base="${CC_CO_NOIR_PORT_BASE:-21010}"
[[ "$cc_base" =~ ^[0-9]+$ ]] && (( cc_base >= 1024 && cc_base <= 65533 )) || { printf 'Invalid local port base\n' >&2; exit 1; }
python3 - "$cc_base" <<'PY'
import socket, sys
sockets=[]
try:
 for n in range(int(sys.argv[1]),int(sys.argv[1])+3):
  s=socket.socket(); s.bind(('127.0.0.1',n)); sockets.append(s)
finally:
 for s in sockets: s.close()
PY
cc_work="$(mktemp -d "$cc_root/co-noir-sha-XXXXXXXX")"
mkdir -p "$cc_work/data" "$cc_work/configs" "$cc_work/output" "$cc_work/fixture"
cp "$cc_repo/experiments/co-noir-sha/fixtures-v1/circuit.json" "$cc_work/fixture/circuit.json"
cc_upstream='https://raw.githubusercontent.com/TaceoLabs/co-snarks/97adcc06afc0d506c2d6aa9f81b2e342fd8108c0/co-noir/co-noir/examples'
curl -fsSL --max-time 30 "$cc_upstream/test_vectors/bb_sha256_compression/Prover.toml" -o "$cc_work/fixture/Prover.toml"
cc_check a4dc098b6e7ac12022d021567c850e0b81b1e7a914945a2bc98b1b6709f23b07 "$cc_work/fixture/Prover.toml"
for cc_file in key0.der key1.der key2.der cert0.der cert1.der cert2.der; do curl -fsSL --max-time 30 "$cc_upstream/data/$cc_file" -o "$cc_work/data/$cc_file"; done
for cc_id in 0 1 2; do
  cc_port=$((cc_base+cc_id)); cc_config="$cc_work/configs/party$cc_id.toml"
  printf '[network]\nmy_id = %s\nbind_addr = "127.0.0.1:%s"\nkey_path = "data/key%s.der"\nmax_frame_length = 100_000_000\n' "$cc_id" "$cc_port" "$cc_id" > "$cc_config"
  for cc_peer in 0 1 2; do printf '\n[[network.parties]]\nid = %s\ndns_name = "127.0.0.1:%s"\ncert_path = "data/cert%s.der"\n' "$cc_peer" "$((cc_base+cc_peer))" "$cc_peer" >> "$cc_config"; done
done
cd "$cc_work"
cc_merge="${CC_CO_NOIR_MERGE_INPUTS:-0}"
if [ "$cc_merge" = 1 ]; then
  # Public upstream synthetic values are divided by top-level ABI field. The
  # local partitioning process sees both inputs and all parties share one host.
  python3 - <<'PY'
import json, tomllib
from pathlib import Path
with Path('fixture/Prover.toml').open('rb') as source: value=tomllib.load(source)
if set(value) != {'input', 'state'}: raise SystemExit('Unexpected public synthetic fixture')
for name in ('input', 'state'):
    if not isinstance(value[name], list) or not all(isinstance(x, str) for x in value[name]): raise SystemExit('Unexpected synthetic input shape')
    Path(f'fixture/{name}.toml').write_text(f'{name} = '+json.dumps(value[name])+'\n')
PY
  for cc_owner in input state; do
    "$CC_CO_NOIR_BIN" split-input --circuit fixture/circuit.json --input "fixture/$cc_owner.toml" --protocol REP3 --out-dir output > "output/split-$cc_owner.log" 2>&1
  done
  for cc_id in 0 1 2; do
    "$CC_CO_NOIR_BIN" merge-input-shares --circuit fixture/circuit.json --protocol REP3 --inputs "output/input.toml.$cc_id.shared" --inputs "output/state.toml.$cc_id.shared" --out "output/Prover.toml.$cc_id.shared" > "output/merge-$cc_id.log" 2>&1
  done
  if "$CC_CO_NOIR_BIN" merge-input-shares --circuit fixture/circuit.json --protocol REP3 --inputs output/input.toml.0.shared --inputs output/input.toml.0.shared --out output/duplicate.shared > output/duplicate.log 2>&1; then
    printf 'Duplicate private input shares unexpectedly merged\n' >&2; exit 1
  fi
  printf 'Separate synthetic input contributions merged; duplicate private input rejected.\n'
elif [ "$cc_merge" = 0 ]; then
  "$CC_CO_NOIR_BIN" split-input --circuit fixture/circuit.json --input fixture/Prover.toml --protocol REP3 --out-dir output
else
  printf 'CC_CO_NOIR_MERGE_INPUTS must be 0 or 1\n' >&2; exit 1
fi
cc_run_all() {
  local cc_phase="$1" cc_fail=0 cc_id cc_pid
  local -a cc_pids=()
  for cc_id in 0 1 2; do
    if [ "$cc_phase" = witness ]; then
      RAYON_NUM_THREADS=1 timeout 300 "$CC_CO_NOIR_BIN" generate-witness --input "output/Prover.toml.$cc_id.shared" --circuit fixture/circuit.json --protocol REP3 --config "configs/party$cc_id.toml" --out "output/sha.$cc_id.shared" > "output/witness-$cc_id.log" 2>&1 &
    else
      local -a cc_extra=(); if [ "$cc_id" -eq 0 ]; then cc_extra+=(--public-input output/public-input); fi
      RAYON_NUM_THREADS=1 timeout 300 "$CC_CO_NOIR_BIN" build-and-generate-proof --witness "output/sha.$cc_id.shared" --circuit fixture/circuit.json --crs "$CC_CO_NOIR_G1" --protocol REP3 --hasher keccak --config "configs/party$cc_id.toml" --out "output/proof.$cc_id" --vk output/verification-key --zk "${cc_extra[@]}" > "output/prove-$cc_id.log" 2>&1 &
    fi
    cc_pids+=("$!")
  done
  for cc_pid in "${cc_pids[@]}"; do wait "$cc_pid" || cc_fail=1; done
  if (( cc_fail )); then printf '%s failed; inspect private logs in %s/output\n' "$cc_phase" "$cc_work" >&2; return 1; fi
}
cc_run_all witness
"$CC_CO_NOIR_BIN" create-vk --circuit fixture/circuit.json --crs "$CC_CO_NOIR_G1" --hasher keccak --vk output/verification-key
cc_start=$SECONDS
cc_run_all proof
cc_seconds=$((SECONDS-cc_start))
"$CC_CO_NOIR_BIN" verify --proof output/proof.0 --public-input output/public-input --vk output/verification-key --hasher keccak --has-zk --crs "$CC_CO_NOIR_G2"
cmp -s output/proof.0 output/proof.1 && cmp -s output/proof.0 output/proof.2
python3 - <<'PY'
from pathlib import Path
p=bytearray(Path('output/public-input').read_bytes()); p[-1]^=1; Path('output/public-input-altered').write_bytes(p)
PY
if "$CC_CO_NOIR_BIN" verify --proof output/proof.0 --public-input output/public-input-altered --vk output/verification-key --hasher keccak --has-zk --crs "$CC_CO_NOIR_G2" > output/reject.log 2>&1; then printf 'Altered input unexpectedly accepted\n' >&2; exit 1; fi
printf 'Local synthetic SHA-compression co-proof verified; altered public input rejected; proving wall seconds: %s\n' "$cc_seconds"
printf 'Public artifacts and private synthetic shares are in %s/output; do not publish the shares.\n' "$cc_work"
sha256sum output/proof.0 output/public-input output/verification-key
