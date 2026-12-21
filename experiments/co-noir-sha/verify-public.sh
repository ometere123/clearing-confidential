#!/usr/bin/env bash
# Verify the committed synthetic proof using only public fixture files.
set -euo pipefail
umask 077
: "${CC_CO_NOIR_BIN:?Set CC_CO_NOIR_BIN to the pinned co-noir v0.7.0 binary}"
: "${CC_CO_NOIR_G2:?Set CC_CO_NOIR_G2 to the pinned public G2 CRS}"
cc_repo="$(git rev-parse --show-toplevel)"
cc_fixture="$cc_repo/experiments/co-noir-sha/fixtures-merge-v1"
cc_check() {
  local cc_expected="$1" cc_file="$2" cc_actual
  cc_actual="$(sha256sum "$cc_file" | cut -d' ' -f1)"
  [ "$cc_actual" = "$cc_expected" ] || { printf 'Public artifact hash mismatch\n' >&2; exit 1; }
}
cc_binary_hash="$(python3 - "$cc_fixture/result.json" <<'PY'
import json, sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['binary_sha256'])
PY
)"
cc_g2_hash="$(python3 - "$cc_fixture/result.json" <<'PY'
import json, sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['g2_crs_sha256'])
PY
)"
cc_check "$cc_binary_hash" "$CC_CO_NOIR_BIN"
cc_check "$cc_g2_hash" "$CC_CO_NOIR_G2"
python3 - "$cc_fixture/result.json" "$cc_fixture" <<'PY'
import hashlib, json, pathlib, sys
meta=json.load(open(sys.argv[1], encoding='utf-8'))
root=pathlib.Path(sys.argv[2])
for name, record in meta['artifacts'].items():
    data=(root/name).read_bytes()
    if len(data) != record['bytes'] or hashlib.sha256(data).hexdigest() != record['sha256']:
        raise SystemExit('Committed public artifact does not match its recorded size/hash')
PY
cc_tmp_root="${CC_CO_NOIR_VERIFY_TMPDIR:-/tmp}"
cc_lab="$(mktemp -d "$cc_tmp_root/cc-co-noir-verify-XXXXXXXX")"
cc_lab_real="$(realpath "$cc_lab")"
case "$cc_lab_real/" in "$cc_repo/"*) rm -rf -- "$cc_lab_real"; printf 'Verifier scratch must be outside the repository\n' >&2; exit 1;; esac
trap 'rm -rf -- "$cc_lab_real"' EXIT
cp "$cc_fixture/proof.bin" "$cc_lab_real/proof"
cp "$cc_fixture/public-input.bin" "$cc_lab_real/public-input"
cp "$cc_fixture/verification-key.bin" "$cc_lab_real/verification-key"
"$CC_CO_NOIR_BIN" verify --proof "$cc_lab_real/proof" --public-input "$cc_lab_real/public-input" --vk "$cc_lab_real/verification-key" --hasher keccak --has-zk --crs "$CC_CO_NOIR_G2"
cp "$cc_lab_real/public-input" "$cc_lab_real/altered-public-input"
python3 - "$cc_lab_real/altered-public-input" <<'PY'
import pathlib, sys
p=pathlib.Path(sys.argv[1])
b=bytearray(p.read_bytes())
b[-1] ^= 1
p.write_bytes(b)
PY
if "$CC_CO_NOIR_BIN" verify --proof "$cc_lab_real/proof" --public-input "$cc_lab_real/altered-public-input" --vk "$cc_lab_real/verification-key" --hasher keccak --has-zk --crs "$CC_CO_NOIR_G2" >"$cc_lab_real/rejection.stdout" 2>"$cc_lab_real/rejection.stderr"; then
  printf 'Changed valid-format public input unexpectedly accepted\n' >&2
  exit 1
fi
printf 'Pinned public proof accepted; valid-format changed public input rejected.\n'
