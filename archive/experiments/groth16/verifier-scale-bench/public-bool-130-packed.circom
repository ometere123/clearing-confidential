pragma circom 2.2.3;

template PackedPublicBooleanVector(N) {
    signal input packed_statement;
    signal input statement_bits[N];

    var packing_coefficient = 1;
    var packed_reconstruction = 0;
    for (var i = 0; i < N; i++) {
        statement_bits[i] * (statement_bits[i] - 1) === 0;
        packed_reconstruction += statement_bits[i] * packing_coefficient;
        packing_coefficient *= 2;
    }
    packed_statement === packed_reconstruction;
}

component main {public [packed_statement]} = PackedPublicBooleanVector(130);
