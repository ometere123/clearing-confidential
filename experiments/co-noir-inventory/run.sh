#!/usr/bin/env bash
# Same-host synthetic experiment only. No real financial data or independently administered nodes.
set -euo pipefail
umask 077
: "${CC_CO_NOIR_BIN:?absolute path to pinned current co-noir}"
: "${CC_CO_NOIR_UPSTREAM:?absolute path to pinned co-snarks source}"
: "${CC_CIRCUIT:?absolute path to public compiled research circuit}"
: "${CC_SYNTHETIC_INPUT:?absolute path to generated synthetic-only TOML}"
: "${CC_MPC_WORK:?absolute path to owner-only disposable scratch directory}"
cc_repo="$(git rev-parse --show-toplevel)"
cc_work="$(realpath "$CC_MPC_WORK")"
cc_memory_limit_kib="${CC_CO_NOIR_VIRTUAL_MEMORY_KIB:-4194304}"
cc_phase_timeout_seconds="${CC_CO_NOIR_PHASE_TIMEOUT_SECONDS:-900}"
cc_relation="${CC_INVENTORY_RELATION:-indivisible-star-v1}"
case "$cc_relation" in indivisible-star-v1|partial-star-policy-v2|partial-cycle-private-records-v1|partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1|partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1) ;; *) printf 'Unsupported collaborative research relation\n' >&2; exit 1;; esac
case "$cc_work/" in "$cc_repo/"*) printf 'Scratch must be outside the repository\n' >&2; exit 1;; esac
[ "$(stat -c '%a' "$cc_work")" = 700 ] || { printf 'Scratch must be owner-only\n' >&2; exit 1; }

# Create the allow-listed diagnostics file before validating the remaining
# inputs so even a local preflight failure can be summarized without raw logs.
for cc_dir in configs inputs output public; do
  [ ! -e "$cc_work/$cc_dir" ] || { printf 'Refusing to overwrite existing experiment output\n' >&2; exit 1; }
done
mkdir "$cc_work/configs" "$cc_work/inputs" "$cc_work/output" "$cc_work/public"
printf 'phase\tparty\texit_code\tcategory\n' > "$cc_work/public/diagnostics.tsv"
printf 'phase\tparty\telapsed_seconds\tmax_rss_kib\n' > "$cc_work/public/performance.tsv"
printf 'phase\tinterface\treceive_bytes\ttransmit_bytes\n' > "$cc_work/public/communication.tsv"
cc_current_phase=preflight
cc_current_party=runner
cc_failure_recorded=0
cc_record_unhandled_failure() {
  local cc_status="$1"
  if [ "$cc_failure_recorded" -eq 0 ]; then
    printf '%s\t%s\t%s\tunclassified\n' "$cc_current_phase" "$cc_current_party" "$cc_status" >> "$cc_work/public/diagnostics.tsv"
    cc_failure_recorded=1
  fi
}
trap 'cc_status=$?; if [ "$cc_status" -ne 0 ]; then cc_record_unhandled_failure "$cc_status"; fi' ERR

if ! [[ "$cc_memory_limit_kib" =~ ^[0-9]+$ ]] || [ "$cc_memory_limit_kib" -lt 2097152 ] || [ "$cc_memory_limit_kib" -gt 4194304 ]; then
  printf 'Per-process virtual memory limit must be between 2 and 4 GiB\n' >&2
  cc_record_unhandled_failure 1
  exit 1
fi
if ! [[ "$cc_phase_timeout_seconds" =~ ^[0-9]+$ ]] || [ "$cc_phase_timeout_seconds" -lt 60 ] || [ "$cc_phase_timeout_seconds" -gt 1800 ]; then
  printf 'Per-phase timeout must be between 60 and 1800 seconds\n' >&2
  cc_record_unhandled_failure 1
  exit 1
fi

