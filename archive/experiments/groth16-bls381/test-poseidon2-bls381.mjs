import assert from "node:assert/strict";
import { commitmentHashBls381, BLS12_381_FR, permuteBls381, PARAMETERS } from "./poseidon2-bls381.mjs";

assert.equal(PARAMETERS.source.commit, "055bde3f4782731ba5f5ce5888a440a94327eaf3");
assert.equal(PARAMETERS.source.git_blob, "67ccd0a96278a6c64677fd77f4c0fbe76bb7ca82");
assert.equal(PARAMETERS.source.source_sha256, "648d7fbc7be21aac9fae3e30e79f547081daefbe1cd93930713ee31ea90adfcb");
assert.equal(PARAMETERS.round_constants.length, 64);
assert(PARAMETERS.round_constants.flat().every((constant) => typeof constant === "string" && BigInt(constant) < BLS12_381_FR));
assert.deepEqual(PARAMETERS.internal_matrix, [[2, 1, 1], [1, 2, 1], [1, 1, 3]]);
assert.deepEqual(PARAMETERS.internal_matrix_diagonal_minus_one, [1, 1, 2]);
assert.match(PARAMETERS.round_constants_encoding, /exactly.*never parse through IEEE-754 Number/);

assert.deepEqual(permuteBls381([0n, 1n, 2n]).map((value) => value.toString(16).padStart(64, "0")), [
  "1b152349b1950b6a8ca75ee4407b6e26ca5cca5650534e56ef3fd45761fbf5f0",
  "4c5793c87d51bdc2c08a32108437dc0000bd0275868f09ebc5f36919af5b3891",
  "1fc8ed171e67902ca49863159fe5ba6325318843d13976143b8125f08b50dc6b",
]);

const obligation = [52225, 1, 13, 100, 17];
const policy = [52225, 100, 0, 100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 19];
assert.equal(
  String(commitmentHashBls381(obligation, 1)),
  "41151871267715688604980822713180671733967169800299613460727110467496623750644",
);
assert.equal(
  String(commitmentHashBls381(policy, 2)),
  "9529659116140414485438798681470052030706964474630579608866508329550263886227",
);
assert.notEqual(commitmentHashBls381(obligation, 1), commitmentHashBls381(obligation, 2));
assert.notEqual(commitmentHashBls381(obligation, 1), commitmentHashBls381([...obligation, 0], 1));
assert.throws(() => commitmentHashBls381([BLS12_381_FR], 1), /canonical BLS12-381 scalar/);
assert.throws(() => permuteBls381([-1n, 0n, 0n]), /canonical BLS12-381 scalar/);

process.stdout.write("BLS12-381 Poseidon2 exact parameters match the pinned upstream test vector; domains, lengths and canonical field checks passed.\n");
