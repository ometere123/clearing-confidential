fn fixed_sha256<let N: u32>(message: [u8; N]) -> [u8; 32] {
    assert(N <= 536870911);
    let mut state: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let blocks = (N + 72) / 64;
    for block_index in 0..blocks {
        let mut words: [u32; 16] = [0; 16];
        for word_index in 0..16 {
            let mut word: u32 = 0;
            for k in 0..4 {
                let pos = block_index * 64 + word_index * 4 + k;
                let byte: u8 = if pos < N { message[pos] } else if pos == N { 128 } else if pos >= blocks * 64 - 4 { (((N * 8) >> ((blocks * 64 - 1 - pos) * 8)) & 255) as u8 } else { 0 };
                word = word * 256 + byte as u32;
            }
            words[word_index] = word;
        }
        state = std::hash::sha256_compression(words, state);
    }
    let mut digest: [u8; 32] = [0; 32];
    for i in 0..8 {
        for k in 0..4 { digest[i * 4 + k] = ((state[i] >> ((3 - k) * 8)) & 255) as u8; }
    }
    digest
}

fn equal_digest(left: [u8; 32], right: [u8; 32]) -> bool {
    let mut equal = true;
    for i in 0..32 { equal = equal & (left[i] == right[i]); }
    equal
}

fn candidate(amount: [u8; 4], balance: [u8; 3], spend_cap: [u8; 3], reserve: [u8; 3], min_receipt: [u8; 3], d0: u8, d1: u8, d2: u8, d3: u8) -> (bool, u32, u32, u32) {
    let n0 = (d0 as i16) + (d3 as i16) - (d2 as i16);
    let n1 = (d1 as i16) - (d0 as i16) - (d3 as i16);
    let n2 = (d2 as i16) - (d1 as i16);
    let floor0 = if min_receipt[0] == 0 { true } else { n0 <= -(min_receipt[0] as i16) };
    let floor1 = if min_receipt[1] == 0 { true } else { n1 <= -(min_receipt[1] as i16) };
    let floor2 = if min_receipt[2] == 0 { true } else { n2 <= -(min_receipt[2] as i16) };
    let feasible = d0 <= amount[0] & d1 <= amount[1] & d2 <= amount[2] & d3 <= amount[3]
        & n0 <= spend_cap[0] as i16 & n1 <= spend_cap[1] as i16 & n2 <= spend_cap[2] as i16
        & (balance[0] as i16) - n0 >= reserve[0] as i16
        & (balance[1] as i16) - n1 >= reserve[1] as i16
        & (balance[2] as i16) - n2 >= reserve[2] as i16
        & floor0 & floor1 & floor2;
    let cash0 = if n0 > 0 { n0 as u32 } else { 0 };
    let cash1 = if n1 > 0 { n1 as u32 } else { 0 };
    let cash2 = if n2 > 0 { n2 as u32 } else { 0 };
    (feasible, 2 * (d0 as u32) + (d1 as u32) + 3 * (d2 as u32) + 2 * (d3 as u32), (d0 as u32) + (d1 as u32) + (d2 as u32) + (d3 as u32), cash0 + cash1 + cash2)
}
fn root_limb(root: [u8; 32], offset: u32) -> u128 {
    let mut packed: u128 = 0;
    for i in 0..16 { packed = packed * 256 + root[offset + i] as u128; }
    packed
}
fn ascii_hex(nibble: u8) -> u8 { if nibble < 10 { nibble + 48 } else { nibble + 87 } }
fn obligation_id_less(left: [u8; 32], right: [u8; 32]) -> bool {
    let mut less = false;
    let mut equal = true;
    for i in 0..32 {
        less = less | (equal & (left[i] < right[i]));
        equal = equal & (left[i] == right[i]);
    }
    less
}
fn tie_coefficients(record_ids: [[u8; 32]; 4], accepted: [bool; 4]) -> [u32; 4] {
    let mut accepted_count: u32 = 0;
    for i in 0..4 { if accepted[i] { accepted_count = accepted_count + 1; } }
    let mut coefficients: [u32; 4] = [0,0,0,0];
    for i in 0..4 {
        if accepted[i] {
            let mut greater_count: u32 = 0;
            for j in 0..4 { if accepted[j] & obligation_id_less(record_ids[i], record_ids[j]) { greater_count = greater_count + 1; } }
            let exponent = accepted_count - greater_count - 1;
            coefficients[i] = if exponent == 0 { 1 } else if exponent == 1 { 5 } else if exponent == 2 { 25 } else { 125 };
        }
    }
    coefficients
}
fn assert_residual_arc(flow: u8, lower: u8, capacity: u8, cost: i32, tail_potential: u32, head_potential: u32) {
    assert(flow >= lower & flow <= capacity);
    if flow < capacity { assert(cost + (tail_potential as i32) - (head_potential as i32) >= 0); }
    if flow > lower { assert((-cost) + (head_potential as i32) - (tail_potential as i32) >= 0); }
}
fn main(
    expected_inventory_root_hi: pub u128, expected_inventory_root_lo: pub u128, expected_accepted_root_hi: pub u128, expected_accepted_root_lo: pub u128, expected_opening_root_hi: pub u128, expected_opening_root_lo: pub u128,
    transfer_high: pub u16, transfer_low: pub u16,
    record_count: u8, accepted: [bool; 4], record_ids: [[u8; 32]; 4], ciphertext_hashes: [[u8; 32]; 4], opening_attestation_digests: [[u8; 32]; 4], opaque_commitments: [[u8; 32]; 4], amount: [u8; 4], balance: [u8; 3], spend_cap: [u8; 3], reserve: [u8; 3], min_receipt: [u8; 3], salts: [[u8; 32]; 7], discharge: [u8; 4], potential: [u32; 4],
) {
    assert(record_count == 4);
    for i in 0..4 {
        assert((accepted[i] & (amount[i] >= 1) & (amount[i] <= 4)) | (!accepted[i] & (amount[i] == 0)));

    }
    for i in 0..3 {
        assert(balance[i] >= 10 & balance[i] <= 19);
        assert(spend_cap[i] >= 1 & spend_cap[i] <= 19);
        assert(reserve[i] <= 9 & reserve[i] <= balance[i]);
        assert(min_receipt[i] <= 9);
    }
    let record_state_0: u32 = if accepted[0] { 1 } else { 2 };
    let record_state_1: u32 = if accepted[1] { 1 } else { 2 };
    let record_state_2: u32 = if accepted[2] { 1 } else { 2 };
    let record_state_3: u32 = if accepted[3] { 1 } else { 2 };
    let record_id_0: [u8; 32] = record_ids[0];
    let record_id_1: [u8; 32] = record_ids[1];
    let record_id_2: [u8; 32] = record_ids[2];
    let record_id_3: [u8; 32] = record_ids[3];
    let ciphertext_hash_0: [u8; 32] = ciphertext_hashes[0];
    let ciphertext_hash_1: [u8; 32] = ciphertext_hashes[1];
    let ciphertext_hash_2: [u8; 32] = ciphertext_hashes[2];
    let ciphertext_hash_3: [u8; 32] = ciphertext_hashes[3];
    let attestation_digest_0: [u8; 32] = opening_attestation_digests[0];
    let attestation_digest_1: [u8; 32] = opening_attestation_digests[1];
    let attestation_digest_2: [u8; 32] = opening_attestation_digests[2];
    let attestation_digest_3: [u8; 32] = opening_attestation_digests[3];
    let mut policy_0: [u8; 321] = [99,108,101,97,114,105,110,103,45,99,111,110,102,105,100,101,110,116,105,97,108,47,111,98,108,105,103,97,116,105,111,110,45,99,111,109,109,105,116,109,101,110,116,47,118,49,0,67,67,45,80,79,76,73,67,89,45,67,79,77,77,73,84,77,69,78,84,45,86,49,47,50,99,100,50,97,57,55,51,101,54,54,50,100,98,52,49,98,97,98,50,56,102,101,53,54,54,98,52,54,56,53,53,49,100,49,53,97,54,99,49,48,50,98,98,57,57,99,98,57,99,53,57,48,53,54,55,49,57,54,50,102,51,50,53,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,123,34,97,100,100,114,101,115,115,34,58,34,71,65,67,87,68,90,66,78,85,83,50,67,84,83,54,65,75,84,52,85,83,67,90,69,86,82,76,53,66,89,69,85,79,81,87,79,79,86,68,51,89,70,51,70,71,69,69,82,55,84,55,67,69,86,68,84,34,44,34,98,97,108,97,110,99,101,34,58,34,49,48,34,44,34,109,97,120,95,100,101,98,105,116,34,58,34,49,34,44,34,109,105,110,95,114,101,99,101,105,112,116,34,58,34,48,34,44,34,112,111,108,105,99,121,95,118,101,114,115,105,111,110,34,58,49,44,34,114,101,115,101,114,118,101,34,58,34,48,34,125];
    for i in 0..32 { policy_0[136 + i] = salts[0][i]; }
    policy_0[250] = (((balance[0] / 10) % 10) + 48) as u8;
    policy_0[251] = ((balance[0] % 10) + 48) as u8;
    policy_0[267] = (spend_cap[0] + 48) as u8;
    policy_0[318] = (reserve[0] + 48) as u8;
    policy_0[285] = (min_receipt[0] + 48) as u8;
    let policy_0_hash = fixed_sha256(policy_0);
    let mut policy_1: [u8; 322] = [99,108,101,97,114,105,110,103,45,99,111,110,102,105,100,101,110,116,105,97,108,47,111,98,108,105,103,97,116,105,111,110,45,99,111,109,109,105,116,109,101,110,116,47,118,49,0,67,67,45,80,79,76,73,67,89,45,67,79,77,77,73,84,77,69,78,84,45,86,49,47,97,53,99,53,51,98,54,53,57,97,101,50,48,49,102,51,99,54,100,101,49,56,53,100,49,101,100,101,97,97,55,97,55,102,53,51,48,54,100,53,52,57,101,56,101,55,100,52,50,56,54,50,55,57,48,53,53,56,49,54,48,52,54,53,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,123,34,97,100,100,114,101,115,115,34,58,34,71,65,55,69,81,89,83,50,79,81,53,85,74,54,74,80,55,90,88,51,85,82,50,76,75,89,85,51,82,65,85,75,83,89,55,72,88,77,69,66,51,87,71,87,67,73,67,76,51,86,84,78,72,66,82,86,34,44,34,98,97,108,97,110,99,101,34,58,34,49,48,34,44,34,109,97,120,95,100,101,98,105,116,34,58,34,49,48,34,44,34,109,105,110,95,114,101,99,101,105,112,116,34,58,34,48,34,44,34,112,111,108,105,99,121,95,118,101,114,115,105,111,110,34,58,49,44,34,114,101,115,101,114,118,101,34,58,34,48,34,125];
    for i in 0..32 { policy_1[136 + i] = salts[1][i]; }
    policy_1[250] = (((balance[1] / 10) % 10) + 48) as u8;
    policy_1[251] = ((balance[1] % 10) + 48) as u8;
    policy_1[267] = (((spend_cap[1] / 10) % 10) + 48) as u8;
    policy_1[268] = ((spend_cap[1] % 10) + 48) as u8;
    policy_1[319] = (reserve[1] + 48) as u8;
    policy_1[286] = (min_receipt[1] + 48) as u8;
    let policy_1_hash = fixed_sha256(policy_1);
    let mut policy_2: [u8; 322] = [99,108,101,97,114,105,110,103,45,99,111,110,102,105,100,101,110,116,105,97,108,47,111,98,108,105,103,97,116,105,111,110,45,99,111,109,109,105,116,109,101,110,116,47,118,49,0,67,67,45,80,79,76,73,67,89,45,67,79,77,77,73,84,77,69,78,84,45,86,49,47,50,99,48,98,56,48,102,102,50,57,49,54,57,100,57,55,53,51,101,56,100,97,98,48,98,55,98,51,100,100,101,100,99,99,98,57,55,98,97,51,99,51,101,100,52,100,54,101,49,54,49,102,55,101,48,57,53,97,97,48,53,49,56,53,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,123,34,97,100,100,114,101,115,115,34,58,34,71,68,82,72,72,67,81,83,87,54,78,69,75,65,82,89,65,84,90,77,71,78,79,72,88,72,86,76,78,71,75,75,70,66,82,85,51,79,78,81,68,77,50,81,53,90,54,73,71,66,79,54,82,88,76,67,34,44,34,98,97,108,97,110,99,101,34,58,34,49,48,34,44,34,109,97,120,95,100,101,98,105,116,34,58,34,49,48,34,44,34,109,105,110,95,114,101,99,101,105,112,116,34,58,34,48,34,44,34,112,111,108,105,99,121,95,118,101,114,115,105,111,110,34,58,49,44,34,114,101,115,101,114,118,101,34,58,34,48,34,125];
    for i in 0..32 { policy_2[136 + i] = salts[2][i]; }
    policy_2[250] = (((balance[2] / 10) % 10) + 48) as u8;
    policy_2[251] = ((balance[2] % 10) + 48) as u8;
    policy_2[267] = (((spend_cap[2] / 10) % 10) + 48) as u8;
    policy_2[268] = ((spend_cap[2] % 10) + 48) as u8;
    policy_2[319] = (reserve[2] + 48) as u8;
    policy_2[286] = (min_receipt[2] + 48) as u8;
    let policy_2_hash = fixed_sha256(policy_2);
    let mut obligation_0_opening: [u8; 615] = [99,108,101,97,114,105,110,103,45,99,111,110,102,105,100,101,110,116,105,97,108,47,111,98,108,105,103,97,116,105,111,110,45,99,111,109,109,105,116,109,101,110,116,47,118,49,0,84,101,115,116,32,83,68,70,32,78,101,116,119,111,114,107,32,59,32,83,101,112,116,101,109,98,101,114,32,50,48,49,53,47,67,65,77,77,68,79,72,66,50,70,69,88,87,69,86,73,68,73,90,75,78,65,78,67,86,67,79,79,65,67,84,80,79,84,72,75,87,78,86,53,71,83,72,53,89,54,76,83,82,78,52,73,80,79,76,75,47,102,54,97,54,56,51,54,53,55,57,51,57,51,100,52,102,53,51,48,53,56,53,51,102,102,97,48,100,102,100,97,99,56,52,98,53,52,99,57,52,56,48,51,53,98,100,55,48,98,54,54,100,54,99,101,52,54,49,57,54,51,97,102,50,47,49,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,123,34,97,109,111,117,110,116,34,58,34,52,34,44,34,97,115,115,101,116,95,105,100,34,58,34,83,89,78,84,72,69,84,73,67,45,84,69,83,84,78,69,84,45,65,83,83,69,84,34,44,34,99,114,101,100,105,116,111,114,34,58,34,71,65,55,69,81,89,83,50,79,81,53,85,74,54,74,80,55,90,88,51,85,82,50,76,75,89,85,51,82,65,85,75,83,89,55,72,88,77,69,66,51,87,71,87,67,73,67,76,51,86,84,78,72,66,82,86,34,44,34,100,101,98,116,111,114,34,58,34,71,65,67,87,68,90,66,78,85,83,50,67,84,83,54,65,75,84,52,85,83,67,90,69,86,82,76,53,66,89,69,85,79,81,87,79,79,86,68,51,89,70,51,70,71,69,69,82,55,84,55,67,69,86,68,84,34,44,34,105,110,118,101,110,116,111,114,121,95,114,101,99,111,114,100,95,118,101,114,115,105,111,110,34,58,50,44,34,111,98,108,105,103,97,116,105,111,110,95,105,100,34,58,34,56,57,99,50,98,53,51,102,98,97,101,49,100,51,50,99,99,98,51,102,57,48,53,99,101,99,48,48,52,52,55,98,100,55,55,55,55,101,102,49,57,101,48,48,53,98,99,57,57,48,48,50,102,51,97,55,57,102,49,99,97,101,50,49,34,44,34,111,98,108,105,103,97,116,105,111,110,95,118,101,114,115,105,111,110,34,58,49,44,34,112,97,114,116,105,97,108,95,97,108,108,111,119,101,100,34,58,116,114,117,101,44,34,115,99,104,101,109,97,95,118,101,114,115,105,111,110,34,58,49,44,34,119,101,105,103,104,116,34,58,50,125];
    for i in 0..32 { obligation_0_opening[205 + i] = salts[3][i]; }
    for i in 0..32 { obligation_0_opening[473 + i * 2] = ascii_hex(record_id_0[i] / 16); obligation_0_opening[473 + i * 2 + 1] = ascii_hex(record_id_0[i] % 16); }
    obligation_0_opening[249] = (amount[0] + 48) as u8;
    let obligation_0_opening_hash = fixed_sha256(obligation_0_opening);
    let obligation_0_hash: [u8; 32] = if accepted[0] { obligation_0_opening_hash } else { opaque_commitments[0] };
    let mut obligation_1_opening: [u8; 615] = [99,108,101,97,114,105,110,103,45,99,111,110,102,105,100,101,110,116,105,97,108,47,111,98,108,105,103,97,116,105,111,110,45,99,111,109,109,105,116,109,101,110,116,47,118,49,0,84,101,115,116,32,83,68,70,32,78,101,116,119,111,114,107,32,59,32,83,101,112,116,101,109,98,101,114,32,50,48,49,53,47,67,65,77,77,68,79,72,66,50,70,69,88,87,69,86,73,68,73,90,75,78,65,78,67,86,67,79,79,65,67,84,80,79,84,72,75,87,78,86,53,71,83,72,53,89,54,76,83,82,78,52,73,80,79,76,75,47,102,54,97,54,56,51,54,53,55,57,51,57,51,100,52,102,53,51,48,53,56,53,51,102,102,97,48,100,102,100,97,99,56,52,98,53,52,99,57,52,56,48,51,53,98,100,55,48,98,54,54,100,54,99,101,52,54,49,57,54,51,97,102,50,47,49,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,123,34,97,109,111,117,110,116,34,58,34,51,34,44,34,97,115,115,101,116,95,105,100,34,58,34,83,89,78,84,72,69,84,73,67,45,84,69,83,84,78,69,84,45,65,83,83,69,84,34,44,34,99,114,101,100,105,116,111,114,34,58,34,71,68,82,72,72,67,81,83,87,54,78,69,75,65,82,89,65,84,90,77,71,78,79,72,88,72,86,76,78,71,75,75,70,66,82,85,51,79,78,81,68,77,50,81,53,90,54,73,71,66,79,54,82,88,76,67,34,44,34,100,101,98,116,111,114,34,58,34,71,65,55,69,81,89,83,50,79,81,53,85,74,54,74,80,55,90,88,51,85,82,50,76,75,89,85,51,82,65,85,75,83,89,55,72,88,77,69,66,51,87,71,87,67,73,67,76,51,86,84,78,72,66,82,86,34,44,34,105,110,118,101,110,116,111,114,121,95,114,101,99,111,114,100,95,118,101,114,115,105,111,110,34,58,50,44,34,111,98,108,105,103,97,116,105,111,110,95,105,100,34,58,34,53,102,52,50,98,49,102,101,51,98,49,100,56,54,99,53,50,54,53,48,57,98,49,54,100,101,100,52,49,48,57,102,57,50,102,51,54,102,99,50,51,50,54,56,98,53,51,51,49,53,49,100,102,52,56,55,55,101,99,98,48,52,56,53,34,44,34,111,98,108,105,103,97,116,105,111,110,95,118,101,114,115,105,111,110,34,58,49,44,34,112,97,114,116,105,97,108,95,97,108,108,111,119,101,100,34,58,116,114,117,101,44,34,115,99,104,101,109,97,95,118,101,114,115,105,111,110,34,58,49,44,34,119,101,105,103,104,116,34,58,49,125];
    for i in 0..32 { obligation_1_opening[205 + i] = salts[4][i]; }
    for i in 0..32 { obligation_1_opening[473 + i * 2] = ascii_hex(record_id_1[i] / 16); obligation_1_opening[473 + i * 2 + 1] = ascii_hex(record_id_1[i] % 16); }
    obligation_1_opening[249] = (amount[1] + 48) as u8;
    let obligation_1_opening_hash = fixed_sha256(obligation_1_opening);
    let obligation_1_hash: [u8; 32] = if accepted[1] { obligation_1_opening_hash } else { opaque_commitments[1] };
    let mut obligation_2_opening: [u8; 615] = [99,108,101,97,114,105,110,103,45,99,111,110,102,105,100,101,110,116,105,97,108,47,111,98,108,105,103,97,116,105,111,110,45,99,111,109,109,105,116,109,101,110,116,47,118,49,0,84,101,115,116,32,83,68,70,32,78,101,116,119,111,114,107,32,59,32,83,101,112,116,101,109,98,101,114,32,50,48,49,53,47,67,65,77,77,68,79,72,66,50,70,69,88,87,69,86,73,68,73,90,75,78,65,78,67,86,67,79,79,65,67,84,80,79,84,72,75,87,78,86,53,71,83,72,53,89,54,76,83,82,78,52,73,80,79,76,75,47,102,54,97,54,56,51,54,53,55,57,51,57,51,100,52,102,53,51,48,53,56,53,51,102,102,97,48,100,102,100,97,99,56,52,98,53,52,99,57,52,56,48,51,53,98,100,55,48,98,54,54,100,54,99,101,52,54,49,57,54,51,97,102,50,47,49,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,123,34,97,109,111,117,110,116,34,58,34,50,34,44,34,97,115,115,101,116,95,105,100,34,58,34,83,89,78,84,72,69,84,73,67,45,84,69,83,84,78,69,84,45,65,83,83,69,84,34,44,34,99,114,101,100,105,116,111,114,34,58,34,71,65,67,87,68,90,66,78,85,83,50,67,84,83,54,65,75,84,52,85,83,67,90,69,86,82,76,53,66,89,69,85,79,81,87,79,79,86,68,51,89,70,51,70,71,69,69,82,55,84,55,67,69,86,68,84,34,44,34,100,101,98,116,111,114,34,58,34,71,68,82,72,72,67,81,83,87,54,78,69,75,65,82,89,65,84,90,77,71,78,79,72,88,72,86,76,78,71,75,75,70,66,82,85,51,79,78,81,68,77,50,81,53,90,54,73,71,66,79,54,82,88,76,67,34,44,34,105,110,118,101,110,116,111,114,121,95,114,101,99,111,114,100,95,118,101,114,115,105,111,110,34,58,50,44,34,111,98,108,105,103,97,116,105,111,110,95,105,100,34,58,34,53,53,100,100,57,98,49,98,100,98,101,100,53,57,57,99,57,101,57,53,57,56,49,98,97,101,99,51,52,54,97,53,100,52,57,97,99,100,54,55,101,97,48,56,51,54,55,50,101,99,54,97,101,49,54,101,57,97,49,49,51,99,98,55,34,44,34,111,98,108,105,103,97,116,105,111,110,95,118,101,114,115,105,111,110,34,58,49,44,34,112,97,114,116,105,97,108,95,97,108,108,111,119,101,100,34,58,116,114,117,101,44,34,115,99,104,101,109,97,95,118,101,114,115,105,111,110,34,58,49,44,34,119,101,105,103,104,116,34,58,51,125];
    for i in 0..32 { obligation_2_opening[205 + i] = salts[5][i]; }
    for i in 0..32 { obligation_2_opening[473 + i * 2] = ascii_hex(record_id_2[i] / 16); obligation_2_opening[473 + i * 2 + 1] = ascii_hex(record_id_2[i] % 16); }
    obligation_2_opening[249] = (amount[2] + 48) as u8;
    let obligation_2_opening_hash = fixed_sha256(obligation_2_opening);
    let obligation_2_hash: [u8; 32] = if accepted[2] { obligation_2_opening_hash } else { opaque_commitments[2] };
    let mut obligation_3_opening: [u8; 615] = [99,108,101,97,114,105,110,103,45,99,111,110,102,105,100,101,110,116,105,97,108,47,111,98,108,105,103,97,116,105,111,110,45,99,111,109,109,105,116,109,101,110,116,47,118,49,0,84,101,115,116,32,83,68,70,32,78,101,116,119,111,114,107,32,59,32,83,101,112,116,101,109,98,101,114,32,50,48,49,53,47,67,65,77,77,68,79,72,66,50,70,69,88,87,69,86,73,68,73,90,75,78,65,78,67,86,67,79,79,65,67,84,80,79,84,72,75,87,78,86,53,71,83,72,53,89,54,76,83,82,78,52,73,80,79,76,75,47,102,54,97,54,56,51,54,53,55,57,51,57,51,100,52,102,53,51,48,53,56,53,51,102,102,97,48,100,102,100,97,99,56,52,98,53,52,99,57,52,56,48,51,53,98,100,55,48,98,54,54,100,54,99,101,52,54,49,57,54,51,97,102,50,47,49,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,123,34,97,109,111,117,110,116,34,58,34,49,34,44,34,97,115,115,101,116,95,105,100,34,58,34,83,89,78,84,72,69,84,73,67,45,84,69,83,84,78,69,84,45,65,83,83,69,84,34,44,34,99,114,101,100,105,116,111,114,34,58,34,71,65,55,69,81,89,83,50,79,81,53,85,74,54,74,80,55,90,88,51,85,82,50,76,75,89,85,51,82,65,85,75,83,89,55,72,88,77,69,66,51,87,71,87,67,73,67,76,51,86,84,78,72,66,82,86,34,44,34,100,101,98,116,111,114,34,58,34,71,65,67,87,68,90,66,78,85,83,50,67,84,83,54,65,75,84,52,85,83,67,90,69,86,82,76,53,66,89,69,85,79,81,87,79,79,86,68,51,89,70,51,70,71,69,69,82,55,84,55,67,69,86,68,84,34,44,34,105,110,118,101,110,116,111,114,121,95,114,101,99,111,114,100,95,118,101,114,115,105,111,110,34,58,50,44,34,111,98,108,105,103,97,116,105,111,110,95,105,100,34,58,34,97,101,49,102,48,101,97,102,52,97,100,57,99,99,102,55,97,56,98,101,97,100,57,51,50,101,51,54,52,57,102,52,55,99,48,53,99,51,56,49,50,50,57,54,102,56,97,97,57,100,55,55,56,99,57,98,101,57,55,101,49,55,49,52,34,44,34,111,98,108,105,103,97,116,105,111,110,95,118,101,114,115,105,111,110,34,58,49,44,34,112,97,114,116,105,97,108,95,97,108,108,111,119,101,100,34,58,116,114,117,101,44,34,115,99,104,101,109,97,95,118,101,114,115,105,111,110,34,58,49,44,34,119,101,105,103,104,116,34,58,50,125];
    for i in 0..32 { obligation_3_opening[205 + i] = salts[6][i]; }
    for i in 0..32 { obligation_3_opening[473 + i * 2] = ascii_hex(record_id_3[i] / 16); obligation_3_opening[473 + i * 2 + 1] = ascii_hex(record_id_3[i] % 16); }
    obligation_3_opening[249] = (amount[3] + 48) as u8;
    let obligation_3_opening_hash = fixed_sha256(obligation_3_opening);
    let obligation_3_hash: [u8; 32] = if accepted[3] { obligation_3_opening_hash } else { opaque_commitments[3] };
    let mut policy_root: [u8; 365] = [67,67,45,80,79,76,73,67,89,45,82,79,79,84,45,86,49,206,224,48,45,89,132,77,50,189,202,145,92,130,3,221,68,179,63,187,126,220,25,5,30,163,122,190,223,40,236,212,114,0,0,0,18,0,0,0,1,24,193,184,225,209,73,123,18,168,26,50,166,129,162,168,156,224,10,111,116,206,171,54,189,52,143,220,121,114,139,120,135,246,166,131,101,121,57,61,79,83,5,133,63,250,13,253,172,132,181,76,148,128,53,189,112,182,109,108,228,97,150,58,242,0,0,0,3,0,0,0,18,0,0,0,0,0,0,0,0,5,97,228,45,164,180,41,203,192,84,249,73,11,36,172,87,208,224,148,116,44,231,84,123,193,118,83,16,145,252,254,34,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,18,0,0,0,0,0,0,0,0,62,72,98,90,116,59,68,249,47,254,111,186,71,75,86,41,184,130,138,150,62,123,176,129,221,141,97,32,75,221,102,211,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,18,0,0,0,0,0,0,0,0,226,115,138,18,183,154,69,2,56,4,242,195,53,199,185,234,182,153,74,40,99,77,185,176,27,53,14,231,200,48,93,232,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
    for i in 0..32 { policy_root[173 + i] = policy_0_hash[i]; }
    for i in 0..32 { policy_root[253 + i] = policy_1_hash[i]; }
    for i in 0..32 { policy_root[333 + i] = policy_2_hash[i]; }
    let policy_root_hash = fixed_sha256(policy_root);
    let mut inventory_root: [u8; 941] = [67,67,45,82,79,85,78,68,45,73,78,86,69,78,84,79,82,89,45,86,49,206,224,48,45,89,132,77,50,189,202,145,92,130,3,221,68,179,63,187,126,220,25,5,30,163,122,190,223,40,236,212,114,0,0,0,18,0,0,0,1,24,193,184,225,209,73,123,18,168,26,50,166,129,162,168,156,224,10,111,116,206,171,54,189,52,143,220,121,114,139,120,135,0,0,0,13,0,0,0,32,246,166,131,101,121,57,61,79,83,5,133,63,250,13,253,172,132,181,76,148,128,53,189,112,182,109,108,228,97,150,58,242,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,137,84,64,0,0,0,4,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,18,0,0,0,0,0,0,0,0,5,97,228,45,164,180,41,203,192,84,249,73,11,36,172,87,208,224,148,116,44,231,84,123,193,118,83,16,145,252,254,34,0,0,0,18,0,0,0,0,0,0,0,0,62,72,98,90,116,59,68,249,47,254,111,186,71,75,86,41,184,130,138,150,62,123,176,129,221,141,97,32,75,221,102,211,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,2,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,18,0,0,0,0,0,0,0,0,62,72,98,90,116,59,68,249,47,254,111,186,71,75,86,41,184,130,138,150,62,123,176,129,221,141,97,32,75,221,102,211,0,0,0,18,0,0,0,0,0,0,0,0,226,115,138,18,183,154,69,2,56,4,242,195,53,199,185,234,182,153,74,40,99,77,185,176,27,53,14,231,200,48,93,232,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,2,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,18,0,0,0,0,0,0,0,0,226,115,138,18,183,154,69,2,56,4,242,195,53,199,185,234,182,153,74,40,99,77,185,176,27,53,14,231,200,48,93,232,0,0,0,18,0,0,0,0,0,0,0,0,5,97,228,45,164,180,41,203,192,84,249,73,11,36,172,87,208,224,148,116,44,231,84,123,193,118,83,16,145,252,254,34,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,2,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,18,0,0,0,0,0,0,0,0,5,97,228,45,164,180,41,203,192,84,249,73,11,36,172,87,208,224,148,116,44,231,84,123,193,118,83,16,145,252,254,34,0,0,0,18,0,0,0,0,0,0,0,0,62,72,98,90,116,59,68,249,47,254,111,186,71,75,86,41,184,130,138,150,62,123,176,129,221,141,97,32,75,221,102,211,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,2,0,0,0,0];
    for i in 0..32 { inventory_root[133 + i] = policy_root_hash[i]; }
    for i in 0..32 { inventory_root[173 + i] = record_id_0[i]; }
    for i in 0..32 { inventory_root[293 + i] = obligation_0_hash[i]; }
    for i in 0..32 { inventory_root[325 + i] = ciphertext_hash_0[i]; }
    inventory_root[361] = (record_state_0 >> 24) as u8;
    inventory_root[362] = (record_state_0 >> 16) as u8;
    inventory_root[363] = (record_state_0 >> 8) as u8;
    inventory_root[364] = record_state_0 as u8;
    for i in 0..32 { inventory_root[365 + i] = record_id_1[i]; }
    for i in 0..32 { inventory_root[485 + i] = obligation_1_hash[i]; }
    for i in 0..32 { inventory_root[517 + i] = ciphertext_hash_1[i]; }
    inventory_root[553] = (record_state_1 >> 24) as u8;
    inventory_root[554] = (record_state_1 >> 16) as u8;
    inventory_root[555] = (record_state_1 >> 8) as u8;
    inventory_root[556] = record_state_1 as u8;
    for i in 0..32 { inventory_root[557 + i] = record_id_2[i]; }
    for i in 0..32 { inventory_root[677 + i] = obligation_2_hash[i]; }
    for i in 0..32 { inventory_root[709 + i] = ciphertext_hash_2[i]; }
    inventory_root[745] = (record_state_2 >> 24) as u8;
    inventory_root[746] = (record_state_2 >> 16) as u8;
    inventory_root[747] = (record_state_2 >> 8) as u8;
    inventory_root[748] = record_state_2 as u8;
    for i in 0..32 { inventory_root[749 + i] = record_id_3[i]; }
    for i in 0..32 { inventory_root[869 + i] = obligation_3_hash[i]; }
    for i in 0..32 { inventory_root[901 + i] = ciphertext_hash_3[i]; }
    inventory_root[937] = (record_state_3 >> 24) as u8;
    inventory_root[938] = (record_state_3 >> 16) as u8;
    inventory_root[939] = (record_state_3 >> 8) as u8;
    inventory_root[940] = record_state_3 as u8;
    let inventory_root_hash = fixed_sha256(inventory_root);
    let mut accepted_count_v2: u32 = 0;
    for i in 0..4 { if accepted[i] { accepted_count_v2 = accepted_count_v2 + 1; } }
    let mut accepted_root_v2_input: [u8; 213] = [67,67,45,82,79,85,78,68,45,65,67,67,69,80,84,69,68,45,83,69,84,45,86,50,45,66,79,85,78,68,69,68,52,206,224,48,45,89,132,77,50,189,202,145,92,130,3,221,68,179,63,187,126,220,25,5,30,163,122,190,223,40,236,212,114,0,0,0,18,0,0,0,1,24,193,184,225,209,73,123,18,168,26,50,166,129,162,168,156,224,10,111,116,206,171,54,189,52,143,220,121,114,139,120,135,246,166,131,101,121,57,61,79,83,5,133,63,250,13,253,172,132,181,76,148,128,53,189,112,182,109,108,228,97,150,58,242,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,137,84,64,0,0,0,0,0,0,0,0];
    for i in 0..32 {
        accepted_root_v2_input[137 + i] = policy_root_hash[i];
        accepted_root_v2_input[169 + i] = inventory_root_hash[i];
    }
    accepted_root_v2_input[205] = ((record_count as u32) >> 24) as u8;
    accepted_root_v2_input[206] = ((record_count as u32) >> 16) as u8;
    accepted_root_v2_input[207] = ((record_count as u32) >> 8) as u8;
    accepted_root_v2_input[208] = ((record_count as u32) >> 0) as u8;
    accepted_root_v2_input[209] = ((accepted_count_v2) >> 24) as u8;
    accepted_root_v2_input[210] = ((accepted_count_v2) >> 16) as u8;
    accepted_root_v2_input[211] = ((accepted_count_v2) >> 8) as u8;
    accepted_root_v2_input[212] = ((accepted_count_v2) >> 0) as u8;
    let accepted_root_v2_hash = fixed_sha256(accepted_root_v2_input);
    let mut opening_root_v2_input: [u8; 379] = [67,67,45,79,80,69,78,73,78,71,45,65,84,84,69,83,84,65,84,73,79,78,45,82,79,79,84,45,86,50,45,66,79,85,78,68,69,68,52,206,224,48,45,89,132,77,50,189,202,145,92,130,3,221,68,179,63,187,126,220,25,5,30,163,122,190,223,40,236,212,114,0,0,0,18,0,0,0,1,24,193,184,225,209,73,123,18,168,26,50,166,129,162,168,156,224,10,111,116,206,171,54,189,52,143,220,121,114,139,120,135,246,166,131,101,121,57,61,79,83,5,133,63,250,13,253,172,132,181,76,148,128,53,189,112,182,109,108,228,97,150,58,242,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,137,84,64,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
    for i in 0..32 {
        opening_root_v2_input[143 + i] = policy_root_hash[i];
        opening_root_v2_input[175 + i] = inventory_root_hash[i];
        opening_root_v2_input[207 + i] = accepted_root_v2_hash[i];
    }
    opening_root_v2_input[243] = ((record_count as u32) >> 24) as u8;
    opening_root_v2_input[244] = ((record_count as u32) >> 16) as u8;
    opening_root_v2_input[245] = ((record_count as u32) >> 8) as u8;
    opening_root_v2_input[246] = ((record_count as u32) >> 0) as u8;
    opening_root_v2_input[247] = ((accepted_count_v2) >> 24) as u8;
    opening_root_v2_input[248] = ((accepted_count_v2) >> 16) as u8;
    opening_root_v2_input[249] = ((accepted_count_v2) >> 8) as u8;
    opening_root_v2_input[250] = ((accepted_count_v2) >> 0) as u8;
    for i in 0..4 {
        if accepted[i] {
            for j in 0..32 { opening_root_v2_input[251 + i * 32 + j] = opening_attestation_digests[i][j]; }
        } else {
            for j in 0..32 { assert(opening_attestation_digests[i][j] == 0); }
        }
    }
    let opening_root_v2_hash = fixed_sha256(opening_root_v2_input);
    let record_id_hash_0 = fixed_sha256(record_id_0); let record_id_hash_1 = fixed_sha256(record_id_1);
    assert((record_count <= 0 as u8) | (record_count <= 1 as u8) | !equal_digest(record_id_hash_0, record_id_hash_1));
    let record_id_hash_0 = fixed_sha256(record_id_0); let record_id_hash_2 = fixed_sha256(record_id_2);
    assert((record_count <= 0 as u8) | (record_count <= 2 as u8) | !equal_digest(record_id_hash_0, record_id_hash_2));
    let record_id_hash_0 = fixed_sha256(record_id_0); let record_id_hash_3 = fixed_sha256(record_id_3);
    assert((record_count <= 0 as u8) | (record_count <= 3 as u8) | !equal_digest(record_id_hash_0, record_id_hash_3));
    let record_id_hash_1 = fixed_sha256(record_id_1); let record_id_hash_2 = fixed_sha256(record_id_2);
    assert((record_count <= 1 as u8) | (record_count <= 2 as u8) | !equal_digest(record_id_hash_1, record_id_hash_2));
    let record_id_hash_1 = fixed_sha256(record_id_1); let record_id_hash_3 = fixed_sha256(record_id_3);
    assert((record_count <= 1 as u8) | (record_count <= 3 as u8) | !equal_digest(record_id_hash_1, record_id_hash_3));
    let record_id_hash_2 = fixed_sha256(record_id_2); let record_id_hash_3 = fixed_sha256(record_id_3);
    assert((record_count <= 2 as u8) | (record_count <= 3 as u8) | !equal_digest(record_id_hash_2, record_id_hash_3));
    assert(root_limb(inventory_root_hash, 0) == expected_inventory_root_hi);
    assert(root_limb(inventory_root_hash, 16) == expected_inventory_root_lo);
    assert(root_limb(accepted_root_v2_hash, 0) == expected_accepted_root_hi);
    assert(root_limb(accepted_root_v2_hash, 16) == expected_accepted_root_lo);
    assert(root_limb(opening_root_v2_hash, 0) == expected_opening_root_hi);
    assert(root_limb(opening_root_v2_hash, 16) == expected_opening_root_lo);
    assert(transfer_high <= 10 & transfer_low <= 10);
    let chosen = candidate(amount, balance, spend_cap, reserve, min_receipt, discharge[0], discharge[1], discharge[2], discharge[3]);
    assert(chosen.0);
    let n0 = (discharge[0] as i16) + (discharge[3] as i16) - (discharge[2] as i16);
    let n1 = (discharge[1] as i16) - (discharge[0] as i16) - (discharge[3] as i16);
    let n2 = (discharge[2] as i16) - (discharge[1] as i16);
    assert(n0 >= 0 & n1 <= 0 & n2 <= 0);
    assert((n0 as u16) == transfer_high + transfer_low);
    assert((-n1) as u16 == transfer_high);
    assert((-n2) as u16 == transfer_low);
    for i in 0..4 { assert(potential[i] <= 6000000); }
    let coefficients = tie_coefficients(record_ids, accepted);
    let tie_max: u32 = 624;
    let cash_scale: u32 = 625;
    let total_scale: u32 = 38125;
    let weighted_scale: u32 = 648125;
    assert(tie_max + 1 == cash_scale);
    let cost0: i32 = -((2 * weighted_scale + total_scale + coefficients[0]) as i32);
    let cost1: i32 = -((1 * weighted_scale + total_scale + coefficients[1]) as i32);
    let cost2: i32 = -((3 * weighted_scale + total_scale + coefficients[2]) as i32);
    let cost3: i32 = -((2 * weighted_scale + total_scale + coefficients[3]) as i32);
    let net0 = (discharge[0] as i16) + (discharge[3] as i16) - (discharge[2] as i16);
    let net1 = (discharge[1] as i16) - (discharge[0] as i16) - (discharge[3] as i16);
    let net2 = (discharge[2] as i16) - (discharge[1] as i16);
    let debit0 = if net0 > 0 { net0 as u8 } else { 0 };
    let debit1 = if net1 > 0 { net1 as u8 } else { 0 };
    let debit2 = if net2 > 0 { net2 as u8 } else { 0 };
    let receipt0 = if net0 < 0 { (-net0) as u8 } else { 0 };
    let receipt1 = if net1 < 0 { (-net1) as u8 } else { 0 };
    let receipt2 = if net2 < 0 { (-net2) as u8 } else { 0 };
    let available0 = balance[0] - reserve[0];
    let available1 = balance[1] - reserve[1];
    let available2 = balance[2] - reserve[2];
    let debit_cap0 = if spend_cap[0] < available0 { spend_cap[0] } else { available0 };
    let debit_cap1 = if spend_cap[1] < available1 { spend_cap[1] } else { available1 };
    let debit_cap2 = if spend_cap[2] < available2 { spend_cap[2] } else { available2 };
    let receipt_cap0 = amount[2];
    let receipt_cap1 = amount[0] + amount[3];
    let receipt_cap2 = amount[1];
    assert_residual_arc(discharge[0], 0, amount[0], cost0, potential[0], potential[1]);
    assert_residual_arc(discharge[1], 0, amount[1], cost1, potential[1], potential[2]);
    assert_residual_arc(discharge[2], 0, amount[2], cost2, potential[2], potential[0]);
    assert_residual_arc(discharge[3], 0, amount[3], cost3, potential[0], potential[1]);
    assert_residual_arc(debit0, 0, debit_cap0, cash_scale as i32, potential[3], potential[0]);
    assert_residual_arc(debit1, 0, debit_cap1, cash_scale as i32, potential[3], potential[1]);
    assert_residual_arc(debit2, 0, debit_cap2, cash_scale as i32, potential[3], potential[2]);
    assert_residual_arc(receipt0, min_receipt[0], receipt_cap0, 0, potential[0], potential[3]);
    assert_residual_arc(receipt1, min_receipt[1], receipt_cap1, 0, potential[1], potential[3]);
    assert_residual_arc(receipt2, min_receipt[2], receipt_cap2, 0, potential[2], potential[3]);

}
