pragma circom 2.1.6;

include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/poseidon.circom";

// Check residual reduced-cost conditions for a bounded arc. Potentials are
// represented as a 16-bit nonnegative offset; only differences matter.
template ResidualArc(COST) {
    signal input flow;
    signal input lower;
    signal input capacity;
    signal input tail_potential;
    signal input head_potential;

    component lowerOk = LessEqThan(6);
    lowerOk.in[0] <== lower;
    lowerOk.in[1] <== flow;
    component upperOk = LessEqThan(6);
    upperOk.in[0] <== flow;
    upperOk.in[1] <== capacity;
    lowerOk.out === 1;
    upperOk.out === 1;

    component forwardOpen = LessThan(6);
    forwardOpen.in[0] <== flow;
    forwardOpen.in[1] <== capacity;
    signal forwardLeft;
    signal forwardRight;
    if (COST >= 0) {
        forwardLeft <== head_potential;
        forwardRight <== tail_potential + COST;
    } else {
        forwardLeft <== head_potential + (-COST);
        forwardRight <== tail_potential;
    }
    component forwardReducedNonnegative = LessEqThan(17);
    forwardReducedNonnegative.in[0] <== forwardLeft;
    forwardReducedNonnegative.in[1] <== forwardRight;
    forwardOpen.out * (1 - forwardReducedNonnegative.out) === 0;

    component reverseOpen = LessThan(6);
    reverseOpen.in[0] <== lower;
    reverseOpen.in[1] <== flow;
    signal reverseLeft;
    signal reverseRight;
    if (COST >= 0) {
        reverseLeft <== tail_potential + COST;
        reverseRight <== head_potential;
    } else {
        reverseLeft <== tail_potential;
        reverseRight <== head_potential + (-COST);
    }
    component reverseReducedNonnegative = LessEqThan(17);
    reverseReducedNonnegative.in[0] <== reverseLeft;
    reverseReducedNonnegative.in[1] <== reverseRight;
    reverseOpen.out * (1 - reverseReducedNonnegative.out) === 0;
}

