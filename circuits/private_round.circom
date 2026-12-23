pragma circom 2.2.3;

include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/poseidon.circom";

// Three-party private clearing. Party i owes party i+1 (mod 3) in slot i.
//
// Every bound below follows from MAX, the largest amount:
//   AMOUNT_BITS  smallest n with MAX < 2^n
//   K = 3*MAX+1  more than any possible cash movement, so clearing one more
//                unit always beats moving less cash (weights are all 1)
//   POT_BITS     potentials are shortest distances over at most 3 arcs of cost
//                at most K, shifted to start at 0, so they lie in 0..3K
// The proof carries those potentials as an optimality certificate: no arc with
// spare room in the residual network has negative reduced cost.

function bitsFor(max) {
    var n = 0;
    while ((1 << n) <= max) { n++; }
    return n;
}

// Reduced-cost check for one arc with lower <= flow <= capacity < 2^BITS.
template ResidualArc(BITS, POT_BITS, COST) {
    signal input flow;
    signal input lower;
    signal input capacity;
    signal input tail;
    signal input head;

    signal lowerOk <== LessEqThan(BITS)([lower, flow]);
    signal upperOk <== LessEqThan(BITS)([flow, capacity]);
    lowerOk === 1;
    upperOk === 1;

    // Both sides stay non-negative and below 2^(POT_BITS+1).
    var plus = COST > 0 ? COST : 0;
    var minus = COST < 0 ? -COST : 0;
    signal forwardOpen <== LessThan(BITS)([flow, capacity]);
    signal forwardFits <== LessEqThan(POT_BITS + 1)([head + minus, tail + plus]);
    forwardOpen * (1 - forwardFits) === 0;
    signal reverseOpen <== LessThan(BITS)([lower, flow]);
    signal reverseFits <== LessEqThan(POT_BITS + 1)([tail + plus, head + minus]);
    reverseOpen * (1 - reverseFits) === 0;
}

template InRange(BITS) {
    signal input in;
    component bits = Num2Bits(BITS);
    bits.in <== in;
}

template AtMost(BITS, MAX) {
    signal input in;
    InRange(BITS)(in);
    signal ok <== LessEqThan(BITS)([in, MAX]);
    ok === 1;
}

// One debt: 0 < owed <= MAX, 0 <= cleared <= owed, and both commitments open.
template Debt(BITS, MAX, SLOT) {
    signal input domain;
    signal input record_id;
    signal input debt_commitment;
    signal input residual_commitment;
    signal input owed;
    signal input owed_salt;
    signal input cleared;
    signal input residual_salt;

    AtMost(BITS, MAX)(owed);
    signal isZero <== IsZero()(owed);
    isZero === 0;
    InRange(BITS)(cleared);
    signal residual <== owed - cleared;
    InRange(BITS)(residual);

    signal debtHash <== Poseidon(6)([1, domain, record_id, SLOT, owed, owed_salt]);
    debtHash === debt_commitment;
    signal residualHash <== Poseidon(6)([2, domain, record_id, SLOT, residual, residual_salt]);
    residualHash === residual_commitment;
    // A fresh salt: reusing the debt's salt is refused.
    signal sameSalt <== IsEqual()([owed_salt, residual_salt]);
    sameSalt === 0;
}

// One party's limits. debit_capacity = min(spend_cap, balance - reserve), or 0
// for a party with a minimum receipt: it must receive, so it cannot pay.
template Policy(BITS, BALANCE_BITS, MAX, PARTY) {
    signal input domain;
    signal input commitment;
    signal input balance;
    signal input reserve;
    signal input spend_cap;
    signal input min_receipt;
    signal input salt;
    signal output debit_capacity;

    InRange(BALANCE_BITS)(balance);
    InRange(BALANCE_BITS)(reserve);
    AtMost(BITS, MAX)(spend_cap);
    AtMost(BITS, MAX)(min_receipt);
    signal available <== balance - reserve;
    InRange(BALANCE_BITS)(available);

    signal hash <== Poseidon(8)([3, domain, PARTY, balance, reserve, spend_cap, min_receipt, salt]);
    hash === commitment;

    signal capFits <== LessEqThan(BALANCE_BITS)([spend_cap, available]);
    signal spendable <== available + capFits * (spend_cap - available);
    signal mayPay <== IsZero()(min_receipt);
    debit_capacity <== mayPay * spendable;
}

template PrivateRound(MAX) {
    var AMOUNT_BITS = bitsFor(MAX);
    var OFFSET = 1 << AMOUNT_BITS;
    var K = 3 * MAX + 1;
    var POT_BITS = bitsFor(3 * K);
    var BALANCE_BITS = AMOUNT_BITS + 10;

    // Public, in this order (spec/INTERFACE.md).
    signal input domain;
    signal input record_id[3];
    signal input debt_commitment[3];
    signal input policy_commitment[3];
    signal input residual_commitment[3];
    signal input net[3];

    // Private.
    signal input owed[3];
    signal input owed_salt[3];
    signal input cleared[3];
    signal input residual_salt[3];
    signal input balance[3];
    signal input reserve[3];
    signal input spend_cap[3];
    signal input min_receipt[3];
    signal input policy_salt[3];
    signal input debit[3];
    signal input credit[3];
    signal input potential[4];

    signal debitCapacity[3];
    for (var i = 0; i < 3; i++) {
        Debt(AMOUNT_BITS, MAX, i)(domain, record_id[i], debt_commitment[i], residual_commitment[i], owed[i], owed_salt[i], cleared[i], residual_salt[i]);
        debitCapacity[i] <== Policy(AMOUNT_BITS, BALANCE_BITS, MAX, i)(domain, policy_commitment[i], balance[i], reserve[i], spend_cap[i], min_receipt[i], policy_salt[i]);
        InRange(AMOUNT_BITS)(debit[i]);
        InRange(AMOUNT_BITS)(credit[i]);

        // A party either pays or receives, and its cleared debts balance.
        debit[i] * credit[i] === 0;
        cleared[i] + credit[i] === cleared[(i + 2) % 3] + debit[i];
        net[i] === debit[i] - credit[i] + OFFSET;
    }
    for (var n = 0; n < 4; n++) {
        InRange(POT_BITS)(potential[n]);
    }

    // Optimality. Node 3 is the cash pool: paying a unit in costs 1, clearing a
    // unit of debt earns K.
    for (var i = 0; i < 3; i++) {
        ResidualArc(AMOUNT_BITS, POT_BITS, -K)(cleared[i], 0, owed[i], potential[i], potential[(i + 1) % 3]);
        ResidualArc(AMOUNT_BITS, POT_BITS, 1)(debit[i], 0, debitCapacity[i], potential[3], potential[i]);
        ResidualArc(AMOUNT_BITS, POT_BITS, 0)(credit[i], min_receipt[i], owed[(i + 2) % 3], potential[i], potential[3]);
    }
}

component main {public [domain, record_id, debt_commitment, policy_commitment, residual_commitment, net]} = PrivateRound(1000000);
