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
