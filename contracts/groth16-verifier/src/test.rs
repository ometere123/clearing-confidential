use super::{
    Groth16Proof, Groth16Verifier, Groth16VerifierClient, VerifyError, BN254_FP_MODULUS,
    BN254_FR_MODULUS, VK_ALPHA,
};
use soroban_sdk::{BytesN, Env, Vec};

fn hex(text: &str) -> std::vec::Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
        .collect()
}

fn fixture(env: &Env) -> (Groth16VerifierClient<'_>, Groth16Proof, Vec<BytesN<32>>) {
    let all: serde_json::Value =
        serde_json::from_str(include_str!("../../../circuits/fixtures/rounds.json")).unwrap();
    let round = &all["rounds"]["demo"];
    let raw = hex(round["proof"].as_str().unwrap());
    let proof = Groth16Proof {
        a: BytesN::from_array(env, raw[0..64].try_into().unwrap()),
        b: BytesN::from_array(env, raw[64..192].try_into().unwrap()),
        c: BytesN::from_array(env, raw[192..256].try_into().unwrap()),
    };
    let mut inputs = Vec::new(env);
    for value in round["public_inputs"].as_array().unwrap() {
        let bytes: [u8; 32] = hex(value.as_str().unwrap()).try_into().unwrap();
        inputs.push_back(BytesN::from_array(env, &bytes));
    }
    let client = Groth16VerifierClient::new(env, &env.register(Groth16Verifier, ()));
    (client, proof, inputs)
}

#[test]
fn accepts_the_proof_and_refuses_a_change_to_any_public_input() {
    let env = Env::default();
    let (verifier, proof, inputs) = fixture(&env);
    assert_eq!(inputs.len(), 16);
    assert!(verifier.verify(&proof, &inputs));
    verifier.require_valid(&proof, &inputs);
    for index in 0..16 {
        let mut changed = inputs.clone();
        let mut bytes = inputs.get_unchecked(index).to_array();
        bytes[31] ^= 1;
        changed.set(index, BytesN::from_array(&env, &bytes));
        assert!(!verifier.verify(&proof, &changed), "input {index}");
        assert_eq!(
            verifier.try_require_valid(&proof, &changed),
            Err(Ok(VerifyError::InvalidProof))
        );
    }
}

#[test]
fn refuses_a_changed_proof_and_points_that_are_not_canonical_or_not_on_the_curve() {
    let env = Env::default();
    let (verifier, proof, inputs) = fixture(&env);
    // A valid point that is not part of this proof.
    let mut swapped = proof.clone();
    swapped.c = BytesN::from_array(&env, &VK_ALPHA);
    assert!(!verifier.verify(&swapped, &inputs));
    // The same x written as x + p.
    let mut alias = proof.clone();
    let mut a = proof.a.to_array();
    a[..32].copy_from_slice(&BN254_FP_MODULUS);
    alias.a = BytesN::from_array(&env, &a);
    assert_eq!(
        verifier.try_verify(&alias, &inputs),
        Err(Ok(VerifyError::NonCanonicalPoint))
    );
    let mut off_curve = proof.clone();
    let mut a = proof.a.to_array();
    a[63] ^= 1;
    off_curve.a = BytesN::from_array(&env, &a);
    assert!(verifier.try_verify(&off_curve, &inputs).is_err());
    let mut off_curve = proof;
    let mut b = off_curve.b.to_array();
    b[127] ^= 1;
    off_curve.b = BytesN::from_array(&env, &b);
    assert!(verifier.try_verify(&off_curve, &inputs).is_err());
}

#[test]
fn refuses_the_wrong_number_of_inputs_and_scalars_outside_the_field() {
    let env = Env::default();
    let (verifier, proof, inputs) = fixture(&env);
    for count in [0, 15] {
        assert_eq!(
            verifier.try_verify(&proof, &inputs.slice(0..count)),
            Err(Ok(VerifyError::PublicInputCount))
        );
    }
    let mut extra = inputs.clone();
    extra.push_back(inputs.get_unchecked(0));
    assert_eq!(
        verifier.try_verify(&proof, &extra),
        Err(Ok(VerifyError::PublicInputCount))
    );
    let mut outside = inputs;
    outside.set(15, BytesN::from_array(&env, &BN254_FR_MODULUS));
    assert_eq!(
        verifier.try_verify(&proof, &outside),
        Err(Ok(VerifyError::NonCanonicalScalar))
    );
}
