// SPDX-License-Identifier: GPL-3.0-or-later
pragma circom 2.2.0;

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";

template Range200() {
    signal input value;

    component bits = Num2Bits(8);
    bits.in <== value;

    component max = LessEqThan(8);
    max.in[0] <== value;
    max.in[1] <== 200;
    max.out === 1;
}

template WeightedSubsetCandidate(TAKE_HIGH, TAKE_LOW) {
    signal input amount_high;
    signal input amount_low;
    signal input balance[3];
    signal input reserve[3];
    signal input spend_cap[3];
    signal input min_receipt[3];

    signal output feasible;
    signal output weighted_discharge;
    signal output total_discharge;
    signal output cash_movement;
    signal first_two_policies_ok;

    signal discharge_high;
    signal discharge_low;
    discharge_high <== amount_high * TAKE_HIGH;
    discharge_low <== amount_low * TAKE_LOW;

    signal outgoing[3];
    signal incoming[3];
    outgoing[0] <== discharge_high + discharge_low;
    incoming[0] <== 0;
    outgoing[1] <== 0;
    incoming[1] <== discharge_high;
    outgoing[2] <== 0;
    incoming[2] <== discharge_low;

    signal policy_ok[3];
    signal floor_satisfied[3];
    signal debit_balance_ok[3];
    signal positive_debit[3];
    component debitOk[3];
    component balanceOk[3];
    component floorZero[3];
    component floorOk[3];
    component payer[3];
    for (var i = 0; i < 3; i++) {
        // Avoid signed field encoding: all three conditions are expressed as
        // inequalities over nonnegative bounded integer sums.
        debitOk[i] = LessEqThan(10);
        debitOk[i].in[0] <== outgoing[i];
        debitOk[i].in[1] <== incoming[i] + spend_cap[i];

        balanceOk[i] = LessEqThan(10);
        balanceOk[i].in[0] <== reserve[i] + outgoing[i];
        balanceOk[i].in[1] <== balance[i] + incoming[i];

        floorZero[i] = IsZero();
        floorZero[i].in <== min_receipt[i];
        floorOk[i] = LessEqThan(10);
        floorOk[i].in[0] <== outgoing[i] + min_receipt[i];
        floorOk[i].in[1] <== incoming[i];
        floor_satisfied[i] <== floorZero[i].out +
            (1 - floorZero[i].out) * floorOk[i].out;
        debit_balance_ok[i] <== debitOk[i].out * balanceOk[i].out;
        policy_ok[i] <== debit_balance_ok[i] * floor_satisfied[i];

        payer[i] = GreaterThan(10);
        payer[i].in[0] <== outgoing[i];
        payer[i].in[1] <== incoming[i];
        positive_debit[i] <== payer[i].out * (outgoing[i] - incoming[i]);
    }

    first_two_policies_ok <== policy_ok[0] * policy_ok[1];
    feasible <== first_two_policies_ok * policy_ok[2];
    weighted_discharge <== 2 * discharge_high + discharge_low;
    total_discharge <== discharge_high + discharge_low;
    cash_movement <== positive_debit[0] + positive_debit[1] + positive_debit[2];
}

