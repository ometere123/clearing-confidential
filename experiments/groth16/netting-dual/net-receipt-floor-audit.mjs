#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

process.umask(0o077);
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const toolRoot = path.resolve(moduleDir, "..");
const circom = path.join(toolRoot, "node_modules/.bin/circom2");
const snarkjs = path.join(toolRoot, "node_modules/.bin/snarkjs");
const toolchain = JSON.parse(readFileSync(path.join(moduleDir, "toolchain.json"), "utf8"));
const { buildPoseidon } = await import(path.join(toolRoot, "node_modules/circomlibjs/build/main.cjs"));
const poseidon = await buildPoseidon();
const tempDir = mkdtempSync(path.join(os.tmpdir(), "cc-net-receipt-floor-audit-"));

function resolveProfile(name, ancestry = new Set()) {
  const definition = toolchain.profiles[name];
  if (!definition) throw new Error(`Unknown profile ${name}`);
  if (ancestry.has(name)) throw new Error(`Profile inheritance cycle at ${name}`);
  if (!definition.extends) return { ...definition };
  return { ...resolveProfile(definition.extends, new Set([...ancestry, name])), ...definition };
}

function run(executable, args, { expectedFailure = false } = {}) {
  const result = spawnSync(executable, args, { cwd: path.resolve(moduleDir, "../../.."), encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (expectedFailure && result.status !== 0) return;
  if (result.status !== 0) throw new Error(`${path.basename(executable)} failed (${result.status}): ${result.stderr || result.stdout}`);
  if (expectedFailure) throw new Error(`${path.basename(executable)} accepted the gross-credit counterexample`);
  return result.stdout;
}

function sha256(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function poseidonDecimal(values) {
  return poseidon.F.toObject(poseidon(values.map((value) => BigInt(value)))).toString();
}
function bindCommitments(input) {
  input.inventory_commitment = poseidonDecimal([input.domain_tag, input.inventory_salt, ...input.amount]);
  input.policy_commitment = poseidonDecimal([
    input.domain_tag,
    input.policy_salt,
    ...input.balance.flatMap((balance, index) => [balance, input.reserve[index], input.spend_cap[index], input.min_receipt[index]]),
  ]);
  return input;
}

try {
  for (const dependency of [circom, snarkjs, path.join(toolRoot, "node_modules/circomlib")]) {
    if (!existsSync(dependency)) throw new Error(`Missing pinned dependency ${dependency}`);
  }
  const compiled = new Map();
  for (const name of ["four-cycle-net-outputs-v1", "four-cycle-net-outputs-net-floor-v2"]) {
    const profile = resolveProfile(name);
    const source = path.join(moduleDir, profile.source);
    const profileDir = path.join(tempDir, name);
    const sourceHash = sha256(readFileSync(source));
    if (sourceHash !== profile.source_sha256) throw new Error(`${name} source hash drift`);
    mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    run(circom, [source, "--r1cs", "--wasm", "--sym", "--inspect", "-l", path.join(toolRoot, "node_modules"), "-o", profileDir]);
    const circuitName = path.basename(profile.source, ".circom");
    const r1cs = path.join(profileDir, `${circuitName}.r1cs`);
    const wasm = path.join(profileDir, `${circuitName}_js`, `${circuitName}.wasm`);
    const r1csHash = sha256(readFileSync(r1cs));
    if (r1csHash !== profile.r1cs_sha256) throw new Error(`${name} R1CS hash drift`);
    const info = run(snarkjs, ["r1cs", "info", r1cs]);
    const constraints = Number(info.match(/# of Constraints: (\d+)/)?.[1]);
    const wires = Number(info.match(/# of Wires: (\d+)/)?.[1]);
    const publicInputs = Number(info.match(/# of Public Inputs: (\d+)/)?.[1]);
    const privateInputs = Number(info.match(/# of Private Inputs: (\d+)/)?.[1]);
    if (constraints !== profile.constraints || wires !== profile.wires || publicInputs !== profile.public_inputs || privateInputs !== profile.private_inputs) {
      throw new Error(`${name} compiled shape differs from its pins`);
    }
    compiled.set(name, { profile, r1cs, wasm });
  }

  const input = structuredClone(compiled.get("four-cycle-net-outputs-v1").profile.input);
  const [d0, d1, d2, d3] = input.discharge.map(BigInt);
  [d0 + d3 - d2, d1 - d0 - d3, d2 - d1].forEach((net, index) => {
    input[`output_net_${index}`] = (net + 16n).toString();
  });
  bindCommitments(input);

  const grossCreditCounterexample = bindCommitments({
    ...input,
    min_receipt: ["1", "0", "0"],
    debit: ["4", input.debit[1], input.debit[2]],
    credit: ["1", input.credit[1], input.credit[2]],
    output_cash: "4",
  });
  const counterexamplePath = path.join(tempDir, "gross-credit-counterexample.json");
  writeFileSync(counterexamplePath, JSON.stringify(grossCreditCounterexample), { mode: 0o600 });
  const old = compiled.get("four-cycle-net-outputs-v1");
  const oldCounterexampleWtns = path.join(tempDir, "v1-counterexample.wtns");
  run(snarkjs, ["wtns", "calculate", old.wasm, counterexamplePath, oldCounterexampleWtns]);
  run(snarkjs, ["wtns", "check", old.r1cs, oldCounterexampleWtns]);

  const corrected = compiled.get("four-cycle-net-outputs-net-floor-v2");
  const newCounterexampleWtns = path.join(tempDir, "v2-counterexample.wtns");
  run(snarkjs, ["wtns", "calculate", corrected.wasm, counterexamplePath, newCounterexampleWtns], { expectedFailure: true });

  const validNetReceiptFloor = bindCommitments({ ...input, min_receipt: ["0", "2", "1"] });
  const validFloorPath = path.join(tempDir, "valid-net-receipt-floor.json");
  const validFloorWtns = path.join(tempDir, "valid-net-receipt-floor.wtns");
  writeFileSync(validFloorPath, JSON.stringify(validNetReceiptFloor), { mode: 0o600 });
  run(snarkjs, ["wtns", "calculate", corrected.wasm, validFloorPath, validFloorWtns]);
  run(snarkjs, ["wtns", "check", corrected.r1cs, validFloorWtns]);

  process.stdout.write(`${JSON.stringify({
    status: "net_receipt_floor_semantics_regression_passed",
    v1_source_sha256: old.profile.source_sha256,
    v1_r1cs_sha256: old.profile.r1cs_sha256,
    v2_source_sha256: corrected.profile.source_sha256,
    v2_r1cs_sha256: corrected.profile.r1cs_sha256,
    historical_v1_gross_credit_counterexample_reproduced: true,
    v2_rejects_gross_credit_for_net_payer: true,
    v2_accepts_valid_net_receipt_floor_witness: true,
    financial_values_and_witnesses_written_only_to_owner_only_temp_and_removed: true,
  }, null, 2)}\n`);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
