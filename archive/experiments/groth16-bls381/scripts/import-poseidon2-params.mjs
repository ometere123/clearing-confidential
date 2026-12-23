#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EXPECTED_COMMIT = "055bde3f4782731ba5f5ce5888a440a94327eaf3";
const EXPECTED_BLOB = "67ccd0a96278a6c64677fd77f4c0fbe76bb7ca82";
const EXPECTED_SOURCE_SHA256 = "648d7fbc7be21aac9fae3e30e79f547081daefbe1cd93930713ee31ea90adfcb";
const FIELD = BigInt("0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001");
const outputPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../parameters/poseidon2-bls381-width3.json");
const sourcePath = process.argv[2];
if (!sourcePath) throw new Error("Pass the pinned poseidon2_instance_bls12.rs file path as the only argument.");

const source = readFileSync(sourcePath);
const text = source.toString("utf8");
const sha256 = createHash("sha256").update(source).digest("hex");
const gitBlob = createHash("sha1").update(`blob ${source.length}\0`).update(source).digest("hex");
if (sha256 !== EXPECTED_SOURCE_SHA256 || gitBlob !== EXPECTED_BLOB) {
  throw new Error(`Source mismatch; expected commit ${EXPECTED_COMMIT}, blob ${EXPECTED_BLOB}, SHA-256 ${EXPECTED_SOURCE_SHA256}.`);
}

function exactHexValues(name) {
  const start = text.indexOf(`pub static ref ${name}:`);
  const end = start < 0 ? -1 : text.indexOf("\n    ];", start);
  if (start < 0 || end < 0) throw new Error(`Could not find the pinned ${name} source array.`);
  const block = text.slice(start, end);
  const values = [...block.matchAll(/from_hex\("0x([0-9a-f]+)"\)/g)].map((item) => BigInt(`0x${item[1]}`));
  if (values.some((value) => value < 0n || value >= FIELD)) throw new Error(`${name} contains a noncanonical BLS12-381 Fr element.`);
  return values;
}

const internalFlat = exactHexValues("MAT_INTERNAL3");
const roundConstantsFlat = exactHexValues("RC3");
if (internalFlat.length !== 9 || roundConstantsFlat.length !== 64 * 3) throw new Error("Pinned BLS12-381 width-3 parameter dimensions changed.");
const matrix = Array.from({ length: 3 }, (_, row) => internalFlat.slice(row * 3, row * 3 + 3));
if (JSON.stringify(matrix.map((row) => row.map(Number))) !== JSON.stringify([[2, 1, 1], [1, 2, 1], [1, 1, 3]])) {
  throw new Error("Pinned BLS12-381 width-3 internal matrix changed.");
}
const roundConstants = Array.from({ length: 64 }, (_, row) => roundConstantsFlat.slice(row * 3, row * 3 + 3).map(String));
const parameters = {
  scheme: "Poseidon2",
  field: "BLS12-381 scalar field Fr",
  width: 3,
  sbox_degree: 5,
  full_rounds: 8,
  partial_rounds: 56,
  external_matrix: [[2, 1, 1], [1, 2, 1], [1, 1, 2]],
  internal_matrix_diagonal_minus_one: matrix.map((row, index) => Number(row[index] - 1n)),
  round_constants_encoding: "canonical decimal strings extracted exactly from the pinned Rust source; never parse through IEEE-754 Number",
  round_constants: roundConstants,
  source: {
    repository: "https://github.com/HorizenLabs/poseidon2",
    commit: EXPECTED_COMMIT,
    path: "plain_implementations/src/poseidon2/poseidon2_instance_bls12.rs",
    git_blob: EXPECTED_BLOB,
    source_sha256: EXPECTED_SOURCE_SHA256,
    licenses: ["MIT", "Apache-2.0"],
  },
  internal_matrix: matrix.map((row) => row.map(Number)),
};
writeFileSync(outputPath, `${JSON.stringify(parameters, null, 2)}\n`);
process.stdout.write(`Imported exact Poseidon2 BLS12-381 width-3 parameters from pinned source to ${outputPath}.\n`);
