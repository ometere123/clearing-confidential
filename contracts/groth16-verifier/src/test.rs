use super::{
    Groth16Proof, Groth16Verifier, VerifyError, BN254_FP_MODULUS, BN254_FR_MODULUS, VK_ALPHA,
};
use soroban_sdk::{BytesN, Env, Vec};

fn proof(env: &Env) -> Groth16Proof {
    let raw: &[u8] = if super::VK_IC.len() == 3 {
        include_bytes!("../../../experiments/groth16/fixtures/valid-proof.bin")
    } else {
        include_bytes!("../../../experiments/groth16/weighted-subset/fixtures/valid-proof.bin")
    };
    Groth16Proof {
        a: BytesN::from_array(env, raw[0..64].try_into().unwrap()),
        b: BytesN::from_array(env, raw[64..192].try_into().unwrap()),
        c: BytesN::from_array(env, raw[192..256].try_into().unwrap()),
    }
}

fn public_inputs(env: &Env) -> Vec<BytesN<32>> {
    let raw: &[u8] = if super::VK_IC.len() == 3 {
        include_bytes!("../../../experiments/groth16/fixtures/public-inputs.bin")
    } else {
        include_bytes!("../../../experiments/groth16/weighted-subset/fixtures/public-inputs.bin")
    };
    let mut inputs = Vec::new(env);
    let (chunks, remainder) = raw.as_chunks::<32>();
    assert!(
        remainder.is_empty(),
        "public-input fixture must contain whole scalars"
    );
    for chunk in chunks {
        inputs.push_back(BytesN::from_array(env, chunk));
    }
    inputs
}

fn decrement_be(input: &[u8; 32]) -> [u8; 32] {
    let mut value = *input;
    for byte in value.iter_mut().rev() {
        if *byte != 0 {
            *byte -= 1;
            break;
        }
        *byte = 0xff;
    }
    value
}

#[test]
fn valid_proof_passes_and_changed_statement_fails_closed() {
    let env = Env::default();
    let proof = proof(&env);
    let correct = public_inputs(&env);
    assert_eq!(
        Groth16Verifier::verify(env.clone(), proof.clone(), correct.clone()),
        Ok(true)
    );

    let last = correct.len() - 1;
    let selected: [u8; 32] = correct.get(last).unwrap().to_array();
    let mut changed = correct;
    changed.set(last, BytesN::from_array(&env, &decrement_be(&selected)));
    assert_eq!(
        Groth16Verifier::verify(env.clone(), proof.clone(), changed.clone()),
        Ok(false)
    );
    assert_eq!(
        Groth16Verifier::require_valid(env, proof, changed),
        Err(VerifyError::InvalidProof)
    );
}

#[test]
fn weighted_subset_proof_host_cost_experiment() {
    // CI also exercises the original two-public-input amount-cap fixture in
    // this same crate. Only emit the weighted-cost observation for its
    // six-entry weighted-subset key.
    if super::VK_IC.len() != 6 {
        return;
    }
    let env = Env::default();
    let proof = proof(&env);
    let inputs = public_inputs(&env);
    let cpu_before = env.cost_estimate().budget().cpu_instruction_cost();
    let memory_before = env.cost_estimate().budget().memory_bytes_cost();
    assert_eq!(
        Groth16Verifier::verify(env.clone(), proof, inputs),
        Ok(true)
    );
    let cpu = env.cost_estimate().budget().cpu_instruction_cost() - cpu_before;
    let memory = env.cost_estimate().budget().memory_bytes_cost() - memory_before;
    std::println!("Groth16/BN254 weighted-clearing Soroban host-model cost: {cpu} CPU instructions, {memory} memory bytes");
}

#[test]
fn malformed_public_input_count_is_rejected() {
    let env = Env::default();
    assert_eq!(
        Groth16Verifier::verify(env.clone(), proof(&env), Vec::new(&env)),
        Err(VerifyError::PublicInputCount)
    );
}

#[test]
fn altered_valid_curve_point_fails_closed() {
    let env = Env::default();
    let valid = proof(&env);
    let altered = Groth16Proof {
        a: valid.a,
        b: valid.b,
        c: BytesN::from_array(&env, &VK_ALPHA),
    };
    let inputs = public_inputs(&env);
    assert_eq!(
        Groth16Verifier::verify(env.clone(), altered.clone(), inputs.clone()),
        Ok(false)
    );
    assert_eq!(
        Groth16Verifier::require_valid(env, altered, inputs),
        Err(VerifyError::InvalidProof)
    );
}

#[test]
fn noncanonical_public_scalar_is_rejected() {
    let env = Env::default();
    let mut inputs = public_inputs(&env);
    inputs.set(0, BytesN::from_array(&env, &BN254_FR_MODULUS));
    assert_eq!(
        Groth16Verifier::verify(env.clone(), proof(&env), inputs),
        Err(VerifyError::NonCanonicalScalar)
    );
}

#[test]
fn noncanonical_point_coordinate_is_rejected() {
    let env = Env::default();
    let valid = proof(&env);
    let mut noncanonical_c = valid.c.to_array();
    noncanonical_c[0..32].copy_from_slice(&BN254_FP_MODULUS);
    let altered = Groth16Proof {
        a: valid.a,
        b: valid.b,
        c: BytesN::from_array(&env, &noncanonical_c),
    };
    assert_eq!(
        Groth16Verifier::verify(env.clone(), altered, public_inputs(&env)),
        Err(VerifyError::NonCanonicalPoint)
    );
}