template ConfidentialWeightedSubset() {
    // Public context commitment and selected-edge bits.
    signal input domain_tag;
    signal input obligation_commitment;
    signal input policy_commitment;
    signal input selected_high;
    signal input selected_low;

    // Private obligation and policy witnesses, bounded to this experiment's
    // small domain. The blindings are field elements.
    signal input amount_high;
    signal input amount_low;
    signal input blinding_high;
    signal input blinding_low;
    signal input balances[3];
    signal input reserves[3];
    signal input spend_caps[3];
    signal input min_receipts[3];
    signal input blinding_policy;

    component highRange = Range200();
    highRange.value <== amount_high;
    component lowRange = Range200();
    lowRange.value <== amount_low;
    component highPositive = GreaterThan(8);
    highPositive.in[0] <== amount_high;
    highPositive.in[1] <== 0;
    highPositive.out === 1;
    component lowPositive = GreaterThan(8);
    lowPositive.in[0] <== amount_low;
    lowPositive.in[1] <== 0;
    lowPositive.out === 1;

    component balanceRange[3];
    component reserveRange[3];
    component capRange[3];
    component receiptRange[3];
    for (var party = 0; party < 3; party++) {
        balanceRange[party] = Range200();
        balanceRange[party].value <== balances[party];
        reserveRange[party] = Range200();
        reserveRange[party].value <== reserves[party];
        capRange[party] = Range200();
        capRange[party].value <== spend_caps[party];
        receiptRange[party] = Range200();
        receiptRange[party].value <== min_receipts[party];
    }

    component obligationHash = Poseidon(5);
    obligationHash.inputs[0] <== domain_tag;
    obligationHash.inputs[1] <== amount_high;
    obligationHash.inputs[2] <== blinding_high;
    obligationHash.inputs[3] <== amount_low;
    obligationHash.inputs[4] <== blinding_low;
    obligationHash.out === obligation_commitment;

    component policyHash = Poseidon(14);
    policyHash.inputs[0] <== domain_tag;
    for (var i = 0; i < 3; i++) {
        policyHash.inputs[1 + 4 * i] <== balances[i];
        policyHash.inputs[2 + 4 * i] <== reserves[i];
        policyHash.inputs[3 + 4 * i] <== spend_caps[i];
        policyHash.inputs[4 + 4 * i] <== min_receipts[i];
    }
    policyHash.inputs[13] <== blinding_policy;
    policyHash.out === policy_commitment;

    component selectedHighBit = Num2Bits(1);
    selectedHighBit.in <== selected_high;
    component selectedLowBit = Num2Bits(1);
    selectedLowBit.in <== selected_low;

    component candidates[4];
    candidates[0] = WeightedSubsetCandidate(0, 0);
    candidates[1] = WeightedSubsetCandidate(0, 1);
    candidates[2] = WeightedSubsetCandidate(1, 0);
    candidates[3] = WeightedSubsetCandidate(1, 1);
    for (var c = 0; c < 4; c++) {
        candidates[c].amount_high <== amount_high;
        candidates[c].amount_low <== amount_low;
        for (var p = 0; p < 3; p++) {
            candidates[c].balance[p] <== balances[p];
            candidates[c].reserve[p] <== reserves[p];
            candidates[c].spend_cap[p] <== spend_caps[p];
            candidates[c].min_receipt[p] <== min_receipts[p];
        }
    }

    signal choose[4];
    choose[0] <== (1 - selectedHighBit.out[0]) * (1 - selectedLowBit.out[0]);
    choose[1] <== (1 - selectedHighBit.out[0]) * selectedLowBit.out[0];
    choose[2] <== selectedHighBit.out[0] * (1 - selectedLowBit.out[0]);
    choose[3] <== selectedHighBit.out[0] * selectedLowBit.out[0];

    signal chosen_feasible;
    signal chosen_weighted;
    signal chosen_total;
    signal chosen_cash;
    signal chosenFeasibleParts[4];
    signal chosenWeightedParts[4];
    signal chosenTotalParts[4];
    signal chosenCashParts[4];
    for (var k = 0; k < 4; k++) {
        chosenFeasibleParts[k] <== choose[k] * candidates[k].feasible;
        chosenWeightedParts[k] <== choose[k] * candidates[k].weighted_discharge;
        chosenTotalParts[k] <== choose[k] * candidates[k].total_discharge;
        chosenCashParts[k] <== choose[k] * candidates[k].cash_movement;
    }
    chosen_feasible <== chosenFeasibleParts[0] + chosenFeasibleParts[1] +
        chosenFeasibleParts[2] + chosenFeasibleParts[3];
    chosen_weighted <== chosenWeightedParts[0] + chosenWeightedParts[1] +
        chosenWeightedParts[2] + chosenWeightedParts[3];
    chosen_total <== chosenTotalParts[0] + chosenTotalParts[1] +
        chosenTotalParts[2] + chosenTotalParts[3];
    chosen_cash <== chosenCashParts[0] + chosenCashParts[1] +
        chosenCashParts[2] + chosenCashParts[3];
    chosen_feasible === 1;

    // A feasible selected branch must lexicographically dominate every other
    // feasible branch by weighted discharge, total discharge, then cash moved.
    component weightGreater[4];
    component weightEqual[4];
    component totalGreater[4];
    component totalEqual[4];
    component cashLessEqual[4];
    signal weightAndTotalGreater[4];
    signal weightAndTotalEqual[4];
    signal tieBreakWins[4];
    signal dominates[4];
    for (var j = 0; j < 4; j++) {
        weightGreater[j] = GreaterThan(10);
        weightGreater[j].in[0] <== chosen_weighted;
        weightGreater[j].in[1] <== candidates[j].weighted_discharge;
        weightEqual[j] = IsEqual();
        weightEqual[j].in[0] <== chosen_weighted;
        weightEqual[j].in[1] <== candidates[j].weighted_discharge;
        totalGreater[j] = GreaterThan(10);
        totalGreater[j].in[0] <== chosen_total;
        totalGreater[j].in[1] <== candidates[j].total_discharge;
        totalEqual[j] = IsEqual();
        totalEqual[j].in[0] <== chosen_total;
        totalEqual[j].in[1] <== candidates[j].total_discharge;
        cashLessEqual[j] = LessEqThan(10);
        cashLessEqual[j].in[0] <== chosen_cash;
        cashLessEqual[j].in[1] <== candidates[j].cash_movement;
        weightAndTotalGreater[j] <== weightEqual[j].out * totalGreater[j].out;
        weightAndTotalEqual[j] <== weightEqual[j].out * totalEqual[j].out;
        tieBreakWins[j] <== weightAndTotalEqual[j] * cashLessEqual[j].out;
        dominates[j] <== weightGreater[j].out + weightAndTotalGreater[j] + tieBreakWins[j];
        candidates[j].feasible * (1 - dominates[j]) === 0;
    }
}

component main {public [domain_tag, obligation_commitment, policy_commitment, selected_high, selected_low]} =
    ConfidentialWeightedSubset();
