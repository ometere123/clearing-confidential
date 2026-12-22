#!/usr/bin/env node
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// This fixed, synthetic CI vector matches the shared TypeScript/Rust codec
// test. Its openings are disposable test data and are never added to fixtures.
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(moduleDir, "../../..");
const profile = "four-cycle-inventory-output-v1";
const domain = BigInt("0x2d2d2ebbdcf366e8470d2bc3beb7f1c312d597a7f8f882d8fa3bf2afc941078f");
const modulus = BigInt("0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001");
const recordIds = [1, 2, 3, 4].map((id) => id.toString(16).padStart(64, "0"));
const witness = {
  domain_tag: domain.toString(),
  record_id_scalar: [],
  obligation_salt: ["891101", "891102", "891103", "891104"],
  policy_salt: ["774411", "774412", "774413"],
  amount: ["4", "3", "2", "1"],
  discharge: ["4", "3", "2", "1"],
  balance: ["10", "10", "10"],
  reserve: ["0", "0", "0"],
  spend_cap: ["4", "4", "4"],
  min_receipt: ["0", "0", "0"],
  debit: ["3", "0", "0"],
  credit: ["0", "2", "1"],
  potential: ["2", "1", "1", "1"],
  output_weighted: "19",
  output_total: "10",
  output_cash: "3",
};

function toBe32(value) {
  let remaining = BigInt(value);
  const result = Buffer.alloc(32);
  for (let index = 31; index >= 0; index--) {
    result[index] = Number(remaining & 255n);
    remaining >>= 8n;
  }
  if (remaining !== 0n) throw new RangeError("test field does not fit in 32 bytes");
  return result;
}

function hashToScalar(label, context) {
  let digest = createHash("sha256").update(label).update(context).digest();
  if (BigInt(`0x${digest.toString("hex")}`) < modulus) return BigInt(`0x${digest.toString("hex")}`);
  for (let counter = 1; counter <= 32; counter++) {
    const suffix = Buffer.alloc(4);
    suffix.writeUInt32BE(counter);
    digest = createHash("sha256").update(Buffer.concat([Buffer.from("CC-BN254-FR-RETRY-V1"), digest, suffix])).digest();
    const value = BigInt(`0x${digest.toString("hex")}`);
    if (value < modulus) return value;
  }
  throw new Error("test scalar rejection sampling exhausted");
}

const recordScalars = recordIds.map((id) => hashToScalar(
  "CC-BOUNDED-OUTPUT-RECORD-ID-V1",
  Buffer.concat([toBe32(domain), Buffer.from(id, "hex")]),
));
witness.record_id_scalar = recordScalars.map(String);

const { buildPoseidon } = await import(path.join(repo, "experiments/groth16/node_modules/circomlibjs/build/main.cjs"));
const poseidon = await buildPoseidon();
const poseidonDecimal = (values) => poseidon.F.toObject(poseidon(values.map(BigInt))).toString();
const expectedPublicCommitments = {
  obligation_commitment: witness.amount.map((amount, index) => poseidonDecimal([
    domain, recordScalars[index], BigInt(index), BigInt(amount), BigInt(witness.obligation_salt[index]),
  ])),
  policy_commitment: witness.balance.map((balance, index) => poseidonDecimal([
    domain, BigInt(index), BigInt(balance), BigInt(witness.reserve[index]), BigInt(witness.spend_cap[index]),
    BigInt(witness.min_receipt[index]), BigInt(witness.policy_salt[index]),
  ])),
};

const tempDir = mkdtempSync(path.join(os.tmpdir(), "cc-bounded-context-ci-"));
try {
  const inputFile = path.join(tempDir, "private-witness.json");
  writeFileSync(inputFile, JSON.stringify({ witness, expected_public_commitments: expectedPublicCommitments, record_id_hex: recordIds }), { flag: "wx", mode: 0o600 });
  const child = spawnSync(process.execPath, [path.join(moduleDir, "build-prove.mjs"), profile], {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, CC_NETTING_DUAL_PRIVATE_INPUT_FILE: inputFile },
  });
  if (child.stdout) process.stdout.write(child.stdout);
  if (child.stderr) process.stderr.write(child.stderr);
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
