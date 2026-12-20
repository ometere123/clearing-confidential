use poseidon::poseidon2::Poseidon2;

fn candidate(
    amount_high: u8,
    amount_low: u8,
    balance: [u8; 3],
    reserve: [u8; 3],
    spend_cap: [u8; 3],
    min_receipt: [u8; 3],
    take_high: bool,
    take_low: bool,
) -> (bool, u32, u32, u32) {
    let high = if take_high { amount_high as u32 } else { 0 };
    let low = if take_low { amount_low as u32 } else { 0 };
    let outgoing = [high + low, 0, 0];
    let incoming = [0, high, low];
    let mut feasible = true;
    let mut cash = 0;
    for p in 0..3 {
        let debit = if outgoing[p] > incoming[p] { outgoing[p] - incoming[p] } else { 0 };
        let debit_ok = outgoing[p] <= incoming[p] + spend_cap[p] as u32;
        let balance_ok = reserve[p] as u32 + outgoing[p] <= balance[p] as u32 + incoming[p];
        let floor_ok = (min_receipt[p] == 0) | (incoming[p] >= outgoing[p] + min_receipt[p] as u32);
        feasible = feasible & debit_ok & balance_ok & floor_ok;
        cash += debit;
    }
    (feasible, 2 * high + low, high + low, cash)
}

fn main(
    domain_tag: pub Field,
    obligation_commitment: pub Field,
    policy_commitment: pub Field,
    selected_high: pub bool,
    selected_low: pub bool,
    amount_high: u8,
    amount_low: u8,
    blinding_high: Field,
    blinding_low: Field,
    balance: [u8; 3],
    reserve: [u8; 3],
    spend_cap: [u8; 3],
    min_receipt: [u8; 3],
    blinding_policy: Field,
) {
    assert(amount_high > 0 & amount_high <= 200);
    assert(amount_low > 0 & amount_low <= 200);
    for p in 0..3 {
        assert(balance[p] <= 200);
        assert(reserve[p] <= 200);
        assert(spend_cap[p] <= 200);
        assert(min_receipt[p] <= 200);
    }

    let expected_obligations = Poseidon2::hash(
        [domain_tag, amount_high as Field, blinding_high, amount_low as Field, blinding_low],
        5,
    );
    assert(expected_obligations == obligation_commitment);

    let expected_policy = Poseidon2::hash(
        [
            domain_tag,
            balance[0] as Field, reserve[0] as Field, spend_cap[0] as Field, min_receipt[0] as Field,
            balance[1] as Field, reserve[1] as Field, spend_cap[1] as Field, min_receipt[1] as Field,
            balance[2] as Field, reserve[2] as Field, spend_cap[2] as Field, min_receipt[2] as Field,
            blinding_policy,
        ],
        14,
    );
    assert(expected_policy == policy_commitment);

    let candidates = [
        candidate(amount_high, amount_low, balance, reserve, spend_cap, min_receipt, false, false),
        candidate(amount_high, amount_low, balance, reserve, spend_cap, min_receipt, false, true),
        candidate(amount_high, amount_low, balance, reserve, spend_cap, min_receipt, true, false),
        candidate(amount_high, amount_low, balance, reserve, spend_cap, min_receipt, true, true),
    ];
    let chosen = [
        !selected_high & !selected_low,
        !selected_high & selected_low,
        selected_high & !selected_low,
        selected_high & selected_low,
    ];
    let mut chosen_feasible = false;
    let mut chosen_weighted = 0;
    let mut chosen_total = 0;
    let mut chosen_cash = 0;
    for i in 0..4 {
        chosen_feasible = chosen_feasible | (chosen[i] & candidates[i].0);
        if chosen[i] {
            chosen_weighted = candidates[i].1;
            chosen_total = candidates[i].2;
            chosen_cash = candidates[i].3;
        }
    }
    assert(chosen_feasible);
    for i in 0..4 {
        let weight_greater = chosen_weighted > candidates[i].1;
        let weight_equal = chosen_weighted == candidates[i].1;
        let total_greater = chosen_total > candidates[i].2;
        let total_equal = chosen_total == candidates[i].2;
        let cash_less_equal = chosen_cash <= candidates[i].3;
        let dominates = weight_greater
            | (weight_equal & total_greater)
            | (weight_equal & total_equal & cash_less_equal);
        assert(!candidates[i].0 | dominates);
    }
}