[[ "$CC_SYNTHETIC_INPUT" = "$cc_work/synthetic-input.toml" ]] || { printf 'Synthetic input must be inside disposable scratch\n' >&2; cc_record_unhandled_failure 1; exit 1; }
for cc_file in "$CC_CO_NOIR_BIN" "$CC_CIRCUIT" "$CC_SYNTHETIC_INPUT"; do
  [[ "$cc_file" = /* ]] && [ -f "$cc_file" ] || { printf 'Required absolute input is missing\n' >&2; cc_record_unhandled_failure 1; exit 1; }
done
[ "$(stat -c '%a' "$CC_SYNTHETIC_INPUT")" = 600 ] || { printf 'Synthetic input must be owner-only\n' >&2; cc_record_unhandled_failure 1; exit 1; }
[ ! -L "$CC_SYNTHETIC_INPUT" ] || { printf 'Synthetic input must not be a symlink\n' >&2; cc_record_unhandled_failure 1; exit 1; }
test "$(git -C "$CC_CO_NOIR_UPSTREAM" rev-parse HEAD)" = f761f0d8bff8b9f66cc4711c802f293de5ed67e7
test "$(realpath "$CC_CO_NOIR_BIN")" = "$(realpath "$CC_CO_NOIR_UPSTREAM/target/release/co-noir")"
cc_g1="$CC_CO_NOIR_UPSTREAM/co-noir/co-noir-common/src/crs/bn254_g1.dat"
cc_g2="$CC_CO_NOIR_UPSTREAM/co-noir/co-noir-common/src/crs/bn254_g2.dat"
cc_data="$CC_CO_NOIR_UPSTREAM/co-noir/co-noir/examples/data"
[ "$(sha256sum "$cc_g1" | cut -d' ' -f1)" = a4c09243519a07823c7ca992441fb925c158f87e3d19a0ff57a2c3c788963cec ]
[ "$(sha256sum "$cc_g2" | cut -d' ' -f1)" = 01797bfc4de5a96f0e516a9ea4537d18786dc30cb991aca4274c95822b69c32f ]
printf 'Public experiment binary, circuit and CRS hashes:\n'
sha256sum "$CC_CO_NOIR_BIN" "$CC_CIRCUIT" "$cc_g1" "$cc_g2"
uname -srm
printf 'CPU count: '; nproc
awk -F: '/model name/ {sub(/^ +/, "", $2); print "CPU model: " $2; exit}' /proc/cpuinfo
awk '/MemTotal:/ {print "Host memory KiB: " $2; exit}' /proc/meminfo
printf 'Per-process virtual memory limit: %s KiB; per-phase timeout: %s seconds\n' "$cc_memory_limit_kib" "$cc_phase_timeout_seconds"
# Delete only disposable synthetic plaintext, shares and logs from this run.
trap 'rm -f -- "$CC_SYNTHETIC_INPUT" "$cc_work"/inputs/*.toml "$cc_work"/output/*.shared "$cc_work"/output/*.log' EXIT
python3 "$cc_repo/experiments/co-noir-inventory/make_configs.py" "$cc_data" "$cc_work/configs"
cd "$cc_work"
cc_current_phase=preflight
python3 "$cc_repo/experiments/co-noir-inventory/expected_public.py" "$CC_SYNTHETIC_INPUT" public/expected-public-input "$cc_relation"
cc_diagnose() {
  if grep -qiE 'out of memory|memory allocation|cannot allocate memory' "$1"; then printf 'memory_allocation'
  elif grep -qiE 'unsupported|not implemented' "$1"; then printf 'unsupported_operation'
  elif grep -qiE 'certificate|handshake|connection refused|connection reset|tls|transport' "$1"; then printf 'mpc_transport'
  elif grep -qiE 'panicked|panic at|thread .*panic' "$1"; then printf 'prover_panic'
  elif grep -qiE 'no such file|cannot find.*file' "$1"; then printf 'missing_file'
  elif grep -qiE 'command not found|executable file not found' "$1"; then printf 'command_missing'
  elif grep -qiE 'permission denied|operation not permitted' "$1"; then printf 'permission_denied'
  elif grep -qiE 'could not execute|failed to spawn|failed to launch' "$1"; then printf 'process_launcher_failure'
  elif grep -qiE 'parse error|deserializ|invalid input format' "$1"; then printf 'input_parsing'
  else printf 'unclassified'; fi
}
cc_record_failure() {
  local cc_phase_name="$1" cc_party="$2" cc_status="$3" cc_log="$4" cc_category
  if [ "$cc_status" -eq 124 ]; then cc_category=phase_timeout; else cc_category="$(cc_diagnose "$cc_log")"; fi
  printf '%s process %s exited %s\nDiagnostic category: %s; private process log discarded\n' "$cc_phase_name" "$cc_party" "$cc_status" "$cc_category" >&2
  printf '%s\t%s\t%s\t%s\n' "$cc_phase_name" "$cc_party" "$cc_status" "$cc_category" >> public/diagnostics.tsv
  cc_failure_recorded=1
}
cc_merge="${CC_CO_NOIR_MERGE_INPUTS:-0}"
if [ "$cc_merge" = 1 ]; then
  cc_current_phase=merge
  cc_current_party=runner
  python3 "$cc_repo/experiments/co-noir-inventory/partition_synthetic.py" "$CC_SYNTHETIC_INPUT" inputs "$cc_relation"
  for cc_group in public-and-amounts policies openings-and-selection; do
    if ! "$CC_CO_NOIR_BIN" split-input --circuit "$CC_CIRCUIT" --input "inputs/$cc_group.toml" --protocol REP3 --out-dir output > "output/split-$cc_group.log" 2>&1; then
      printf 'Synthetic input group splitting failed\n' >&2; cc_record_failure split "$cc_group" 1 "output/split-$cc_group.log"; exit 1
    fi
  done
  for cc_id in 0 1 2; do
    if ! "$CC_CO_NOIR_BIN" merge-input-shares --circuit "$CC_CIRCUIT" --protocol REP3 --inputs "output/public-and-amounts.toml.$cc_id.shared" --inputs "output/policies.toml.$cc_id.shared" --inputs "output/openings-and-selection.toml.$cc_id.shared" --out "output/merged.$cc_id.shared" > "output/merge-$cc_id.log" 2>&1; then
      printf 'Synthetic input group merging failed\n' >&2; cc_record_failure merge "$cc_id" 1 "output/merge-$cc_id.log"; exit 1
    fi
  done
  if "$CC_CO_NOIR_BIN" merge-input-shares --circuit "$CC_CIRCUIT" --protocol REP3 --inputs output/policies.toml.0.shared --inputs output/policies.toml.0.shared --out output/duplicate.shared > output/duplicate.log 2>&1; then
    printf 'Duplicate private input unexpectedly merged\n' >&2
    cc_record_failure merge runner 1 output/duplicate.log
    exit 1
  fi
  cc_share_prefix=output/merged
  printf 'Synthetic top-level input groups merged; duplicate private input rejected.\n'
elif [ "$cc_merge" = 0 ]; then
  cc_current_phase=split
  cc_current_party=runner
  if ! "$CC_CO_NOIR_BIN" split-input --circuit "$CC_CIRCUIT" --input "$CC_SYNTHETIC_INPUT" --protocol REP3 --out-dir output > output/split.log 2>&1; then
    printf 'Synthetic input splitting failed\n' >&2; cc_record_failure split all 1 output/split.log; exit 1
  fi
  cc_share_prefix="output/$(basename "$CC_SYNTHETIC_INPUT")"
else
  printf 'CC_CO_NOIR_MERGE_INPUTS must be 0 or 1\n' >&2; exit 1
fi
cc_phase() {
  local cc_name="$1" cc_id cc_pid cc_failed=0 cc_status
  local cc_rx_before cc_tx_before cc_rx_after cc_tx_after
  local -a cc_pids=()
  if ! read -r cc_rx_before cc_tx_before < <(awk -F: '$1 ~ /^[[:space:]]*lo[[:space:]]*$/ { sub(/^[[:space:]]+/, "", $2); split($2, fields, /[[:space:]]+/); print fields[1], fields[9]; found=1 } END { if (!found) exit 1 }' /proc/net/dev); then
    printf 'Unable to read loopback counters before phase\n' >&2
    cc_record_failure "$cc_name" runner 1 /dev/null
    return 1
  fi
  for cc_id in 0 1 2; do
    if [ "$cc_name" = witness ]; then
      (ulimit -v "$cc_memory_limit_kib"; RAYON_NUM_THREADS=1 python3 "$cc_repo/experiments/co-noir-inventory/timed_process.py" --timeout-seconds "$cc_phase_timeout_seconds" --stats-file "output/time-$cc_name-$cc_id" -- "$CC_CO_NOIR_BIN" generate-witness --input "$cc_share_prefix.$cc_id.shared" --circuit "$CC_CIRCUIT" --protocol REP3 --config "configs/party$cc_id.toml" --out "output/inventory.$cc_id.shared" > "output/$cc_name-$cc_id.log" 2>&1) &
    else
      local -a cc_extra=(); if [ "$cc_id" -eq 0 ]; then cc_extra+=(--public-input public/public-input); fi
      (ulimit -v "$cc_memory_limit_kib"; RAYON_NUM_THREADS=1 python3 "$cc_repo/experiments/co-noir-inventory/timed_process.py" --timeout-seconds "$cc_phase_timeout_seconds" --stats-file "output/time-$cc_name-$cc_id" -- "$CC_CO_NOIR_BIN" build-and-generate-proof --witness "output/inventory.$cc_id.shared" --circuit "$CC_CIRCUIT" --crs "$cc_g1" --protocol REP3 --hasher keccak --config "configs/party$cc_id.toml" --out "output/proof.$cc_id" --vk public/verification-key "${cc_extra[@]}" > "output/$cc_name-$cc_id.log" 2>&1) &
    fi
    cc_pids+=("$!")
  done
  for cc_id in 0 1 2; do
    cc_pid="${cc_pids[$cc_id]}"
    cc_status=0; wait "$cc_pid" || cc_status=$?
    if [ "$cc_status" -ne 0 ]; then
      cc_record_failure "$cc_name" "$cc_id" "$cc_status" "output/$cc_name-$cc_id.log"
      cc_failed=1
    fi
  done
  printf '%s phase elapsed-seconds and max-RSS-KiB by process:\n' "$cc_name"
  for cc_id in 0 1 2; do
    cc_stats="output/time-$cc_name-$cc_id"
    if [ -f "$cc_stats" ]; then
      read -r cc_elapsed cc_rss < "$cc_stats"
      if ! [[ "$cc_elapsed" =~ ^[0-9]+\.[0-9]{2}$ && "$cc_rss" =~ ^[0-9]+$ ]]; then
        printf 'Malformed sanitized process metric\n' >&2
        cc_record_failure "$cc_name" "$cc_id" 1 /dev/null
        cc_failed=1
      else
        printf '%s\t%s\t%s\t%s\n' "$cc_name" "$cc_id" "$cc_elapsed" "$cc_rss" >> public/performance.tsv
      fi
      cat "$cc_stats"
    fi
  done
  if read -r cc_rx_after cc_tx_after < <(awk -F: '$1 ~ /^[[:space:]]*lo[[:space:]]*$/ { sub(/^[[:space:]]+/, "", $2); split($2, fields, /[[:space:]]+/); print fields[1], fields[9]; found=1 } END { if (!found) exit 1 }' /proc/net/dev) \
      && [[ "$cc_rx_before" =~ ^[0-9]+$ && "$cc_tx_before" =~ ^[0-9]+$ && "$cc_rx_after" =~ ^[0-9]+$ && "$cc_tx_after" =~ ^[0-9]+$ ]] \
      && (( cc_rx_after >= cc_rx_before && cc_tx_after >= cc_tx_before )); then
    printf '%s\tlo\t%s\t%s\n' "$cc_name" "$((cc_rx_after - cc_rx_before))" "$((cc_tx_after - cc_tx_before))" >> public/communication.tsv
  else
    printf 'Unable to calculate loopback counter delta\n' >&2
    cc_record_failure "$cc_name" runner 1 /dev/null
    cc_failed=1
  fi
  [ "$cc_failed" -eq 0 ] || return 1
}
cc_current_phase=witness
cc_current_party=runner
cc_phase witness
cc_current_phase=prove
cc_current_party=runner
"$CC_CO_NOIR_BIN" create-vk --circuit "$CC_CIRCUIT" --crs "$cc_g1" --hasher keccak --vk public/verification-key
cc_phase prove
cmp -s output/proof.0 output/proof.1 && cmp -s output/proof.0 output/proof.2
cmp -s public/public-input public/expected-public-input || { printf 'Proof public fields do not match the synthetic inventory statement\n' >&2; cc_record_failure prove runner 1 /dev/null; exit 1; }
cp output/proof.0 public/proof
"$CC_CO_NOIR_BIN" verify --proof public/proof --public-input public/public-input --vk public/verification-key --hasher keccak --crs "$cc_g2"
python3 - <<'PY'
from pathlib import Path
p=bytearray(Path('public/public-input').read_bytes()); p[-1]^=1; Path('output/altered-public-input').write_bytes(p)
PY
if "$CC_CO_NOIR_BIN" verify --proof public/proof --public-input output/altered-public-input --vk public/verification-key --hasher keccak --crs "$cc_g2" > output/invalid-proof-check.log 2>&1; then
  printf 'Altered public input unexpectedly accepted\n' >&2
  cc_record_failure prove runner 1 output/invalid-proof-check.log
  exit 1
fi
printf 'Same-host synthetic distributed witness and proof verified; altered public input rejected. This is not operator-private deployment.\n'
sha256sum public/proof public/public-input public/verification-key
