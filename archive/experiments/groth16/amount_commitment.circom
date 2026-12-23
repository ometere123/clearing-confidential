// SPDX-License-Identifier: GPL-3.0-or-later
pragma circom 2.2.0;

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";

// Research experiment only. `commitment` and `cap` are public; `amount` and
// `blinding` stay in the witness. This proves a 64-bit amount opens a Poseidon
// commitment and does not exceed the public cap. It does not prove a clearing
// solution, authorization, or settlement statement.
template ConfidentialAmount() {
    signal input amount;
    signal input blinding;
    signal input cap;
    signal output commitment;

    component amountBits = Num2Bits(64);
    amountBits.in <== amount;

    component capBits = Num2Bits(64);
    capBits.in <== cap;

    component withinCap = LessEqThan(64);
    withinCap.in[0] <== amount;
    withinCap.in[1] <== cap;
    withinCap.out === 1;

    component hash = Poseidon(2);
    hash.inputs[0] <== amount;
    hash.inputs[1] <== blinding;
    commitment <== hash.out;
}

component main {public [cap]} = ConfidentialAmount();
