import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const PARAMS_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "parameters/poseidon2-bls381-width3.json");
export const PARAMETERS = JSON.parse(readFileSync(PARAMS_PATH, "utf8"));
export const BLS12_381_FR = BigInt("0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001");

if (PARAMETERS.scheme !== "Poseidon2" || PARAMETERS.field !== "BLS12-381 scalar field Fr") {
  throw new Error("The BLS12-381 Poseidon2 parameter file has an unexpected field or scheme.");
}
if (PARAMETERS.width !== 3 || PARAMETERS.sbox_degree !== 5 || PARAMETERS.full_rounds !== 8 || PARAMETERS.partial_rounds !== 56) {
  throw new Error("The BLS12-381 Poseidon2 parameter profile changed without a versioned implementation.");
}
if (PARAMETERS.round_constants.length !== 64 || PARAMETERS.round_constants.some((row) => row.length !== 3)) {
  throw new Error("The BLS12-381 Poseidon2 round-constant shape is invalid.");
}
if (PARAMETERS.internal_matrix_diagonal_minus_one.length !== 3) {
  throw new Error("The BLS12-381 Poseidon2 internal matrix has an invalid width.");
}
if (JSON.stringify(PARAMETERS.internal_matrix) !== JSON.stringify([[2, 1, 1], [1, 2, 1], [1, 1, 3]])) {
  throw new Error("The pinned Poseidon2 BLS12-381 width-3 internal matrix changed unexpectedly.");
}

const RC = PARAMETERS.round_constants.map((row) => row.map(BigInt));
const INTERNAL_MATRIX = PARAMETERS.internal_matrix.map((row) => row.map(BigInt));
const mod = (value) => ((value % BLS12_381_FR) + BLS12_381_FR) % BLS12_381_FR;
const canonicalField = (value) => {
  const field = BigInt(value);
  if (field < 0n || field >= BLS12_381_FR) throw new RangeError("Poseidon2 input is not a canonical BLS12-381 scalar.");
  return field;
};
const pow5 = (value) => {
  const square = mod(value * value);
  return mod(square * square * value);
};

function mixExternal(state) {
  const sum = mod(state[0] + state[1] + state[2]);
  return state.map((value) => mod(value + sum));
}

function mixInternal(state) {
  return INTERNAL_MATRIX.map((row) => mod(row[0] * state[0] + row[1] * state[1] + row[2] * state[2]));
}

export function permuteBls381(input) {
  if (!Array.isArray(input) || input.length !== 3) throw new TypeError("Poseidon2 BLS12-381 width-3 state must contain three field elements.");
  let state = mixExternal(input.map(canonicalField));
  for (let round = 0; round < 4; round += 1) {
    state = mixExternal(state.map((value, index) => pow5(mod(value + RC[round][index]))));
  }
  for (let round = 4; round < 60; round += 1) {
    state[0] = pow5(mod(state[0] + RC[round][0]));
    state = mixInternal(state);
  }
  for (let round = 60; round < 64; round += 1) {
    state = mixExternal(state.map((value, index) => pow5(mod(value + RC[round][index]))));
  }
  return state;
}

/**
 * Domain-separated field sponge for the experimental obligation/policy records.
 * The HZ width-3 Poseidon2 instance absorbs two Fr values per permutation.
 * Its fixed length and domain tag are committed before the first block.
 */
export function commitmentHashBls381(inputs, domain) {
  if (!Array.isArray(inputs) || inputs.length < 1) throw new TypeError("A commitment must contain at least one field input.");
  if (!Number.isInteger(domain) || domain < 1 || domain > 255) throw new RangeError("Commitment domain must be a nonzero byte.");
  let state = [BigInt(domain), BigInt(inputs.length), 1n];
  for (let index = 0; index < inputs.length; index += 2) {
    state[1] = mod(state[1] + canonicalField(inputs[index]));
    if (index + 1 < inputs.length) state[2] = mod(state[2] + canonicalField(inputs[index + 1]));
    state = permuteBls381(state);
  }
  return state[0];
}

function circomPow5(name) {
  return `template ${name}() {\n  signal input in;\n  signal output out;\n  signal square;\n  signal fourth;\n  square <== in * in;\n  fourth <== square * square;\n  out <== fourth * in;\n}`;
}

function circomPermutation() {
  const constants = RC.map((row, round) => row.map((value, column) => `  rc[${round}][${column}] = ${value};`).join("\n")).join("\n");
  return `${circomPow5("Poseidon2Bls381Pow5")}\n\ntemplate Poseidon2Bls381Permutation() {
  signal input in[3];
  signal output out[3];
  var rc[64][3];
  ${constants}
  signal state[65][3];
  signal initialSum;
  initialSum <== in[0] + in[1] + in[2];
  state[0][0] <== in[0] + initialSum;
  state[0][1] <== in[1] + initialSum;
  state[0][2] <== in[2] + initialSum;
  component fullBegin[4][3];
  signal fullBeginSum[4];
  for (var r = 0; r < 4; r++) {
    for (var i = 0; i < 3; i++) {
      fullBegin[r][i] = Poseidon2Bls381Pow5();
      fullBegin[r][i].in <== state[r][i] + rc[r][i];
    }
    fullBeginSum[r] <== fullBegin[r][0].out + fullBegin[r][1].out + fullBegin[r][2].out;
    for (var j = 0; j < 3; j++) state[r + 1][j] <== fullBegin[r][j].out + fullBeginSum[r];
  }
  component partial[56];
  signal partialSum[56];
  for (var p = 0; p < 56; p++) {
    partial[p] = Poseidon2Bls381Pow5();
    partial[p].in <== state[p + 4][0] + rc[p + 4][0];
    partialSum[p] <== partial[p].out + state[p + 4][1] + state[p + 4][2];
    state[p + 5][0] <== partial[p].out + partialSum[p];
    state[p + 5][1] <== state[p + 4][1] + partialSum[p];
    state[p + 5][2] <== 2 * state[p + 4][2] + partialSum[p];
  }
  component fullEnd[4][3];
  signal fullEndSum[4];
  for (var q = 0; q < 4; q++) {
    for (var k = 0; k < 3; k++) {
      fullEnd[q][k] = Poseidon2Bls381Pow5();
      fullEnd[q][k].in <== state[q + 60][k] + rc[q + 60][k];
    }
    fullEndSum[q] <== fullEnd[q][0].out + fullEnd[q][1].out + fullEnd[q][2].out;
    for (var m = 0; m < 3; m++) state[q + 61][m] <== fullEnd[q][m].out + fullEndSum[q];
  }
  for (var n = 0; n < 3; n++) out[n] <== state[64][n];
}`;
}

export function renderCircom() {
  return `${circomPermutation()}

template Poseidon2Bls381Commitment(N, DOMAIN) {
  signal input inputs[N];
  signal output out;
  var blocks = (N + 1) \\ 2;
  signal state[blocks + 1][3];
  state[0][0] <== DOMAIN;
  state[0][1] <== N;
  state[0][2] <== 1;
  component permutation[blocks];
  for (var block = 0; block < blocks; block++) {
    permutation[block] = Poseidon2Bls381Permutation();
    permutation[block].in[0] <== state[block][0];
    permutation[block].in[1] <== state[block][1] + inputs[2 * block];
    if (2 * block + 1 < N) {
      permutation[block].in[2] <== state[block][2] + inputs[2 * block + 1];
    } else {
      permutation[block].in[2] <== state[block][2];
    }
    for (var lane = 0; lane < 3; lane++) state[block + 1][lane] <== permutation[block].out[lane];
  }
  out <== state[blocks][0];
}`;
}
