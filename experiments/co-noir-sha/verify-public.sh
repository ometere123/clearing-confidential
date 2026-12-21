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
cc_check 76de77ebf02bb432559a13ef4425b837a5a5907ad937c7cd820dfb2903868da7 "$CC_CO_NOIR_BIN"
cc_check 01797bfc4de5a96f0e516a9ea4537d18786dc30cb991aca4274c95822b69c32f "$CC_CO_NOIR_G2"
python3 - "$cc_fixture/result.json" "$cc_fixture" <<'PY'
import hashlib, json, pathlib, sys
meta=json.load(open(sys.argv[1], encoding='utf-8'))
root=pathlib.Path(sys.argv[2])
expected={
    'binary_sha256':'76de77ebf02bb432559a13ef4425b837a5a5907ad937c7cd820dfb2903868da7',
    'g2_crs_sha256':'01797bfc4de5a96f0e516a9ea4537d18786dc30cb991aca4274c95822b69c32f',
    'proof.bin':(9024,'1cca05f242fed6d7f23d9d17b81bc0fab77607e1be6f5b38865537632dfbae98'),
    'public-input.bin':(256,'f86cc6d58072b8cdb09c180e4e2e7880d7bbef8703d55333742c347bdadfe33e'),
    'verification-key.bin':(1888,'a49d4d619d8a18e5a335b6b64882d9f844d3169afc2da1050df7eb9af5f5d893'),
}
if meta['binary_sha256'] != expected['binary_sha256'] or meta['g2_crs_sha256'] != expected['g2_crs_sha256']:
    raise SystemExit('Recorded tool or CRS hash differs from the source-pinned values')
for name, record in meta['artifacts'].items():
    if name not in expected or record['bytes'] != expected[name][0] or record['sha256'] != expected[name][1]:
        raise SystemExit('Recorded public artifact differs from the source-pinned values')
    data=(root/name).read_bytes()
    if len(data) != expected[name][0] or hashlib.sha256(data).hexdigest() != expected[name][1]:
        raise SystemExit('Committed public artifact does not match its recorded size/hash')
if set(meta['artifacts']) != set(expected)-{'binary_sha256','g2_crs_sha256'}:
    raise SystemExit('Public artifact list differs from the source-pinned set')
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
cp "$cc_lab_real/proof" "$cc_lab_real/altered-proof"
python3 - "$cc_lab_real/altered-proof" <<'PY'
import pathlib, sys
p=pathlib.Path(sys.argv[1])
b=bytearray(p.read_bytes())
b[-1] ^= 1
p.write_bytes(b)
PY
if "$CC_CO_NOIR_BIN" verify --proof "$cc_lab_real/altered-proof" --public-input "$cc_lab_real/public-input" --vk "$cc_lab_real/verification-key" --hasher keccak --has-zk --crs "$CC_CO_NOIR_G2" >"$cc_lab_real/proof-rejection.stdout" 2>"$cc_lab_real/proof-rejection.stderr"; then
  printf 'Tampered proof unexpectedly accepted\n' >&2
  exit 1
fi
printf 'Pinned public proof accepted; valid-format changed public input and tampered proof rejected.\n'