template ThreeParticipantCycleDual() {
    // Public statement: domain and hidden-input commitments plus exact
    // canonical public objective tuple. This fixed circuit has 3 accepted
    // directed partial obligations with weights [2,1,3].
    signal input domain_tag;
    signal input inventory_commitment;
    signal input policy_commitment;
    signal input output_weighted;
    signal input output_total;
    signal input output_cash;

    // Private values and salts. These commitments bind only this fixed
    // synthetic relation's amount vector and the three policy tuples.
    signal input inventory_salt;
    signal input policy_salt;
    signal input amount[3];
    signal input discharge[3];
    signal input balance[3];
    signal input reserve[3];
    signal input spend_cap[3];
    signal input min_receipt[3];
    signal input debit[3];
    signal input credit[3];
    signal input potential[4];

    component inventoryHash = Poseidon(5);
    inventoryHash.inputs[0] <== domain_tag;
    inventoryHash.inputs[1] <== inventory_salt;
    for (var edge = 0; edge < 3; edge++) inventoryHash.inputs[edge + 2] <== amount[edge];
    inventoryHash.out === inventory_commitment;

    component policyHash = Poseidon(14);
    policyHash.inputs[0] <== domain_tag;
    policyHash.inputs[1] <== policy_salt;
    for (var party = 0; party < 3; party++) {
        policyHash.inputs[2 + 4 * party] <== balance[party];
        policyHash.inputs[3 + 4 * party] <== reserve[party];
        policyHash.inputs[4 + 4 * party] <== spend_cap[party];
        policyHash.inputs[5 + 4 * party] <== min_receipt[party];
    }

    component amountBits[3];
    component amountPositive[3];
    component amountMax[3];
    component dischargeBits[3];
    component dischargeCapacity[3];
    for (var edge = 0; edge < 3; edge++) {
        amountBits[edge] = Num2Bits(3);
        amountBits[edge].in <== amount[edge];
        amountPositive[edge] = LessThan(3);
        amountPositive[edge].in[0] <== 0;
        amountPositive[edge].in[1] <== amount[edge];
        amountPositive[edge].out === 1;
        amountMax[edge] = LessEqThan(3);
        amountMax[edge].in[0] <== amount[edge];
        amountMax[edge].in[1] <== 4;
        amountMax[edge].out === 1;
        dischargeBits[edge] = Num2Bits(3);
        dischargeBits[edge].in <== discharge[edge];
        dischargeCapacity[edge] = LessEqThan(3);
        dischargeCapacity[edge].in[0] <== discharge[edge];
        dischargeCapacity[edge].in[1] <== amount[edge];
        dischargeCapacity[edge].out === 1;
    }

    component balanceBits[3];
    component balanceMax[3];
    component reserveBits[3];
    component reserveBelowBalance[3];
    component availableBits[3];
    component spendCapBits[3];
    component spendCapMax[3];
    component receiptBits[3];
    component receiptMax[3];
    component minSpendVsAvailable[3];
    component debitCapBits[3];
    component debitBits[3];
    component debitCapOk[3];
    component creditBits[3];
    component creditCapOk[3];
    component receiptFloorOk[3];
    signal available[3];
    signal debit_capacity[3];
    for (var party = 0; party < 3; party++) {
        balanceBits[party] = Num2Bits(7);
        balanceBits[party].in <== balance[party];
        balanceMax[party] = LessEqThan(7);
        balanceMax[party].in[0] <== balance[party];
        balanceMax[party].in[1] <== 100;
        balanceMax[party].out === 1;
        reserveBits[party] = Num2Bits(7);
        reserveBits[party].in <== reserve[party];
        reserveBelowBalance[party] = LessEqThan(7);
        reserveBelowBalance[party].in[0] <== reserve[party];
        reserveBelowBalance[party].in[1] <== balance[party];
        reserveBelowBalance[party].out === 1;
        available[party] <== balance[party] - reserve[party];
        availableBits[party] = Num2Bits(7);
        availableBits[party].in <== available[party];
        spendCapBits[party] = Num2Bits(5);
        spendCapBits[party].in <== spend_cap[party];
        spendCapMax[party] = LessEqThan(5);
        spendCapMax[party].in[0] <== spend_cap[party];
        spendCapMax[party].in[1] <== 20;
        spendCapMax[party].out === 1;
        receiptBits[party] = Num2Bits(3);
        receiptBits[party].in <== min_receipt[party];
        receiptMax[party] = LessEqThan(3);
        receiptMax[party].in[0] <== min_receipt[party];
        receiptMax[party].in[1] <== 4;
        receiptMax[party].out === 1;

        minSpendVsAvailable[party] = LessEqThan(7);
        minSpendVsAvailable[party].in[0] <== spend_cap[party];
        minSpendVsAvailable[party].in[1] <== available[party];
        debit_capacity[party] <== available[party]
            + minSpendVsAvailable[party].out * (spend_cap[party] - available[party]);
        debitCapBits[party] = Num2Bits(5);
        debitCapBits[party].in <== debit_capacity[party];
        debitBits[party] = Num2Bits(5);
        debitBits[party].in <== debit[party];
        debitCapOk[party] = LessEqThan(5);
        debitCapOk[party].in[0] <== debit[party];
        debitCapOk[party].in[1] <== debit_capacity[party];
        debitCapOk[party].out === 1;
        creditBits[party] = Num2Bits(3);
        creditBits[party].in <== credit[party];
        // Incoming obligation capacities are [amount[2], amount[0], amount[1]].
        creditCapOk[party] = LessEqThan(3);
        if (party == 0) creditCapOk[party].in[1] <== amount[2];
        if (party == 1) creditCapOk[party].in[1] <== amount[0];
        if (party == 2) creditCapOk[party].in[1] <== amount[1];
        creditCapOk[party].in[0] <== credit[party];
        creditCapOk[party].out === 1;
        receiptFloorOk[party] = LessEqThan(3);
        receiptFloorOk[party].in[0] <== min_receipt[party];
        receiptFloorOk[party].in[1] <== credit[party];
        receiptFloorOk[party].out === 1;
    }

    // Cycle edges: 0->1, 1->2, 2->0. Flow conservation includes root debit
    // and receipt arcs; every integer and sum here is below 2^8.
    discharge[0] + credit[0] === discharge[2] + debit[0];
    discharge[1] + credit[1] === discharge[0] + debit[1];
    discharge[2] + credit[2] === discharge[1] + debit[2];
    debit[0] + debit[1] + debit[2] === credit[0] + credit[1] + credit[2];

    signal weighted;
    signal total;
    signal cash;
    weighted <== 2 * discharge[0] + discharge[1] + 3 * discharge[2];
    total <== discharge[0] + discharge[1] + discharge[2];
    cash <== debit[0] + debit[1] + debit[2];
    weighted === output_weighted;
    total === output_total;
    cash === output_cash;
    component weightedBits = Num2Bits(5);
    weightedBits.in <== output_weighted;
    component totalBits = Num2Bits(4);
    totalBits.in <== output_total;
    component cashBits = Num2Bits(6);
    cashBits.in <== output_cash;

    // Upper bounds used for safe lexicographic scalarization: total discharge
    // <= 12 and cash <= sum of three 20-unit spend-cap bounds (60).
    // Thus S_D=61 and S_W=12*61+60+1=793 preserve (W,D,-cash).
    component potentialBits[4];
    for (var node = 0; node < 4; node++) {
        potentialBits[node] = Num2Bits(16);
        potentialBits[node].in <== potential[node];
    }
    component obligationArc[3];
    obligationArc[0] = ResidualArc(-1647);
    obligationArc[1] = ResidualArc(-854);
    obligationArc[2] = ResidualArc(-2440);
    for (var edge = 0; edge < 3; edge++) {
        obligationArc[edge].flow <== discharge[edge];
        obligationArc[edge].lower <== 0;
        obligationArc[edge].capacity <== amount[edge];
    }
    obligationArc[0].tail_potential <== potential[0];
    obligationArc[0].head_potential <== potential[1];
    obligationArc[1].tail_potential <== potential[1];
    obligationArc[1].head_potential <== potential[2];
    obligationArc[2].tail_potential <== potential[2];
    obligationArc[2].head_potential <== potential[0];

    component debitArc[3];
    component creditArc[3];
    for (var party = 0; party < 3; party++) {
        debitArc[party] = ResidualArc(1);
        debitArc[party].flow <== debit[party];
        debitArc[party].lower <== 0;
        debitArc[party].capacity <== debit_capacity[party];
        debitArc[party].tail_potential <== potential[3];
        debitArc[party].head_potential <== potential[party];

        creditArc[party] = ResidualArc(0);
        creditArc[party].flow <== credit[party];
        creditArc[party].lower <== min_receipt[party];
        if (party == 0) creditArc[party].capacity <== amount[2];
        if (party == 1) creditArc[party].capacity <== amount[0];
        if (party == 2) creditArc[party].capacity <== amount[1];
        creditArc[party].tail_potential <== potential[party];
        creditArc[party].head_potential <== potential[3];
    }
    policyHash.out === policy_commitment;
}

component main {public [domain_tag, inventory_commitment, policy_commitment, output_weighted, output_total, output_cash]} = ThreeParticipantCycleDual();
