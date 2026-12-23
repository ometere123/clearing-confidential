pragma circom 2.2.3;

template PublicBooleanVector(N) {
    signal input statement[N];
    for (var i = 0; i < N; i++) {
        statement[i] * (statement[i] - 1) === 0;
    }
}

component main {public [statement]} = PublicBooleanVector(130);
